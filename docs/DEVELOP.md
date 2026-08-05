# Developing

## Setup

```bash
make install     # uv sync + npm install in extension and e2e
make serve       # backend on http://127.0.0.1:8000, seeds on first run
```

Then load `extension/dist` at `chrome://extensions` → Developer mode → Load
unpacked, after `cd extension && npm run build`.

## Test loop

```bash
make backend     # pytest — fast, offline, deterministic
make extension   # tsc --noEmit
make e2e         # Playwright: real Chromium, extension loaded
make test        # all of it, plus ruff
```

`make e2e` builds the extension first, starts its own backend on port 8901 with
the offline `fixture` search provider and a throwaway database, and serves the
article fixtures on 8902. Nothing in the test suite touches the network.

## Use the entry points

Every routine action has a Make target. Invoke it by name rather than the
command behind it — `make build`, not `cd extension && npx vite build …`.
`make help` lists them.

This is a reproducibility rule with teeth. `make extension` once ran only
`tsc --noEmit`: it never produced `dist/`, so the documented build command was
broken while every test passed, because the e2e suite built the extension
through a different command and hand-builds used `npm run build` directly. The
broken target was never on any path that ran.

Two consequences worth internalising:

- **Verify the documented command by running that command.** An equivalent
  succeeding proves nothing about the one in the README.
- **Put entry points on the test path.** `make test` now depends on
  `test-build`, which wipes `dist/`, runs the real build, and asserts via
  `extension/scripts/verify-dist.mjs` that every file the manifest references
  exists. A manifest pointing at a file the build does not emit fails the suite
  instead of failing silently in Chrome at load time.

## Working principles

**Complete one path end to end before widening.** The news-article path was
finished — extract, score, highlight, resolve, score the author, tested at every
layer — before YouTube started. That ordering is what kept the YouTube change to
one request field, one function, one branch and one detector. Half-finished
paths hide the abstraction you actually needed.

**Prefer a function to a layer.** Eleven signal detectors live in one list in one
module. There is no detector registry, no plugin loader, no base class. When
something needs to vary, the first move is a parameter, the second is a second
function, and a new abstraction is the last resort — taken only after the second
or third real case shows what varies. `byline_kind` is a field, not a
`BylineStrategy`.

**A new concept must earn its table.** A video is an `Article`. A channel is an
`Author`. Adding `Video` and `Channel` would have doubled the model, split
identity across platforms, and bought nothing.

**Every score must be explainable.** Signals carry the sentence they fired on;
verifications carry the query, the evidence, the per-result stance and its
reason; the trust index carries its components. A number a user cannot audit is
a number they should not act on.

**Fiction for outcomes, live for real people.** See `GOAL.md` § The line we do
not cross. Enforced by `test_corpus_carries_no_real_identities`.

## Diagnostics

### The corpus is the primary instrument

`backend/app/data/corpus.json` is a labelled dataset: each document declares the
`characteristic` it is meant to exercise, and lists the claims that must be
extracted from it. Seeding runs every document through the real analyzer, so:

```bash
rm -f clickbait_lens.db && make serve
# INFO Seeded 12 documents, 6 authors, 35 claims (15 resolved, 0 not extracted)
```

**`not extracted` above zero is a live defect.** It means the corpus asserts a
claim exists and the extractor cannot see it. `SeedReport.unmatched` names each
one with its document.

Inspect the whole corpus after a change:

```bash
cd backend && uv run python - <<'PY'
from app.db import SessionLocal, init_db
from app.seed import seed
from app.models import Article
from app.services import trust_for
from sqlalchemy import select
init_db()
with SessionLocal() as s:
    r = seed(s)
    print(f"unmatched={r.unmatched}")
    for a in s.scalars(select(Article).order_by(Article.clickbait_score.desc())):
        print(f"{a.clickbait_score:5.1f}  {a.title[:50]:52} {','.join(x['id'] for x in a.signals)}")
PY
```

That table is the fastest way to see a scoring regression: a document that
should be clean creeping upward, or a bait document collapsing to zero.

### A score looks wrong

1. Reproduce it against `analyze_clickbait()` directly — it returns the signals
   with severities and evidence, no HTTP involved.
2. Read the evidence. A signal firing on the wrong text is a different bug from
   a signal firing at the wrong strength.
3. If it fires on the wrong text, check `_topical_body_sentences()` versus
   `_supporting_sentences()` — using the wrong sentence set is the most common
   cause.
4. Add the case to the corpus with its `characteristic`, and to
   `tests/test_clickbait.py`.

Two real bugs found this way, both invisible to unit tests written against clean
strings: possessives tokenizing as `europe'` and never matching `europe`; and
`headline_body_divergence` firing on synonym use.

