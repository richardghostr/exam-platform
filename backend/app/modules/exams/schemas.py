import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class ResultsPolicy(BaseModel):
    show_score: bool = True
    show_answers: bool = True
    show_correct_answers: bool = True
    show_feedback: bool = True


class ProctoringPolicy(BaseModel):
    """Surveillance (signaux, avec consentement) et mode examen sécurisé (restrictions de l'interface)."""

    enabled: bool = False
    camera: bool = False
    microphone: bool = False
    browser: bool = True  # changements d'onglet, sortie du plein écran, copier-coller
    # Mode sécurisé : s'applique même sans surveillance, car il ne collecte aucune donnée.
    fullscreen_required: bool = False
    block_context_menu: bool = False
    block_clipboard: bool = False  # copier, couper, coller, tout sélectionner, imprimer, enregistrer
    exit_code_required: bool = False  # « Quitter l'examen » exige un code remis par l'enseignant
    # Sorties tolérées (onglet masqué ou plein écran quitté) ; None : pas de limite. Exige la surveillance.
    max_exits: int | None = Field(default=None, ge=0, le=50)
    exits_action: Literal["warn", "submit"] = "warn"

    @model_validator(mode="after")
    def _coherent(self):
        if self.max_exits is not None:
            if not self.enabled or not (self.browser or self.fullscreen_required):
                raise ValueError(
                    "Limiter les sorties suppose de les détecter : activez la surveillance du navigateur "
                    "ou le plein écran obligatoire."
                )
        elif self.exits_action == "submit":
            raise ValueError("La remise automatique suppose un nombre de sorties tolérées.")
        return self


class ExamIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    instructions: str | None = Field(default=None, max_length=10000)
    subject_id: uuid.UUID | None = None
    opens_at: datetime
    closes_at: datetime
    duration_minutes: int = Field(ge=1, le=1440)
    max_attempts: int = Field(default=1, ge=1, le=10)
    passing_score_pct: Decimal = Field(default=Decimal(50), ge=0, le=100)
    shuffle_questions: bool = False
    shuffle_options: bool = False
    results_policy: ResultsPolicy = Field(default_factory=ResultsPolicy)
    proctoring_policy: ProctoringPolicy = Field(default_factory=ProctoringPolicy)

    @model_validator(mode="after")
    def _window(self):
        if self.opens_at.tzinfo is None or self.closes_at.tzinfo is None:
            raise ValueError("Les dates doivent préciser leur fuseau horaire.")
        if self.closes_at <= self.opens_at:
            raise ValueError("La fermeture doit être postérieure à l'ouverture.")
        return self


class ItemIn(BaseModel):
    question_id: uuid.UUID
    points: Decimal | None = Field(default=None, gt=0, le=1000)
    mcq_mode: Literal["all_or_nothing", "partial"] = "all_or_nothing"


class SectionIn(BaseModel):
    title: str = Field(default="", max_length=200)
    items: list[ItemIn] = Field(default_factory=list, max_length=200)


class ContentIn(BaseModel):
    sections: list[SectionIn] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def _unique(self):
        ids = [i.question_id for s in self.sections for i in s.items]
        if len(ids) != len(set(ids)):
            raise ValueError("Une même question apparaît deux fois dans l'examen.")
        return self


class AssignmentsIn(BaseModel):
    class_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    user_ids: list[uuid.UUID] = Field(default_factory=list, max_length=2000)


class ItemOut(BaseModel):
    question_id: uuid.UUID
    type: str
    type_label: str
    stem: str
    points: float
    mcq_mode: str


class SectionOut(BaseModel):
    title: str
    items: list[ItemOut]


class ExamSummary(BaseModel):
    id: uuid.UUID
    title: str
    status: str
    phase: Literal["draft", "scheduled", "open", "closed", "archived"]
    opens_at: datetime
    closes_at: datetime
    duration_minutes: int
    question_count: int
    max_points: float
    assigned_students: int
    submitted: int
    in_progress: int
    pending_reviews: int
    results_published: bool
    owner_name: str
    open_incidents: int = 0  # signaux de surveillance regroupés, ouverts ou en cours d'examen


class ExamDetail(ExamSummary):
    description: str | None
    instructions: str | None
    subject_id: uuid.UUID | None
    max_attempts: int
    passing_score_pct: float
    shuffle_questions: bool
    shuffle_options: bool
    results_policy: ResultsPolicy
    proctoring_policy: ProctoringPolicy
    sections: list[SectionOut]
    class_ids: list[uuid.UUID]
    user_ids: list[uuid.UUID]
    editable_content: bool
    problems: list[str]
