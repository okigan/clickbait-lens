from __future__ import annotations

from app.analysis.text import sentences


def test_abbreviations_do_not_end_a_sentence():
    assert sentences("Dr. Marsh warned about the U.S. market. The market shrugged.") == [
        "Dr. Marsh warned about the U.S. market.",
        "The market shrugged.",
    ]


def test_inline_citation_markers_do_not_swallow_the_boundary():
    """Academic copy attaches reference numbers straight onto the full stop.

    Found on a real page: ACM Queue renders ``…closer to 14 percent.6,9,17 That
    means…``. With no whitespace after the stop the splitter saw one sentence,
    so two sentences merged into a run-on that was then extracted as a single
    long "claim".
    """
    assert sentences(
        "Developers spend less time coding than assumed.6,9,17 The 2024 report "
        "put the figure closer to 14 percent."
    ) == [
        "Developers spend less time coding than assumed.",
        "The 2024 report put the figure closer to 14 percent.",
    ]


def test_citation_marker_at_the_end_of_the_text():
    assert sentences("Reviews dominate the cycle time.12") == ["Reviews dominate the cycle time."]


def test_decimals_survive_the_citation_rule():
    # "3.14" has a digit before the stop, so the citation rule must not fire.
    assert sentences("Latency rose to 3.14 seconds. Users noticed.") == [
        "Latency rose to 3.14 seconds.",
        "Users noticed.",
    ]
