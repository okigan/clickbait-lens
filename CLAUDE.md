# Working in this repo

## Use the Make targets, not the commands behind them

Every routine action has an entry point. Invoke it by name.

| Do this | Not this |
| --- | --- |
| `make install` | `uv sync` / `npm install` in each directory |
| `make build` (or `make extension`) | `cd extension && npx vite build …` |
| `make serve` | `cd backend && uv run uvicorn app.main:app …` |
| `make test` | running the three suites by hand |
| `make test-backend` | `cd backend && uv run pytest -q` |
| `make test-e2e` | `cd e2e && npx playwright test` |
| `make clean` | `rm -rf` by hand |

`make help` lists them.

**Why this is a rule and not a preference.** `make extension` once ran only
`tsc --noEmit`. It never produced `dist/`, so the documented way to build the
extension was broken — and every test passed, because the e2e suite built the
extension through a *different* command (`npm --prefix ../extension run
build:fast`) and I only ever built by hand with `npm run build`. The broken
target was never on any path that ran. It surfaced when a human followed the
README.

Two things follow:

1. **Run the documented command to verify the documented command.** An
   equivalent command succeeding proves nothing about the one in the README.
2. **Put entry points on the test path.** `make test` depends on `test-build`,
   which wipes `dist/` and runs the real build, then `extension/scripts/verify-dist.mjs`
   asserts that every file the manifest references exists. A manifest pointing
   at a file the build does not emit now fails the suite instead of failing
   silently in Chrome at load time.

If you add a routine action, add a target for it, add it to `make help`, and
put it on the test path if anything could break it silently.

## Where things are

| Path | |
| --- | --- |
| `backend/` | FastAPI + uv. `backend/README.md` has configuration and endpoints. |
| `extension/` | Chrome MV3, React + TypeScript, Vite. Build output is `extension/dist`. |
| `e2e/` | Playwright, real Chromium with the extension loaded. |
| `docs/` | `GOAL.md`, `DESIGN.md`, `TODO.md`, `DEVELOP.md`. |

Read `docs/DEVELOP.md` before changing analysis or scoring — it covers the
diagnostics (how to debug a wrong score, a wrong verification, a silent
extension) and the working principles the code follows.

## Two rules that are not style preferences

**Seeded outcomes only ever attach to fictional identities.** A trust index
reads as a factual claim about a named person. `backend/app/data/corpus.json`
uses invented people and reserved `.test` domains; real people and channels are
analyzed live, and their claims start unresolved. Enforced by
`test_corpus_carries_no_real_identities`. See `docs/GOAL.md` § The line we do
not cross.

**Prefer a function to a layer.** Eleven signal detectors live in one list in
one module; a video is an `Article`; a channel is an `Author`. When something
needs to vary, the first move is a parameter and the second is a second
function. A new abstraction is the last resort, taken after the second or third
real case shows what actually varies.
