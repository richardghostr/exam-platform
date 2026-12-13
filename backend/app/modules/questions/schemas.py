import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, model_validator

QuestionType = Literal["single_choice", "multiple_choice", "true_false", "short_answer", "numeric", "essay"]

TYPE_LABELS = {
    "single_choice": "Choix unique",
    "multiple_choice": "Choix multiple",
    "true_false": "Vrai / faux",
    "short_answer": "Réponse courte",
    "numeric": "Réponse numérique",
    "essay": "Rédaction",
}


class OptionIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    is_correct: bool = False


class RubricCriterion(BaseModel):
    label: str = Field(min_length=1, max_length=300)
    points: Decimal = Field(gt=0, le=1000)


class QuestionSettings(BaseModel):
    # vrai / faux
    correct: bool | None = None
    # réponse courte
    accepted_answers: list[str] = Field(default_factory=list, max_length=30)
    case_sensitive: bool = False
    # numérique
    value: float | None = None
    tolerance: float = Field(default=0, ge=0)
    # rédaction
    model_answer: str | None = Field(default=None, max_length=20000)
    rubric: list[RubricCriterion] = Field(default_factory=list, max_length=20)


class QuestionIn(BaseModel):
    type: QuestionType
    stem: str = Field(min_length=1, max_length=20000)
    explanation: str | None = Field(default=None, max_length=20000)
    default_points: Decimal = Field(default=Decimal(1), gt=0, le=1000)
    difficulty: int = Field(default=2, ge=1, le=5)
    tags: list[str] = Field(default_factory=list, max_length=10)
    subject_id: uuid.UUID | None = None
    shared: bool = False
    status: Literal["draft", "ready"] = "ready"
    options: list[OptionIn] = Field(default_factory=list, max_length=10)
    settings: QuestionSettings = Field(default_factory=QuestionSettings)

    @model_validator(mode="after")
    def _check_type_rules(self):
        t, opts, s = self.type, self.options, self.settings
        correct = sum(o.is_correct for o in opts)
        if t in ("single_choice", "multiple_choice"):
            if len(opts) < 2:
                raise ValueError("Une question à choix demande au moins 2 propositions.")
            if t == "single_choice" and correct != 1:
                raise ValueError("Un choix unique demande exactement une bonne réponse.")
            if t == "multiple_choice" and correct < 1:
                raise ValueError("Indiquez au moins une bonne réponse.")
            if len({o.text.strip().lower() for o in opts}) != len(opts):
                raise ValueError("Deux propositions sont identiques.")
        elif opts:
            raise ValueError("Ce type de question n'a pas de propositions.")
        if t == "true_false" and s.correct is None:
            raise ValueError("Indiquez si l'affirmation est vraie ou fausse.")
        if t == "short_answer":
            s.accepted_answers = [a.strip() for a in s.accepted_answers if a.strip()]
            if not s.accepted_answers:
                raise ValueError("Indiquez au moins une réponse acceptée.")
        if t == "numeric" and s.value is None:
            raise ValueError("Indiquez la valeur attendue.")
        if t == "essay" and s.rubric and sum(c.points for c in s.rubric) != self.default_points:
            raise ValueError("Le total des critères doit être égal au barème de la question.")
        self.tags = sorted({tag.strip().lower()[:40] for tag in self.tags if tag.strip()})
        return self


class OptionOut(BaseModel):
    id: uuid.UUID
    text: str
    is_correct: bool


class QuestionOut(BaseModel):
    id: uuid.UUID
    type: QuestionType
    type_label: str
    stem: str
    explanation: str | None
    default_points: float
    difficulty: int
    tags: list[str]
    subject_id: uuid.UUID | None
    shared: bool
    status: str
    origin: str
    options: list[OptionOut]
    settings: dict
    owner_id: uuid.UUID
    owner_name: str
    editable: bool
    used_in_exams: int
    updated_at: datetime
