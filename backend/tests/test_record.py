"""Broken-clock detection.

The case this exists for: someone who predicts a crash every quarter, is wrong
almost every time, and gets remembered for the one call that landed. Accuracy
alone does not separate them from a forecaster who makes fewer, better calls.
"""

from __future__ import annotations

from app.models import Claim, ClaimKind, Resolution
from app.scoring import profile_record
from app.scoring.record import group_repeat_calls


def claim(
    text: str,
    resolution: Resolution = Resolution.unresolved,
    direction: str = "down",
    assertiveness: float = 0.9,
    has_deadline: bool = True,
) -> Claim:
    from datetime import UTC, datetime

    return Claim(
        text=text,
        kind=ClaimKind.prediction,
        assertiveness=assertiveness,
        extraction_confidence=0.8,
        direction=direction,
        resolution=resolution,
        target_date=datetime(2025, 12, 31, tzinfo=UTC) if has_deadline else None,
    )


def perma_bear() -> list[Claim]:
    """Seven crash calls, one of which landed."""
    return [
        claim("The market will fall by more than 20 percent this year", Resolution.true),
        claim("The market will fall by at least 30 percent next year", Resolution.false),
        claim("The market will fall below 3000 points by December", Resolution.false),
        claim("A recession will begin before the end of the year", Resolution.false),
        claim("Ten regional banks will fail this year", Resolution.mostly_false),
        claim("The dollar index will fall below 90", Resolution.false),
        claim("Housing will collapse by more than 25 percent", Resolution.false),
    ]


def careful_forecaster() -> list[Claim]:
    return [
        claim("Gas prices will fall below 50 euros", Resolution.true, "down", 0.8),
        claim("Capacity will exceed 200 billion cubic metres", Resolution.true, "up", 0.75),
        claim(
            "Industrial demand will remain 15 percent lower", Resolution.mostly_true, "down", 0.7
        ),
        claim("The bank will hold rates above 3 percent", Resolution.mostly_true, "up", 0.8),
        claim("Chip capex will decline more than 20 percent", Resolution.false, "down", 0.6),
    ]


def test_perma_bear_is_flagged_as_a_broken_clock():
    profile = profile_record(perma_bear())

    assert profile.broken_clock
    assert profile.hits == 1
    assert profile.batting_average is not None and profile.batting_average < 0.2
    assert profile.dominant_direction == "down"
    assert profile.directional_bias == 1.0
    assert "Broken clock" in profile.verdict


def test_the_one_lucky_hit_does_not_rescue_the_record():
    """A broken clock is right twice a day. That is the point of the phrase."""
    profile = profile_record(perma_bear())
    assert profile.hits == 1
    assert profile.broken_clock
    assert profile.naive_baseline_better, (
        "saying 'this will not happen' every time should have scored better"
    )


def test_careful_forecaster_is_not_flagged():
    profile = profile_record(careful_forecaster())
    assert not profile.broken_clock
    assert profile.batting_average is not None and profile.batting_average >= 0.7
    assert profile.dominant_direction in {"down", "mixed"}
    assert not profile.naive_baseline_better


def test_being_right_while_one_directional_is_not_a_broken_clock():
    """One-sidedness alone is not the offence — being one-sided and wrong is."""
    claims = [claim(f"Prices will fall in {year}", Resolution.true) for year in range(2020, 2025)]
    profile = profile_record(claims)

    assert profile.directional_bias == 1.0
    assert not profile.broken_clock
    assert "calls a decline" in profile.verdict


def test_a_thin_record_gets_no_verdict():
    profile = profile_record([claim("The market will fall", Resolution.false)])
    assert not profile.broken_clock
    assert "too few" in profile.verdict


def test_restated_calls_are_grouped():
    claims = [
        claim("The market will fall by more than 20 percent this year"),
        claim("The market will fall by more than 20 percent next year"),
        claim("Semiconductor capital expenditure will decline sharply"),
    ]
    clusters = group_repeat_calls(claims)
    assert len(clusters) == 2, "the two market calls are the same call restated"


def test_repetition_is_reported():
    claims = perma_bear() + [
        claim("The market will fall by more than 20 percent again", Resolution.false),
        claim("The market will fall by more than 20 percent soon", Resolution.false),
    ]
    profile = profile_record(claims)
    assert profile.repeat_calls >= 2
    assert profile.distinct_calls < profile.tracked_claims
    assert any("restate" in note for note in profile.notes)


def test_unfalsifiable_predictions_are_called_out():
    claims = [claim(f"Something bad will happen {i}", has_deadline=False) for i in range(5)]
    profile = profile_record(claims)
    assert profile.falsifiable_share == 0.0
    assert any("deadline" in note for note in profile.notes)


def test_skill_is_withheld_rather_than_misleading():
    """A perfect record must not be told it lacks skill.

    The base-rate reference is built from the same outcomes it scores, so on a
    five-for-five record the reference is perfect too and any honest confidence
    below 1.0 loses to it. Reporting that as "no skill" would be wrong.
    """
    perfect = [claim(f"Prices will fall in {year}", Resolution.true) for year in range(2020, 2026)]
    assert profile_record(perfect).skill_vs_base_rate is None

    # The perma-bear's outcomes do vary, so the comparison is meaningful there.
    profile = profile_record(perma_bear())
    assert profile.skill_vs_base_rate is not None
    assert profile.skill_vs_base_rate < 0


def test_hedging_is_not_a_shield_from_the_hit_rate():
    """Softly-worded wrong calls still count as misses."""
    hedged = [
        claim(f"Prices may possibly fall in {year}", Resolution.false, assertiveness=0.3)
        for year in range(2020, 2026)
    ]
    profile = profile_record(hedged)
    assert profile.batting_average == 0.0
    assert profile.broken_clock


def test_vague_statements_are_counted_not_dropped():
    """The denominator is the argument.

    Excluding the mushy statements is what let the Cramer analysis choose which
    calls counted. Someone who speaks mostly in generalities must show up as
    unmeasured, not as unblemished.
    """
    from app.models import ClaimKind as K

    opinions = [
        Claim(
            text=f"I like this one {i}",
            kind=K.opinion,
            assertiveness=0.5,
            extraction_confidence=0.5,
        )
        for i in range(6)
    ]
    profile = profile_record(opinions + [claim("Prices will fall", Resolution.false)])

    assert profile.tracked_claims == 1
    assert profile.vague_statements == 6
    assert any("too vague to score" in note for note in profile.notes)


def test_a_record_inside_one_market_period_is_flagged():
    """A perma-bull looks like a genius across a bull run. Span makes that visible."""
    from datetime import UTC, datetime

    from app.models import Article

    claims = []
    for month in range(1, 6):
        c = claim(f"Prices will fall in month {month}", Resolution.false)
        c.article = Article(
            url=f"https://x.test/{month}",
            title="t",
            published_at=datetime(2023, month, 1, tzinfo=UTC),
        )
        claims.append(c)

    profile = profile_record(claims)
    assert profile.period_months is not None and profile.period_months < 12
    assert any("one market period" in note for note in profile.notes)


def test_period_is_absent_when_publication_dates_are():
    profile = profile_record(perma_bear())
    assert profile.period_start is None
    assert profile.period_months is None
