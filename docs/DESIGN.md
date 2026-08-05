# Design

## Shape of the system

```
┌── Chrome MV3 extension ──────────────┐        ┌── FastAPI backend ─────────────┐
│ content script                       │        │ analysis/   signals + claims   │
│   extract.ts    articles             │  POST  │ identity/   byline → author    │
│   youtube.ts    videos and channels  │───────▶│ scoring/    trust index        │
│   highlight.ts  mark the sentences   │        │ verification/ search + stance  │
│   Overlay.tsx   badge and panel      │◀───────│ services.py glue               │
│ popup           settings + summary   │  JSON  │ api/        HTTP routes        │
└──────────────────────────────────────┘        └────────────────────────────────┘
                                                          │
                                                          ▼
                                          DuckDuckGo / Tavily / Brave / fixture
```

Three processes, one direction of dependency. The extension knows about the API;
the API knows nothing about the extension.

## The one idea that keeps this small

**A video is an article.** The title is the headline, the channel is the author,
the description and transcript are the body. That single decision means YouTube
support needs no new backend concepts — no `Video` model, no `Channel` model, no
platform abstraction, no strategy registry. A channel's track record is built by
exactly the machinery that builds a journalist's, which is also why a person who
both writes and posts videos ends up with one record rather than two.

What YouTube actually cost on the backend:

| Change | Size |
| --- | --- |
| `byline_kind: "person" \| "channel"` on the analyze request | one field |
| `parse_channel()` beside `parse_byline()` | one function |
| YouTube branch in `canonical_url()` | one branch |
| `alarm_bait` detector | one detector in the existing list |

Everything else — identity, claims, verification, trust — was already right.

## Data model

Five tables. `Article` covers videos too.

```
Outlet ─┬─ Article ──┬─ Claim ── VerificationRun
        │      │     │
        │   (m2m)    │
        │      │     │
        └─── Author ─┘
              └─ AuthorAlias
```

| Table | Carries |
| --- | --- |
| `Author` | `canonical_key` (the identity), display name, home outlet, bio |
| `AuthorAlias` | A byline spelling → author. Nullable `outlet_domain`: global or outlet-scoped |
| `Article` | URL (canonical), title, clickbait score, the signals that produced it, body excerpt |
| `Claim` | Text, kind, assertiveness, deadline, resolution, how it was resolved |
| `VerificationRun` | One search attempt: query, provider, evidence, suggested verdict |

`Claim.resolution` is a six-valued scale, not a boolean, because "mostly false"
is the honest answer more often than "false". `RESOLUTION_OUTCOME` maps it to a
number for scoring; `unresolved` and `unverifiable` map to `None` and contribute
nothing.

## Analysis

### Signals

Eleven detectors, each a function `PageContent -> Signal | None`, in one list.
Adding a signal means writing a function and adding it to `DETECTORS` — there is
no plugin system because eleven functions do not need one.

Every signal returns the exact text it fired on, tagged `headline` or `body`.
That is not decoration: the body evidence is what the content script highlights,
and highlighting is what makes "claims X but isn't X" visible rather than
asserted.

The three that carry the product:

| Signal | Fires when | Weight |
| --- | --- | --- |
| `assertive_headline_hedged_body` | Headline unhedged; supporting passages hedge (mean hedge density ≥ 0.2, ≥ 2 hedged sentences) | 1.5 |
| `attribution_stripped` | Body attributes the claim to a source; headline states it flatly (≥ 50% of topical sentences attributed) | 1.3 |
| `headline_body_divergence` | ≥ 3 substantive headline terms, ≥ 40% of them, absent from the body | 1.1 |

The rest — `curiosity_gap`, `hype_lexicon`, `alarm_bait`, `absolutes`,
`unanswered_question`, `vague_authority`, `emotional_punctuation`, `listicle`,
`thin_body` — are cheaper judgements about the title alone.

Score is `100 × clamp(Σ severity×weight / 3.0)`. The saturation constant means
three strong signals reach the top of the scale; it is a presentation choice, not
a probability.

**Two sentence sets, deliberately different.** `_topical_body_sentences()` is the
strict set: sentences sharing substantive terms with the headline. It answers
"where does the article make this claim?", which is what an attribution check
needs. `_supporting_sentences()` adds the first three sentences regardless of
vocabulary overlap, because news writing puts the thesis in the lede, often in
different words. Using the strict set for hedging missed real cases; using the
loose set for attribution produced false positives on ordinary sourcing.

### Claims

A sentence is a claim if it has a prediction cue (`will`, `is set to`,
`forecast`) and no antipattern (`had predicted` — reporting someone else's
forecast is not making one). Deadlines come from horizon patterns: `by 2030`,
`within five years`, `over the next two years`, `next year`.

Precision matters more than recall here, and the cue list is where it is won or
lost. Three failure shapes are handled explicitly, each found on a real page:

