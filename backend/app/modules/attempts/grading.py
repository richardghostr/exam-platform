"""Correction automatique : fonctions pures, sans accès à la base, testées unitairement.

Règles :
- une réponse vide vaut 0 point ;
- les questions fermées (choix, vrai/faux, numérique) sont notées définitivement ;
- une réponse courte qui ne correspond à une réponse acceptée qu'en ignorant les accents est notée 0
  mais signalée « à vérifier » (probable faute de frappe) ;
- une rédaction n'est jamais notée automatiquement : elle attend toujours un correcteur humain.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

TWO = Decimal("0.01")


@dataclass(frozen=True)
class GradeResult:
    points: Decimal | None  # None : en attente de correction humaine
    needs_review: bool = False
    details: dict = field(default_factory=dict)


def q2(value: Decimal) -> Decimal:
    return value.quantize(TWO, rounding=ROUND_HALF_UP)


def _norm_text(value: str, *, case_sensitive: bool, strip_accents: bool = False) -> str:
    value = unicodedata.normalize("NFC", value)
    value = re.sub(r"\s+", " ", value).strip().rstrip(".!;").strip()
    if not case_sensitive:
        value = value.casefold()
    if strip_accents:
        value = "".join(c for c in unicodedata.normalize("NFD", value) if unicodedata.category(c) != "Mn")
    return value


def parse_number(raw) -> Decimal | None:
    if isinstance(raw, bool) or raw is None:
        return None
    if isinstance(raw, int | float):
        return Decimal(str(raw))
    text = str(raw).strip().replace(" ", "").replace(" ", "").replace(" ", "").replace(",", ".")
    if not re.fullmatch(r"[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?", text):
        return None
    return Decimal(text)


def is_empty(qtype: str, response: dict | None) -> bool:
    if not response:
        return True
    if qtype in ("single_choice", "multiple_choice", "true_false"):
        return not response.get("option_ids")
    if qtype == "numeric":
        return str(response.get("value") or "").strip() == ""
    return not str(response.get("text") or "").strip()


def grade(key: dict, response: dict | None) -> GradeResult:
    """`key` est l'entrée de la clé de correction figée à la publication pour cette question."""
    qtype = key["type"]
    points = Decimal(str(key["points"]))

    if is_empty(qtype, response):
        return GradeResult(Decimal("0.00"), details={"empty": True})

    if qtype in ("single_choice", "true_false"):
        chosen = set(response.get("option_ids") or [])
        ok = chosen == set(key["correct_option_ids"])
        return GradeResult(q2(points if ok else Decimal(0)), details={"correct": ok})

    if qtype == "multiple_choice":
        chosen = set(response.get("option_ids") or [])
        correct = set(key["correct_option_ids"])
        if key.get("mcq_mode") == "partial":
            good = len(chosen & correct)
            bad = len(chosen - correct)
            ratio = max(Decimal(0), Decimal(good - bad) / Decimal(len(correct)))
            return GradeResult(
                q2(points * ratio), details={"good": good, "bad": bad, "expected": len(correct)}
            )
        ok = chosen == correct
        return GradeResult(q2(points if ok else Decimal(0)), details={"correct": ok})

    if qtype == "numeric":
        value = parse_number(response.get("value"))
        if value is None:
            return GradeResult(Decimal("0.00"), details={"unreadable": True})
        expected = Decimal(str(key["value"]))
        tolerance = Decimal(str(key.get("tolerance") or 0))
        ok = abs(value - expected) <= tolerance
        return GradeResult(q2(points if ok else Decimal(0)), details={"correct": ok})

    if qtype == "short_answer":
        if not key.get("accepted_answers"):
            # Question héritée de la v1 sans réponse attendue : seul un humain peut noter.
            return GradeResult(None, needs_review=True, details={"no_expected_answer": True})
        cs = bool(key.get("case_sensitive"))
        given = _norm_text(str(response.get("text")), case_sensitive=cs)
        accepted = [_norm_text(a, case_sensitive=cs) for a in key.get("accepted_answers", [])]
        if given in accepted:
            return GradeResult(q2(points), details={"correct": True})
        loose = _norm_text(given, case_sensitive=cs, strip_accents=True)
        near = any(loose == _norm_text(a, case_sensitive=cs, strip_accents=True) for a in accepted)
        return GradeResult(Decimal("0.00"), needs_review=near, details={"correct": False, "near_match": near})

    if qtype == "essay":
        return GradeResult(None, needs_review=True)

    raise ValueError(f"type de question inconnu : {qtype}")


def validate_response(item: dict, response: dict) -> dict:
    """Vérifie qu'une réponse est cohérente avec la question telle que l'étudiant la voit.
    Retourne la réponse normalisée ; lève ValueError sinon."""
    qtype = item["type"]
    if qtype in ("single_choice", "multiple_choice", "true_false"):
        ids = response.get("option_ids") or []
        if not isinstance(ids, list) or not all(isinstance(i, str) for i in ids):
            raise ValueError("Réponse invalide.")
        ids = list(dict.fromkeys(ids))  # doublons (double clic) retirés avant contrôle
        valid = {o["id"] for o in item["options"]}
        if not set(ids) <= valid:
            raise ValueError("Proposition inconnue.")
        if qtype != "multiple_choice" and len(ids) > 1:
            raise ValueError("Une seule proposition peut être choisie.")
        return {"option_ids": ids}
    if qtype == "numeric":
        raw = response.get("value")
        if raw is not None and not isinstance(raw, str | int | float):
            raise ValueError("Réponse invalide.")
        raw = "" if raw is None else str(raw)
        if len(raw) > 60:
            raise ValueError("Réponse trop longue.")
        return {"value": raw}
    text = response.get("text")
    if text is not None and not isinstance(text, str):
        raise ValueError("Réponse invalide.")
    limit = 500 if qtype == "short_answer" else 50_000
    if text and len(text) > limit:
        raise ValueError("Réponse trop longue.")
    return {"text": text or ""}
