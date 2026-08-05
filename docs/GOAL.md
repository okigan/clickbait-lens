# Goal

## The problem

Two claims are made constantly and almost never checked:

1. **"This article says X."** The headline says X. The body says a source
   *suggested* X might happen, or says nothing about X at all. By the time you
   have read far enough to notice, the headline has already done its work.
2. **"This person knows what they're talking about."** A finance YouTuber calls
   a crash. The crash does not come. Six months later they call another one, to
   the same audience, with the same confidence, and nobody has kept score.

Both are failures of *memory* — the reader's, and the internet's. The gap
between what was claimed and what turned out to be true is knowable, and nobody
keeps the ledger.

## What we are building

A browser extension that keeps that ledger, in place, while you read or watch.

For any article or video, it answers three questions:

| Question | Answer |
| --- | --- |
| Does the body support the headline? | A clickbait score plus the specific sentences that undercut the title, highlighted in the page. |
| What falsifiable claims are being made here? | Extracted claims, each with the deadline it can be judged against. |
| Has this person been right before? | A trust index for the author or channel, built from how their past predictions actually resolved. |
| Is this a broken clock? | A record profile: hit rate, whether they ever call more than one direction, how much is the same call restated, and whether "no, that won't happen" would have beaten them. |

## Success criteria

The prototype is working when all of these are true:

1. **Open an article on a news site.** The overlay names the author, scores the
   headline, and — where the headline overstates — highlights the body sentence
   that hedges or attributes the claim.
2. **Open a video from a finance channel that calls crashes.** The channel
   resolves as an author, the title's urgency framing is flagged, and the
   channel's trust index reflects that its previous crash calls did not happen.
3. **Open a video from a channel that reasons carefully and hedges.** It scores
   materially better on both axes than the crash caller.
4. **Resolve a claim** — by evidence from live search, or by hand — and the
   author's trust index moves, immediately and visibly.
5. **The same person is one record** whether they wrote in one outlet, another
   outlet, or posted a video.

6. **A perma-bear with one lucky hit is identifiable at a glance.** Someone who
   calls a crash every quarter, is wrong nearly every time, and gets remembered
   for the one that landed carries a visible flag — not a mid-range score.

Criteria 2, 3 and 6 are the reason the project exists. A score that cannot separate
a perma-bear from a careful analyst is not measuring anything.

## Surfaces

**Both a web app and an extension, web app first.** They are not alternatives:

- The **extension** answers "what am I looking at right now". It is built.
- The **web app** answers "what is this person's record". Paste an article or a
  channel URL and get the analysis and the ledger.

The web app is prioritised because the broken-clock question cannot be answered
without it. Characterising a record needs the back catalogue, and an extension
only ever sees the page you happen to be on — visiting a channel one video at a
time will never assemble seventeen crash calls. Server-side fetching also gets
full transcripts, which is the current ceiling on video analysis quality.

Same API, same record, two front doors.

## Non-goals

- **Not a fact-checker.** We do not adjudicate truth. We report what a headline
  promised, what the body supported, and how past claims resolved.
- **Not a general credibility rating.** The trust index is a function of tracked
  predictions. It says nothing about whether someone is worth reading.
- **Not automated at scale.** No crawling, no bulk scoring of people who have
  not been read. The extension analyzes the page in front of you.
- **Not a service.** Single machine, SQLite, no auth, local backend.

## The line we do not cross

A trust index reads as a factual claim about a named person. Therefore:

**Seeded outcomes are only ever attached to fictional identities.** The corpus
in `backend/app/data/corpus.json` uses invented people, invented channels, and
reserved `.test` domains. It exists so the scoring machinery can be developed
and tested against a known record.

**Real people are analyzed live, never seeded.** When the extension runs on a
real journalist's article or a real channel's video, it extracts what is
genuinely on the page. Claims start unresolved. A resolution arrives only from
search evidence the user can inspect, or from the user's own judgement — and
both are shown with their reasoning attached.

The test `backend/tests/test_corpus.py::test_corpus_carries_no_real_identities`
enforces the first half of this. The second half is enforced by not building a
mechanism that would violate it: there is no bulk import, and no way to attach
an outcome to a person without a document that person actually published.