- **A cue word that is also a noun.** "Multiple research *projects* have looked
  at…" is not a forecast. Only the verb's complement forms count.
- **Reported evidence.** "The evidence *suggests* … these tools *will* be
  successful" describes what research shows. The modal belongs to the research,
  not to the author, so it cannot land on the author's record.
- **Embedded questions.** "…*whether* it *will* pay for itself" asks; it does
  not assert. Nothing in it can come true. Only discounted when a bare modal is
  the sole cue, so a real forecast in the same sentence still survives.

`assertiveness` is `1 - hedge_ratio`. It matters for scoring: being wrong while
hedging costs less than being wrong while certain, which is the behaviour the
index should reward.

### Analyzer protocol

`Analyzer` has one method. `HeuristicAnalyzer` is the default and the target
state. `LLMAnalyzer` implements the same protocol so the rules can be measured
against a model as they mature — it exists to be compared with, not depended on.
Verification is LLM-free by the same logic.

## Identity

Normalization handles the mechanical cases: honorifics, initials, accents,
`Smith, Jane`, job titles, `By ` prefixes. The alias table handles what
normalization cannot: `J. Smith` is only Jane Smith if someone says so.

Aliases resolve most-specific-first — outlet-scoped, then global, then the
canonical key. That ordering is what lets two different A. Andersons coexist at
two outlets.

Channels share the person namespace. `parse_channel()` splits handles on
separators and camel case, so `@LedgerAndMoat`, `Ledger And Moat` and
`ledger and moat` collapse to one key. The upside is that a real person who
writes and broadcasts gets one record. The risk is that a brand name collides
with a person's name; the alias table can split them, but someone has to notice.

## Verification

```
claim → build_query() → provider.search() → score_stance() per result → aggregate()
```

`build_query()` drops the prediction verbs (searching for "will" is useless),
keeps entities and substantive terms, and appends the deadline year.

`score_stance()` returns `(stance, reason, relevance)`. Stance comes from cue
lexicons and from numeric threshold comparison — "will exceed 40%" against
"reached 20.4%" is a refutation the lexicons would miss. Results below 0.15
relevance score zero rather than guessing.

`aggregate()` weights by source and *lowers confidence when sources disagree*
rather than averaging the disagreement away. A claim past its deadline can be
false; one before it is marked provisional.

Providers are swappable behind one protocol: keyless DuckDuckGo by default,
Tavily and Brave with keys, and a fixture provider reading a local JSON corpus so
tests never touch the network.

## Trust index

```
trust = 100 × (0.6 × accuracy + 0.2 × headline_integrity + 0.2 × calibration)
```

- **accuracy** — `1 − Brier`, where Brier is the mean squared distance between
  how firmly a claim was asserted and how it resolved. Shrunk toward 0.5 with a
  pseudo-count of 5, so one correct call gives 0.58, not 1.0.
- **headline_integrity** — `1 − mean_clickbait/100` across their documents.
- **calibration** — `1 − |mean_assertiveness − mean_outcome|`. Positive
  overconfidence means asserting harder than outcomes justify.

The components are always returned alongside the composite. A single number is
what people act on, and a single number from three claims should not look like a
single number from three hundred.

## Record shape — the broken-clock problem

The trust index answers *how did their calls turn out*. That is not enough on
its own. Someone who predicts a crash every quarter will eventually be right —
crashes do arrive — and that one hit is the clip that circulates. A single
accuracy number computed over resolved claims can still read as "mediocre", and
the hit reads as foresight.

`scoring/record.py` measures the *shape* of a record instead:

| Metric | Question it answers |
| --- | --- |
| `batting_average` | Of the calls that resolved, how many landed? |
| `directional_bias` | Does this person ever call anything but one direction? |
| `repeat_calls` / `distinct_calls` | How much of the record is one call restated? |
| `naive_baseline_better` | Would answering "no, that won't happen" every time have scored better? |
| `skill_vs_base_rate` | Brier skill against a base-rate forecaster |
| `falsifiable_share` | How many predictions carry a deadline at all? |
| `vague_statements` | How many statements were too vague to score? |
| `period_months` | Over how long a stretch — i.e. how many market regimes? |

`broken_clock` fires when those line up: one-directional, poor batting average,
and either beaten by the naive baseline or padded with restatements.

**Being one-directional is not itself the offence.** A forecaster who calls
decline 75% of the time and is right 4 times out of 4 is flagged as one-sided
and explicitly *not* flagged as a broken clock. Poor accuracy is the necessary
condition; one-sidedness explains why the accuracy matters.

### Ways a track record lies

Drawn from the critiques of a widely-shared analysis of Jim Cramer's 2021 picks.
The analysis concluded he was worth following; the comments dismantled it, and
each objection maps onto a decision here.

