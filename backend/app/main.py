from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api import router
from .config import get_settings
from .db import SessionLocal, init_db
from .seed import seed

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    init_db()
    if settings.seed_on_startup:
        with SessionLocal() as session:
            report = seed(session)
        if report:
            log.info(
                "Seeded %s documents, %s authors, %s claims (%s resolved, %s not extracted)",
                report.documents,
                report.authors,
                report.claims,
                report.resolved,
                len(report.unmatched),
            )
    log.info("Analyzer=%s search_provider=%s", settings.analyzer, settings.search_provider)
    yield


app = FastAPI(
    title="Clickbait Lens API",
    version="0.1.0",
    description=(
        "Headline-integrity analysis and author prediction-accuracy tracking. "
        "The default analyzer is rule-based and runs with no API keys; "
        "verification hits a live search provider."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().allow_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)


@app.get("/health", tags=["meta"])
def health() -> dict:
    """Liveness plus the two settings that most often explain odd behaviour."""
    settings = get_settings()
    return {
        "status": "ok",
        "service": "clickbait-lens",
        "analyzer": settings.analyzer,
        "search_provider": settings.search_provider,
    }


# `/healthz` is the Kubernetes spelling, carried here out of habit rather than
# need — there is no kubelet and no route-namespace pressure on a local
# single-user backend. `/health` is the documented name; this alias stays so
# anything already pointing at the old path keeps working.
@app.get("/healthz", tags=["meta"], include_in_schema=False)
def healthz() -> dict:
    return health()
