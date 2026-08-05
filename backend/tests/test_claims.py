from __future__ import annotations

from datetime import date

from app.analysis.claims import classify, extract_claims, parse_horizon
from app.models import ClaimKind

REF = date(2024, 6, 1)


def test_prediction_with_year_horizon():
    claim = classify("Global electric vehicle sales will exceed 30 million units by 2030.", REF)
    assert claim is not None
    assert claim.kind is ClaimKind.prediction
    assert claim.target_date.year == 2030
    assert claim.assertiveness > 0.8


def test_hedged_prediction_has_lower_assertiveness():
    firm = classify("Inflation will fall below 2 percent next year.", REF)
    hedged = classify(
        "Inflation may possibly fall below 2 percent next year, some economists suggest.", REF
    )
    assert firm is not None and hedged is not None
    assert hedged.assertiveness < firm.assertiveness


def test_reported_prediction_is_not_the_authors_own():
    claim = classify("The bank had predicted that rates would peak in March.", REF)
    assert claim is None or claim.kind is not ClaimKind.prediction


def test_opinion_is_classified_separately():
    claim = classify("I think the whole policy is frankly outrageous and misguided.", REF)
    assert claim is not None
    assert claim.kind is ClaimKind.opinion


def test_quantified_statement_is_factual():
    claim = classify("Unemployment stood at 4.2 percent in April, the agency reported.", REF)
    assert claim is not None
    assert claim.kind is ClaimKind.factual


def test_relative_horizons():
    assert parse_horizon("within five years the grid will be clean", REF)[1].year == 2029
    assert parse_horizon("over the next two years", REF)[1].year == 2026
    assert parse_horizon("next year", REF)[1].year == 2025
    assert parse_horizon("by the end of this decade", REF)[1].year == 2029


def test_headline_prediction_extracted_first():
    claims = extract_claims(
        body=(
            "The company shipped 1.2 million units last quarter. Analysts expect the "
            "figure to double by 2027. Management declined to comment."
        ),
        title="Acme will double shipments by 2027",
        reference=REF,
    )
    assert claims[0].kind is ClaimKind.headline_promise
    assert any(c.kind is ClaimKind.prediction for c in claims)


def test_short_and_giant_sentences_are_skipped():
    assert classify("It will.", REF) is None
    assert classify("will " * 200, REF) is None


# --- Precision -------------------------------------------------------------
#
# Every test above asks "is this prediction found?" — recall. None asked "is
# this non-prediction rejected?" — precision. A real article (ACM Queue, "Eight
# Myths on Software Engineering and GenAI") produced forty "claims", of which
# the first two on screen were a sentence about completed research and a
# sentence about what evidence shows. Both are below.


def not_a_prediction(sentence: str) -> None:
    claim = classify(sentence, REF)
    assert claim is None or claim.kind is not ClaimKind.prediction, (
        f"classified as a prediction: {sentence!r}"
    )


def test_project_as_a_noun_is_not_a_forecast():
    # "projects" is a noun here. The cue list used to match it as the verb.
    not_a_prediction("Multiple research projects have looked at how developers spend their days.")
    not_a_prediction("The team shipped three infrastructure projects last quarter.")


def test_project_as_a_verb_still_is_a_forecast():
    claim = classify("The agency projects that demand will double by 2030.", REF)
    assert claim is not None and claim.kind is ClaimKind.prediction


def test_reported_evidence_is_not_the_authors_own_forecast():
    not_a_prediction(
        "Taken together, the evidence suggests many things impact whether adoption "
        "will be successful in a given organization."
    )
    not_a_prediction("Research shows teams will adopt whatever tooling is cheapest.")
    not_a_prediction("Studies show that review latency will dominate cycle time.")


def test_embedded_question_is_not_a_prediction():
    not_a_prediction("It remains an open question whether the tooling will pay for itself.")
    # The modal is not the only cue here, so the forecast survives.
    claim = classify(
        "Whether it crashes is unclear, but we forecast a 20 percent drop by 2027.", REF
    )
    assert claim is not None and claim.kind is ClaimKind.prediction


def test_ordinary_article_prose_yields_few_predictions():
    """A precision floor on prose that contains exactly one forecast.

    The failure this guards against is quantitative, not categorical: the
    extractor returned forty claims on a 2,000-word article that makes one
    prediction, and the count itself was the tell.
    """
    body = (
        "Generative AI is reshaping software engineering, but the narrative has "
        "gotten ahead of the evidence. Multiple research projects have looked at "
        "how developers spend their days. The evidence suggests many things "
        "impact whether these tools will be successful in a given team. "
        "This article examines eight of the most common misconceptions. "
        "Adoption will exceed 80 percent of enterprise teams by 2027."
    )
    claims = extract_claims(body=body, title="Eight myths on software engineering", reference=REF)
    predictions = [c for c in claims if c.kind is ClaimKind.prediction]
    assert len(predictions) == 1, [c.text for c in predictions]
    assert "80 percent" in predictions[0].text
