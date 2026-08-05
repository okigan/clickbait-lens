"""What kind of forecaster is this?

The trust index answers "how did their calls turn out". That is not enough. A
perma-bear who calls a crash every quarter will eventually be right — a crash
does arrive every several years — and that one hit is the clip that gets shared.
Their batting average is dismal, but a single accuracy number computed over
resolved claims can still look merely mediocre, and the one hit looks like
foresight.

This module measures the *shape* of a record rather than its average:

* **Batting average** — of the calls that resolved, how many landed. Blunt, and
  the first thing anyone wants to know.
* **Directional bias** — does this person ever call anything but one direction?
  Someone who only ever predicts decline carries no information, however often
  decline eventually arrives.
* **Repetition** — how many of those calls are the same call restated. Twenty
  videos saying "the crash is coming" is one prediction with twenty airings.
* **Naive baseline** — would flatly answering "no, that won't happen" to every
  one of their predictions have scored better? For a broken clock the answer is
  yes, and that comparison is the whole argument in one line.

A record is flagged ``broken_clock`` when those line up: one-directional, poor
batting average, and beaten by the naive baseline or padded with restatements.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field

from ..analysis.text import content_words, jaccard, stems
from ..models import Claim, ClaimKind

#: A claim counts as a hit at or above this outcome value (true / mostly true).
HIT_THRESHOLD = 0.75

#: Two claims are the same call if their substantive terms overlap this much
#: and they point the same way.
SAME_CALL_SIMILARITY = 0.45

#: Below this many resolved claims we do not draw conclusions about shape.
MIN_RESOLVED_FOR_VERDICT = 4

#: Above this share in one direction, a forecaster is effectively one-sided —
#: but only once there are enough directional calls for that to mean anything.
ONE_SIDED_THRESHOLD = 0.75
MIN_DIRECTIONAL_CALLS = 3

#: At or below this batting average, the calls are not landing.
POOR_BATTING_AVERAGE = 0.35

#: The base-rate reference is derived from the same outcomes it scores, so when
#: those outcomes barely vary the reference is near-perfect by construction and
#: the skill score collapses into a large negative number that means nothing.
#: Below this much outcome variance we decline to report skill at all.
MIN_OUTCOME_VARIANCE = 0.05


@dataclass
class RecordProfile:
    tracked_claims: int
    resolved: int
    hits: int
    #: Hits / resolved. None when nothing has resolved.
    batting_average: float | None
    dominant_direction: str
    #: Share of directional claims pointing the dominant way. 1.0 = never varies.
    directional_bias: float
    distinct_calls: int
    repeat_calls: int
    #: Share of predictions carrying a deadline they can be judged against.
    falsifiable_share: float
    #: Statements seen from this author that were too vague to score at all.
    vague_statements: int
    #: Publication span of the tracked predictions, and its length in months.
    period_start: str | None
    period_end: str | None
    period_months: float | None
    #: Brier skill vs. always predicting the base rate. Negative = no skill.
    skill_vs_base_rate: float | None
    #: True when "this will not happen", said every time, would have scored better.
    naive_baseline_better: bool
    broken_clock: bool
    verdict: str
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


def _outcome_pairs(claims: list[Claim]) -> list[tuple[float, float]]:
    """``(asserted_confidence, actual_outcome)`` for every resolved claim."""
    pairs = []
    for claim in claims:
        outcome = claim.outcome
        if outcome is not None:
            pairs.append((claim.assertiveness, outcome))
    return pairs


def group_repeat_calls(claims: list[Claim]) -> list[list[Claim]]:
    """Cluster claims that are the same call restated.

    Greedy and order-dependent, which is fine: the metric it feeds is "roughly
    how much of this record is repetition", not an exact partition.
    """
    clusters: list[list[Claim]] = []
    fingerprints: list[set[str]] = []

    for claim in claims:
        terms = stems(content_words(claim.text))
        if not terms:
            clusters.append([claim])
            fingerprints.append(terms)
            continue
        for index, existing in enumerate(fingerprints):
            same_direction = clusters[index][0].direction == claim.direction
            if same_direction and jaccard(terms, existing) >= SAME_CALL_SIMILARITY:
                clusters[index].append(claim)
                break
        else:
            clusters.append([claim])
            fingerprints.append(terms)
    return clusters


def _skill_vs_base_rate(pairs: list[tuple[float, float]]) -> float | None:
    """Brier skill score against a forecaster who always predicts the base rate.

    ``1`` is perfect, ``0`` is no better than knowing how often this sort of
    thing happens, and negative means the forecaster is actively worse than that
    baseline.

    Returns ``None`` rather than a misleading number when the sample is too small
    or the outcomes too one-sided. The reference is built from the same outcomes
    it scores, so a forecaster who went five for five would otherwise be told
    they lack skill — the reference built from their perfect record is perfect
    too, and every honest confidence below 1.0 loses to it.
    """
    if len(pairs) < MIN_RESOLVED_FOR_VERDICT:
        return None
    outcomes = [outcome for _, outcome in pairs]
    base_rate = sum(outcomes) / len(outcomes)
    reference = sum((base_rate - o) ** 2 for o in outcomes) / len(outcomes)
    if reference < MIN_OUTCOME_VARIANCE:
        return None
    brier = sum((f - o) ** 2 for f, o in pairs) / len(pairs)
    return round(1 - brier / reference, 3)


def _naive_is_better(pairs: list[tuple[float, float]]) -> bool:
    """Would answering "no, that won't happen" every time have scored better?"""
    if not pairs:
        return False
    brier = sum((f - o) ** 2 for f, o in pairs) / len(pairs)
    naive = sum(o**2 for _, o in pairs) / len(pairs)
    return brier > naive


def _direction_stats(claims: list[Claim]) -> tuple[str, float, int]:
    """``(dominant direction, share pointing that way, directional call count)``."""
    directional = [c for c in claims if c.direction in ("down", "up")]
    if not directional:
        return "mixed", 0.0, 0
    down = sum(1 for c in directional if c.direction == "down")
    up = len(directional) - down
    if down == up:
        return "mixed", round(down / len(directional), 3), len(directional)
    dominant = "down" if down > up else "up"
    return dominant, round(max(down, up) / len(directional), 3), len(directional)


def _period(claims: list[Claim]) -> tuple[str | None, str | None, float | None]:
    """When these predictions were published, and over how many months.

    A record concentrated in one stretch of time is a record of one market
    regime. A perma-bull looks like a genius across a bull run, and a perma-bear
    looks like one across a crash; the span is what lets a reader discount that.
    """
    dates = [
        c.article.published_at
        for c in claims
        if c.article is not None and c.article.published_at is not None
    ]
    if not dates:
        return None, None, None
    first, last = min(dates), max(dates)
    months = round((last - first).days / 30.44, 1)
    return first.date().isoformat(), last.date().isoformat(), months


def _describe(direction: str) -> str:
    return {"down": "a decline", "up": "a rise"}.get(direction, "a change")


def _denominator_notes(
    predictions: list[Claim], falsifiable: int, falsifiable_share: float, vague: int
) -> list[str]:
    """Notes about what the record leaves out.

    The denominator is the argument. A record that counts only the crisp calls
    flatters whoever made them, and one that never produces a crisp call cannot
    be judged at all — both need saying out loud.
    """
    notes: list[str] = []
    if predictions and falsifiable_share < 0.5:
        notes.append(
            f"Only {falsifiable} of {len(predictions)} predictions carry a deadline, "
            "so most of them can never be judged."
        )
    if vague >= max(3, len(predictions)):
        notes.append(
            f"{vague} further statements were too vague to score. A record built only from "
            "the specific calls flatters someone who mostly speaks in generalities."
        )
    return notes


def profile_record(claims: list[Claim]) -> RecordProfile:
    """Build the shape-of-the-record profile for one author."""
    predictions = [
        c for c in claims if c.kind in (ClaimKind.prediction, ClaimKind.headline_promise)
    ]
    resolved = [c for c in predictions if c.outcome is not None]
    pairs = _outcome_pairs(resolved)

    hits = sum(1 for c in resolved if (c.outcome or 0) >= HIT_THRESHOLD)
    batting_average = round(hits / len(resolved), 3) if resolved else None

    dominant_direction, directional_bias, directional_calls = _direction_stats(predictions)
    clusters = group_repeat_calls(predictions)
    distinct_calls = len(clusters)
    repeat_calls = len(predictions) - distinct_calls
    falsifiable = sum(1 for c in predictions if c.target_date is not None)
    falsifiable_share = round(falsifiable / len(predictions), 3) if predictions else 0.0

    # Statements too vague to score. Reporting this is what stops a record from
    # being laundered by counting only the crisp calls — and it is the only way
    # someone who speaks exclusively in hedges shows up as unmeasured rather
    # than as unblemished.
    vague_statements = len(claims) - len(predictions)
    period_start, period_end, period_months = _period(predictions)

    skill = _skill_vs_base_rate(pairs)
    naive_better = _naive_is_better(pairs)

    notes: list[str] = []
    broken_clock = False

    if len(resolved) < MIN_RESOLVED_FOR_VERDICT:
        verdict = (
            f"{len(resolved)} of {len(predictions)} tracked predictions have resolved — "
            "too few to characterise this record."
        )
        notes.extend(
            _denominator_notes(predictions, falsifiable, falsifiable_share, vague_statements)
        )
    else:
        one_sided = (
            directional_calls >= MIN_DIRECTIONAL_CALLS and directional_bias >= ONE_SIDED_THRESHOLD
        )
        poor = (batting_average or 0) <= POOR_BATTING_AVERAGE
        broken_clock = one_sided and poor and (naive_better or repeat_calls >= 2)

        share = f"{hits} of {len(resolved)}"
        if broken_clock:
            verdict = (
                f"Broken clock: calls {_describe(dominant_direction)} in "
                f"{directional_bias:.0%} of predictions, and only {share} resolved true."
            )
        elif poor:
            verdict = f"Poor hit rate: {share} resolved predictions came true."
        elif one_sided:
            verdict = (
                f"{share} resolved predictions came true, but this forecaster calls "
                f"{_describe(dominant_direction)} {directional_bias:.0%} of the time."
            )
        else:
            verdict = f"{share} resolved predictions came true, across both directions."

        if one_sided:
            notes.append(
                f"Almost every call points one way ({dominant_direction}). A forecaster who "
                "never varies direction carries little information even when they are right."
            )
        if naive_better:
            notes.append(
                "Flatly answering 'this will not happen' to every one of these predictions "
                "would have been more accurate than following them."
            )
        if repeat_calls >= 2:
            notes.append(
                f"{repeat_calls} of {len(predictions)} predictions restate an earlier call — "
                f"{distinct_calls} genuinely distinct predictions in total."
            )
        if skill is not None and skill < 0:
            notes.append(
                "Scores worse than simply assuming the historical base rate for these events."
            )
        notes.extend(
            _denominator_notes(predictions, falsifiable, falsifiable_share, vague_statements)
        )
        if period_months is not None and period_months < 12 and len(resolved) >= 4:
            notes.append(
                f"Every tracked prediction falls inside a {period_months:.0f}-month window, "
                "so this record reflects one market period rather than a range of them."
            )

    return RecordProfile(
        tracked_claims=len(predictions),
        resolved=len(resolved),
        hits=hits,
        batting_average=batting_average,
        dominant_direction=dominant_direction,
        directional_bias=directional_bias,
        distinct_calls=distinct_calls,
        repeat_calls=repeat_calls,
        falsifiable_share=falsifiable_share,
        vague_statements=vague_statements,
        period_start=period_start,
        period_end=period_end,
        period_months=period_months,
        skill_vs_base_rate=skill,
        naive_baseline_better=naive_better,
        broken_clock=broken_clock,
        verdict=verdict,
        notes=notes,
    )
