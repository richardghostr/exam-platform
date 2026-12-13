from decimal import Decimal

import pytest

from app.modules.attempts.grading import grade, parse_number, validate_response


def key(type_, **kw):
    base = {"type": type_, "points": "2", "mcq_mode": "all_or_nothing", "correct_option_ids": [],
            "accepted_answers": [], "case_sensitive": False, "value": None, "tolerance": 0}
    return base | kw


def test_single_choice():
    k = key("single_choice", correct_option_ids=["a"])
    assert grade(k, {"option_ids": ["a"]}).points == Decimal("2.00")
    assert grade(k, {"option_ids": ["b"]}).points == Decimal("0.00")
    assert grade(k, {}).points == Decimal("0.00")


def test_multiple_choice_all_or_nothing_and_partial():
    k = key("multiple_choice", points="3", correct_option_ids=["a", "b"])
    assert grade(k, {"option_ids": ["a", "b"]}).points == Decimal("3.00")
    assert grade(k, {"option_ids": ["a"]}).points == Decimal("0.00")
    k["mcq_mode"] = "partial"
    assert grade(k, {"option_ids": ["a"]}).points == Decimal("1.50")
    # Une mauvaise case annule une bonne : cocher tout ne rapporte rien.
    assert grade(k, {"option_ids": ["a", "c"]}).points == Decimal("0.00")
    assert grade(k, {"option_ids": ["a", "b", "c"]}).points == Decimal("1.50")


def test_numeric_with_tolerance_and_french_decimal_comma():
    k = key("numeric", value=3.14, tolerance=0.01)
    assert grade(k, {"value": "3,14"}).points == Decimal("2.00")
    assert grade(k, {"value": "3.15"}).points == Decimal("2.00")
    assert grade(k, {"value": "3.2"}).points == Decimal("0.00")
    assert grade(k, {"value": "trois"}).details == {"unreadable": True}
    assert parse_number("1 000,5") == Decimal("1000.5")
    assert parse_number(True) is None


def test_short_answer_exact_and_near_match_goes_to_teacher():
    k = key("short_answer", accepted_answers=["Équateur"])
    assert grade(k, {"text": "  équateur. "}).points == Decimal("2.00")
    near = grade(k, {"text": "Equateur"})
    # Accent manquant : 0 provisoire, mais l'enseignant tranche.
    assert near.points == Decimal("0.00") and near.needs_review
    wrong = grade(k, {"text": "Pérou"})
    assert wrong.points == Decimal("0.00") and not wrong.needs_review
    # Sans réponse attendue (question héritée de la v1), jamais de 0 automatique.
    legacy = grade(key("short_answer"), {"text": "Yaoundé"})
    assert legacy.points is None and legacy.needs_review


def test_essay_never_graded_automatically():
    r = grade(key("essay"), {"text": "Ma réponse développée"})
    assert r.points is None and r.needs_review
    # Une copie blanche vaut 0 sans mobiliser l'enseignant.
    assert grade(key("essay"), {"text": "   "}).points == Decimal("0.00")


def test_validate_response_rejects_foreign_or_multiple_options():
    item = {"type": "single_choice", "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}]}
    assert validate_response(item, {"option_ids": ["a", "a"]}) == {"option_ids": ["a"]}
    with pytest.raises(ValueError):
        validate_response(item, {"option_ids": ["z"]})
    with pytest.raises(ValueError):
        validate_response(item, {"option_ids": ["a", "b"]})
    with pytest.raises(ValueError):
        validate_response({"type": "short_answer"}, {"text": "x" * 501})
    assert validate_response({"type": "essay"}, {"text": None}) == {"text": ""}