### A verification looks wrong

The response carries everything needed: `query`, `provider`, per-result `stance`
and `stance_reason`, plus `search_url` to run the same search by hand.

- Nothing relevant returned → the query is wrong. Check `build_query()`.
- Relevant results, all `stance: 0` → no cue matched. Check `score_stance()`.
- `not topically related` on a result that clearly is → the relevance gate is
  too tight for that vocabulary.

### The extension does nothing on a page

In order:

1. Is the backend up? The popup shows `backend online` / `backend offline`.
2. Did extraction find an article? `extractPage()` requires a title and ≥ 120
   body words. Run it in the page console.
3. Did the analyze call fail? DevTools → Network, or the error panel the overlay
   renders in place of the badge.

For YouTube specifically, `youTubeView()` keys off `og:url`. If it returns
`other` on a real YouTube page, that meta tag moved.

### An E2E test fails

`playwright show-trace test-results/<name>/trace.zip` gives the DOM at every
step. Two failure modes seen so far and worth recognising:

- *Element not found after opening the panel* — the badge is replaced by the
  panel; read badge state before opening it.
- *`chrome.storage` undefined* — the service worker was grabbed before its
  globals existed. `extensionWorker()` in `tests/fixtures.ts` polls for this.

## Troubleshooting

### Popup says "backend offline"

The popup explains which of these it is; the causes are:

| Cause | Sign | Fix |
| --- | --- | --- |
| Backend not running | Connection refused | `make serve` |
| Something else on the port | `/health` 404s, or answers without `"service": "clickbait-lens"` | `make serve PORT=9000`, then set the same URL in the popup |
| Backend started after the popup opened | Was offline, now is not | Reopen the popup, or press Retry |
| Non-localhost URL | Message names the manifest | `host_permissions` covers `127.0.0.1` and `localhost` only |

Confirm from a shell, which takes the extension out of the question:

```bash
curl http://127.0.0.1:8787/health
# {"status":"ok","service":"clickbait-lens","analyzer":"heuristic", ...}
```

If that returns JSON from a *different* application, it is the port collision.
This happened on the first real run: another service owned 8000. The response
now carries `"service": "clickbait-lens"` so the popup can tell the difference
between our backend and anything else that returns a 200.

### Playwright cannot find a browser

`make test-e2e` needs a **full** Chromium — extensions do not load in the
headless shell Playwright installs by default. On a fresh machine:

```bash
npx playwright install chromium
```

`e2e/tests/fixtures.ts` resolves it in this order: `CHROMIUM_PATH`, then a
pre-installed build under `PLAYWRIGHT_BROWSERS_PATH` (how CI containers ship
one), then Playwright's own lookup. Override with
`CHROMIUM_PATH=/path/to/chrome make test-e2e`.

### `make build` succeeds but Chrome will not load the extension

`extension/scripts/verify-dist.mjs` runs on every build and asserts that each
file the manifest references exists and is non-empty, so this should be caught
before Chrome sees it. If Chrome still refuses, the extension card at
`chrome://extensions` names the offending file.

## Conventions

**Backend.** Python 3.11+, `uv` for everything. Ruff with `E,F,I,UP,B`,
line length 100. Type hints on public functions. Pydantic v2 schemas at the API
boundary, SQLAlchemy 2.0 mapped classes for storage; no other DTO layer.

**Extension.** TypeScript strict, no `any`. React function components. The
overlay lives in a shadow root and styles ship as a string in `styles.ts` so the
content script stays one self-contained IIFE. Everything user-visible that a
test needs gets a `data-testid`.

**Tests.** Names state the behaviour, not the function
(`test_hedged_but_wrong_is_penalised_less_than_confident_and_wrong`). Backend
tests are offline; E2E uses the `fixture` search provider. A bug fixed gets a
test at the layer that missed it.

**Comments** explain why, not what. Constants that encode a judgement — the
saturation constant, `PRIOR_STRENGTH`, the relevance gate — say what happens if
you change them.

## Adding things

**A signal**: write `def name(page: PageContent) -> Signal | None` in
`clickbait.py`, return real evidence, add it to `DETECTORS`, add a corpus
document with the characteristic, add a test.

**A search provider**: implement `async def search(query, limit) -> list[SearchResult]`
with a `name`, register it in `_PROVIDERS`. Never raise on network failure —
return `[]` and let the verifier report `unverifiable`.

**A site type** (podcasts, newsletters, Substack): write an extractor that
returns a `PageExtract`, and pick it in `run()` in `content/index.tsx`. Do not
add a backend concept until a second site type proves what actually varies.
