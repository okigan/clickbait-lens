# TODO

Ordering rule: finish one path end to end before widening. See
`DEVELOP.md` § Working principles.

## Done

### Milestone 1 — news article path, end to end
- [x] FastAPI backend on uv; SQLite; runs with no API keys
- [x] 11 headline signals, each returning the text it fired on
- [x] Claim extraction with horizon parsing (`by 2030`, `within five years`)
- [x] Byline normalization + outlet-scoped alias table
- [x] Trust index: Brier accuracy (shrunk on thin samples), calibration, headline integrity
- [x] Live-search verification with pluggable providers; LLM-free stance scoring
- [x] Chrome MV3 extension: overlay, in-page highlighting, verify/resolve, popup
- [x] 8 Playwright tests driving a real Chromium with the extension loaded

### Milestone 2 — bootstrap corpus
- [x] `backend/app/data/corpus.json`: 12 documents, 6 authors, labelled by characteristic
- [x] Seeding runs every document through the real analyzer; scores are produced, not written
- [x] Corpus declares the claims that must be extracted; misses are reported (`SeedReport.unmatched`)
- [x] Spread verified: cleanest document 6, worst 94; trust from 29 (perma-bear) to 78 (accurate forecaster)
- [x] `tests/test_corpus.py` locks the corpus to the pipeline as a regression suite
- [x] Fictional-identity guard test

### Milestone 3 — YouTube
- [x] `og:url`-based detection (survives `m.`, `youtu.be`, and is testable off-host)
- [x] Video extraction: title, channel, description, transcript when the panel is open
- [x] Channel identity: `parse_channel()`, `byline_kind`, shared namespace with people
- [x] YouTube URL canonicalization: `m.`/`youtu.be`/`/shorts`/timestamps → one row
- [x] `alarm_bait` detector for urgency framing and alarm emoji
- [x] Channel pages show the channel's record with no document to score
- [x] SPA navigation watching (`yt-navigate-finish` + interval)
- [x] 5 Playwright tests: crash caller vs careful analyst, channel page, record moves

### Bugs found and fixed along the way
- [x] Possessives tokenized as `europe'`, never matching `europe` (false divergence)
- [x] `headline_body_divergence` fired on a single synonym substitution
- [x] Highlighting missed any paragraph whose HTML source wrapped across lines
- [x] Hedge/attribution signals under-fired because the lede was excluded
- [x] Author lookup normalized differently from the resolver, so handles missed

## Next

### Now — sharpen what exists
- [ ] **Transcript opt-in.** A toggle that opens YouTube's transcript panel on
      request, so video bodies are the words spoken rather than the description.
      Biggest single quality win for the video path; currently most videos are
      scored on their title.
- [ ] **Verification quality pass.** Stance scoring misses partial fulfilment
      ("fell 30% of the predicted 50%"). Add a numeric *degree* comparison, and
      report it as `mostly_false` rather than `false`.
- [ ] **Claim dedupe across documents.** A channel that repeats the same call in
      five videos currently gets five claims; the record should count it once
      with five occurrences.
- [ ] **Batch verification.** Resolve every open claim for one author from the
      author panel, rather than one at a time.

### Next — coverage
- [ ] **Channel page → recent videos.** On a channel page, list the videos we
      have scored with their claims, so the record is browsable in place.
- [ ] **Deadline watch.** Claims whose target date has passed and are still
      unresolved should surface for verification. This is what turns the
      extension from reactive to useful over time.
- [ ] **More outlets in the corpus.** Currently three fictional outlets; add
      structurally different layouts (liveblogs, newsletters, aggregators) to
      test extraction rather than scoring.
- [ ] **Extraction test harness.** Saved real-page HTML snapshots asserted
      against expected title/byline/body, so extraction regressions are caught
      without hitting live sites.

### Later — worth doing, not yet
- [ ] **Podcast and Substack extractors.** Only after a second type proves what
      varies; do not add a backend concept before then.
- [ ] **Shared record.** Currently one local SQLite per user. A shared record is
      the obvious next step and the point at which authorization, abuse, and
      dispute handling stop being optional.
- [ ] **LLM analyzer benchmark.** The adapter exists; run it against the corpus
      and publish where the rules lose. That measurement should drive which
      rules get written next.

## Explicitly not doing

- **Crawling or bulk scoring.** The extension analyzes the page in front of you.
  No background collection of people who have not been read.
- **Seeded outcomes for real people.** See `GOAL.md` § The line we do not cross.
- **A truth verdict.** We report what was promised, what was supported, and how
  it resolved. Not whether someone is right in general.

## Open questions

- **When is a claim the same claim?** Two videos saying "the market will crash"
  eight months apart — one claim restated, or two? Affects both dedupe and how
  much a repeated failed call should cost.
- **Should hedging protect an author indefinitely?** Assertiveness currently
  softens the penalty for being wrong. Someone who hedges every call is
  unfalsifiable, and the index does not currently notice that.
- **What does a trust index mean with three resolved claims?** Shrinking toward
  neutral is the mitigation, but the number is still displayed with the same
  visual weight as a well-evidenced one.
