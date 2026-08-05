"""The bootstrap corpus is a regression test for the whole pipeline.

Every document is analyzed by the real analyzer at seed time, so these
assertions fail the moment a detector, the claim extractor, or identity
resolution regresses — and they fail with a concrete document to look at.
"""

from __future__ import annotations

import pytest
from sqlalchemy import select

from app.models import Article, Author, Claim, Resolution
from app.seed import load_corpus, seed
from app.services import trust_for


@pytest.fixture
def seeded(session):
    report = seed(session)
    return report


def author_by_key(session, key: str) -> Author:
    author = session.scalar(select(Author).where(Author.canonical_key == key))
    assert author is not None, f"corpus author {key} was not created"
    return author


def test_every_corpus_claim_is_actually_extracted(seeded):
    """A miss here means the extractor cannot see a claim we know is there."""
    assert seeded.unmatched == []
    assert seeded.resolved > 0


def test_corpus_covers_the_characteristics_we_need_to_test(seeded, session):
    articles = session.scalars(select(Article)).all()
    fired = {signal["id"] for article in articles for signal in article.signals}

    # The bootstrap data has to exercise the signals the product is built on.
    for required in (
        "assertive_headline_hedged_body",
        "attribution_stripped",
        "headline_body_divergence",
        "alarm_bait",
        "curiosity_gap",
        "absolutes",
    ):
        assert required in fired, f"no corpus document triggers {required}"


def test_documents_are_scored_across_the_range(seeded, session):
    scores = sorted(a.clickbait_score for a in session.scalars(select(Article)).all())
    assert scores[0] < 20, "corpus has no clean document"
    assert scores[-1] > 70, "corpus has no egregious document"


def test_accurate_forecaster_outranks_the_perma_bear(seeded, session):
    accurate = trust_for(session, author_by_key(session, "helena-marsh"))
    perma_bear = trust_for(session, author_by_key(session, "crash-call-capital"))

    assert accurate.trust_index > perma_bear.trust_index + 25
    assert accurate.grade in {"good", "strong"}
    assert perma_bear.grade in {"weak", "poor"}
    # The perma-bear's problem is not just baity titles — the calls were wrong.
    assert perma_bear.overconfidence > 0.4


def test_careful_channel_outranks_the_hype_channel(seeded, session):
    careful = trust_for(session, author_by_key(session, "ledger-and-moat"))
    hype = trust_for(session, author_by_key(session, "momentum-max"))
    assert careful.trust_index > hype.trust_index


def test_youtube_channels_resolve_as_authors(seeded, session):
    channel = author_by_key(session, "crash-call-capital")
    assert channel.display_name == "Crash Call Capital"
    assert channel.primary_outlet_domain == "youtube.com"
    assert len(channel.articles) == 7


def test_video_urls_are_canonicalized(seeded, session):
    urls = [a.url for a in session.scalars(select(Article)).all() if "youtube" in a.url]
    assert urls
    assert all(url.startswith("https://www.youtube.com/watch?v=") for url in urls)


def test_unresolved_claims_stay_unresolved(seeded, session):
    """The open-ended article must leave its prediction unresolved."""
    open_claims = session.scalars(
        select(Claim).join(Article).where(Article.url.contains("housing-market-is-collapsing"))
    ).all()
    assert open_claims
    assert all(c.resolution is Resolution.unresolved for c in open_claims)


def test_seeding_is_idempotent(seeded, session):
    before = len(session.scalars(select(Article)).all())
    again = seed(session)
    assert again.documents == 0
    assert len(session.scalars(select(Article)).all()) == before


def test_corpus_carries_no_real_identities():
    """Invented outcomes must never be attached to a real, named person.

    A trust index reads as a factual claim about someone. Seeded resolutions are
    fiction, so the people they describe have to be fiction too.
    """
    corpus = load_corpus()
    outlets = {o["domain"] for o in corpus["outlets"]}
    assert all(domain.endswith(".test") or domain == "youtube.com" for domain in outlets), (
        "corpus outlets must use reserved .test domains"
    )

    for author in corpus["authors"]:
        if author["canonical_key"] in {"crash-call-capital", "ledger-and-moat", "momentum-max"}:
            assert "FICTIONAL" in (author.get("bio") or ""), (
                f"{author['canonical_key']} carries seeded outcomes and must be marked fictional"
            )


def test_the_perma_bear_channel_is_flagged_as_a_broken_clock(seeded, session):
    """The case the project exists for, end to end through the real pipeline."""
    from app.services import record_for

    record = record_for(session, author_by_key(session, "crash-call-capital"))
    assert record.broken_clock
    assert record.hits == 1, "the blue-moon hit should be there — and not rescue the record"
    assert record.resolved >= 6
    assert record.dominant_direction == "down"
    assert record.naive_baseline_better


def test_the_accurate_and_careful_authors_are_not_flagged(seeded, session):
    from app.services import record_for

    for key in ("helena-marsh", "ledger-and-moat"):
        record = record_for(session, author_by_key(session, key))
        assert not record.broken_clock, f"{key} was wrongly flagged"


def test_claim_directions_are_detected_across_the_corpus(seeded, session):
    from sqlalchemy import select

    from app.models import Claim, ClaimKind

    predictions = session.scalars(select(Claim).where(Claim.kind == ClaimKind.prediction)).all()
    directional = [c for c in predictions if c.direction in ("down", "up")]
    assert len(directional) >= len(predictions) * 0.5, (
        "direction detection should classify at least half the corpus predictions"
    )