| Failure mode | Seen in that analysis | What this project does |
| --- | --- | --- |
| **Measurement point chosen after the fact** | Entry was the close *before* the show aired — untradeable. Commenters showed next-day open "entirely randomizes the results" | Claims are anchored to their publication time; resolution is judged at the stated deadline |
| **Horizon shopping** | Same picks: +555% at one day, −223% at one month, +446% "till date" | The horizon comes from the claim's own text (`by 2030`, `within five years`). "Till date" is never a horizon |
| **Wrong benchmark** | "Benchmark being 50% since anyone can pick a random stock" — but stocks rise on ~54% of days, and the real comparator is the index | `skill_vs_base_rate` compares against a base-rate forecaster, and is withheld entirely when the sample cannot support it |
| **Regime flattery** | Four months of a bull market: "easy to make a winning call when everything just goes up" | `period_months` reports the span, with a note when a record sits inside one period |
| **Denominator laundering** | Vague picks ("I like it") were excluded, which sets what counts | `vague_statements` is reported alongside the score, so a record built only from crisp calls declares it |
| **Summing ratios** | "How does one lose 200% and still be up 400%?" | Every aggregate here is a mean over claims; nothing sums percentages |
| **Reflexivity** | "Cramer's recommendations are moving the stock price, not that the stock is good" | Not detectable from text. Documented as a limit — a prediction that causes its own outcome is not skill |

The through-line: **the denominator and the measurement point are the argument**.
Both are reported, never silently chosen.

That rule binds our own UI, and it took a bug report to make us apply it there.
The overlay shipped a tab reading `Claims (8)` above a footer reading `40 claims
extracted` — predictions in one place, every extracted statement in the other,
the same word on both. `splitClaims()` in `extension/src/shared/types.ts` is now
the single definition of "scoreable", and no surface derives its own. Where a
count appears, both figures appear and both are named.

## Extension

The content script decides what it is looking at, once:

```
youTubeView()  →  "channel"  →  look up the record, show it
               →  "watch"    →  extractVideo()  ─┐
               →  "other"    →  extractPage()   ─┴→ analyze → overlay + highlight
```

YouTube detection is by `og:url`, not hostname — that is what YouTube publishes,
it survives `m.` and `youtu.be`, and it is what lets the E2E suite test the
YouTube path against a local fixture.

Byline extraction goes structured-first: JSON-LD, then meta tags, then the class
names publishers converge on. When none of that exists — and on plenty of real
sites it does not; a trade journal may simply print the authors as a heading —
the last resort reads the *shape* of the lines after the `<h1>`. That test is
deliberately strict (two to four capitalized words per fragment, no digits, no
sentence punctuation, no title words like "The" or "Guide"), because a false
positive here does not merely mislabel a page: it invents a person and starts
keeping a record against them.

The overlay is a two-case union (`analysis` or `author`), rendered into a shadow
root so page CSS cannot reach it and ours cannot reach the page. Highlighting
searches a whitespace-normalized projection of each text node, because the
backend works on normalized prose while the DOM keeps the source's line wrapping
— a plain `indexOf` misses almost every multi-line paragraph.

SPA navigation is watched with `yt-navigate-finish` plus a one-second interval.
Without it, a content script that runs once shows the first video's verdict
forever.

## Decisions worth remembering

| Decision | Why | Cost |
| --- | --- | --- |
| Videos reuse `Article` | No platform abstraction; cross-platform identity falls out free | `Article` has a slightly odd name for a video |
| Rules by default, LLM optional | Runs with no key, instantly, deterministically; the target state is fewer models not more | Rules miss synonyms and implication |
| Six-valued resolution | "Mostly false" is usually the honest answer | More states to handle in the UI |
| Seed runs the real analyzer | The corpus is a regression test, not a separate fiction | Seeding is slower and can fail loudly — which is the point |
| Shrink accuracy toward neutral | A thin record should not look like a strong one | Genuinely accurate new authors are understated at first |
| Verdicts are suggestions | Automated resolution decides someone's credibility score | Requires a human in the loop to be worth much |

## Known limits

- **Synonyms defeat `headline_body_divergence`.** A headline saying "chip" over
  a body saying "semiconductor" looks like a headline making things up. The
  ≥ 3-missing-terms floor keeps it from firing on one substitution; it does not
  fix the underlying blindness.
- **Stance scoring is lexical.** It catches explicit refutation and numeric
  shortfalls, not implication, sarcasm, or partial fulfilment.
- **Transcripts are only read when the panel is open.** Silently fetching
  caption tracks is a larger promise than this prototype should make, so a video
  with a thin description is analyzed on its title and flagged `thin_body`.
- **DuckDuckGo scraping is fragile.** It is the keyless default so the prototype
  works with no setup; it will break when the markup changes.
- **Same-name-different-person is manual.** The alias table can split them, but
  nothing detects the collision.
