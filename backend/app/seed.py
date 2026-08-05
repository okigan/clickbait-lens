"""Bootstrap the database from the corpus in ``app/data/corpus.json``.

Every document is pushed through the same code path a live page takes, so the
stored clickbait scores and extracted claims are produced by the pipeline rather
than written by hand. Known outcomes are then attached to the extracted claims.

Two useful properties fall out of doing it this way:

* Seeding is a smoke test. If a detector or the extractor regresses, seeding
  reports it (see :func:`seed`'s return value and the warnings it logs).
* The corpus is a fixture the tests can assert against, not a separate fiction.

Everyone in the corpus is fictional. Never seed an invented outcome against a
real, identifiable person or channel — the trust index reads as a factual claim
about them.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .identity import normalize_name
from .identity.resolver import add_alias
from .models import Author, Claim, Outlet, Resolution
from .schemas import AnalyzeRequest
from .services import analyze_page

log = logging.getLogger(__name__)

CORPUS_PATH = Path(__file__).resolve().parent / "data" / "corpus.json"


@dataclass
class SeedReport:
    """What seeding produced — and what it failed to produce."""

    documents: int = 0
    authors: int = 0
    claims: int = 0
    resolved: int = 0
    #: Corpus claims the extractor did not find. Each one is a extraction gap.
    unmatched: list[str] = field(default_factory=list)

    def __bool__(self) -> bool:
        return self.documents > 0


def load_corpus(path: Path | None = None) -> dict:
    return json.loads((path or CORPUS_PATH).read_text())


def _ensure_outlets(session: Session, corpus: dict) -> None:
    for spec in corpus.get("outlets", []):
        outlet = session.scalar(select(Outlet).where(Outlet.domain == spec["domain"]))
        if outlet is None:
            session.add(Outlet(domain=spec["domain"], name=spec["name"]))
    session.flush()


def _apply_author_metadata(session: Session, corpus: dict) -> None:
    """Attach bios and aliases once the documents have created the authors."""
    for spec in corpus.get("authors", []):
        author = session.scalar(
            select(Author).where(Author.canonical_key == spec["canonical_key"])
        )
        if author is None:
            log.warning(
                "corpus author %s was never created by a document", spec["canonical_key"]
            )
            continue
        author.bio = spec.get("bio")
        for alias in spec.get("aliases", []):
            add_alias(
                session,
                author,
                normalize_name(alias["name"]),
                alias.get("outlet_domain"),
                source="seed",
            )
    session.commit()


def _resolve_claims(session: Session, article_id: int, wanted: list[dict]) -> tuple[int, list[str]]:
    """Attach known outcomes to the claims the extractor found."""
    claims = session.scalars(select(Claim).where(Claim.article_id == article_id)).all()
    resolved = 0
    unmatched: list[str] = []

    for spec in wanted:
        needle = spec["match"].lower()
        match = next((c for c in claims if needle in c.text.lower()), None)
        if match is None:
            unmatched.append(spec["match"])
            continue
        match.resolution = Resolution(spec["resolution"])
        match.resolved_at = datetime.now(UTC)
        match.resolution_method = "seed"
        match.resolution_notes = spec.get("notes")
        resolved += 1

    session.commit()
    return resolved, unmatched


def seed(session: Session, corpus: dict | None = None, force: bool = False) -> SeedReport:
    """Load the corpus. No-op when the database already has authors."""
    report = SeedReport()
    if not force and session.scalar(select(Author).limit(1)) is not None:
        return report

    corpus = corpus or load_corpus()
    _ensure_outlets(session, corpus)

    for document in corpus.get("documents", []):
        request = AnalyzeRequest(
            url=document["url"],
            title=document["title"],
            body="\n\n".join(document["body"]),
            byline=document.get("byline"),
            byline_kind=document.get("byline_kind", "person"),
            outlet_name=document.get("outlet_name"),
            published_at=document.get("published_at"),
        )
        response = analyze_page(session, request)
        report.documents += 1
        report.claims += len(response.claims)

        if response.article_id is None:
            continue
        if not response.authors:
            log.warning("no author resolved for %s (byline %r)", document["url"], request.byline)

        resolved, unmatched = _resolve_claims(
            session, response.article_id, document.get("resolutions", [])
        )
        report.resolved += resolved
        report.unmatched.extend(f"{document['url']}: {text}" for text in unmatched)

    _apply_author_metadata(session, corpus)
    report.authors = len(session.scalars(select(Author)).all())

    for miss in report.unmatched:
        log.warning("corpus claim not extracted — %s", miss)

    return report
