import uuid

from pydantic import BaseModel


class Distribution(BaseModel):
    """Effectif par tranche de 10 % de la note maximale (la dernière tranche inclut 100 %)."""

    bins: list[int]


class Summary(BaseModel):
    assigned: int  # étudiants attribués aujourd'hui
    submitted: int  # étudiants ayant remis au moins une copie (copie retenue : la dernière remise)
    graded: int  # dont la copie retenue est entièrement corrigée : base de toutes les statistiques
    pending: int  # copies retenues avec des réponses encore à corriger
    max_points: float
    passing_score_pct: float
    mean: float | None
    median: float | None
    stdev: float | None
    min: float | None
    max: float | None
    pass_rate: float | None  # part des copies corrigées au-dessus du seuil de réussite
    distribution: Distribution


class OptionStat(BaseModel):
    id: str
    text: str
    correct: bool
    chosen: int


class QuestionStat(BaseModel):
    question_id: uuid.UUID
    number: int
    type: str
    stem: str
    points: float
    answered: int  # réponses non vides
    blank: int
    success: float | None  # indice de réussite : moyenne des points obtenus / points de la question
    discrimination: float | None  # corrélation item / reste de l'épreuve (None si moins de 5 copies)
    options: list[OptionStat]


class AIReliability(BaseModel):
    pairs: int  # réponses ayant une suggestion IA puis une note de l'enseignant
    mean_abs_gap: float | None  # écart moyen absolu, en points
    mean_gap: float | None  # écart moyen signé (IA - enseignant) : > 0 si l'IA note plus large
    within_10pct: float | None  # part des suggestions à moins de 10 % du barème de la note retenue


class ExamAnalytics(BaseModel):
    exam_id: uuid.UUID
    title: str
    summary: Summary
    questions: list[QuestionStat]
    ai: AIReliability
