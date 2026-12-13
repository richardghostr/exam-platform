import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------- étudiant : liste et passage


class ProctoringInfo(BaseModel):
    """Ce que l'étudiant doit savoir de la surveillance avant de commencer."""

    enabled: bool = False
    camera: bool = False
    microphone: bool = False
    browser: bool = False
    fullscreen_required: bool = False
    # Mode examen sécurisé (indépendant de la surveillance)
    block_context_menu: bool = False
    block_clipboard: bool = False
    exit_code_required: bool = False
    max_exits: int | None = None
    exits_action: str = "warn"


class StartIn(BaseModel):
    proctoring_consent: bool = False


class StudentExamOut(BaseModel):
    id: uuid.UUID
    title: str
    subject_name: str | None
    teacher_name: str
    phase: Literal["scheduled", "open", "closed"]
    opens_at: datetime
    closes_at: datetime
    duration_minutes: int
    question_count: int
    max_attempts: int
    attempts_used: int
    in_progress_attempt_id: uuid.UUID | None
    can_start: bool
    proctoring: ProctoringInfo
    results: list[AttemptBrief]


class AttemptBrief(BaseModel):
    attempt_id: uuid.UUID
    number: int
    status: str
    submitted_at: datetime | None
    result_available: bool


class OptionView(BaseModel):
    id: str
    text: str


class ItemView(BaseModel):
    question_id: str
    type: str
    stem: str
    points: float
    options: list[OptionView] = []
    response: dict = {}
    flagged: bool = False
    client_revision: int = 0


class SectionView(BaseModel):
    title: str
    items: list[ItemView]


class AttemptView(BaseModel):
    """Ce que voit l'étudiant pendant l'épreuve : jamais de solution."""

    id: uuid.UUID
    exam_id: uuid.UUID
    title: str
    instructions: str | None
    status: str
    submit_reason: str | None = None
    started_at: datetime
    deadline_at: datetime
    server_now: datetime
    remaining_seconds: int
    sections: list[SectionView]
    answered: int
    total: int
    proctoring: ProctoringInfo
    proctoring_consent_at: datetime | None


class AnswerIn(BaseModel):
    response: dict[str, Any] = Field(default_factory=dict)
    client_revision: int = Field(ge=0)
    flagged: bool = False


class AnswerSaved(BaseModel):
    question_id: str
    client_revision: int
    saved_at: datetime
    stale: bool  # vrai si une version plus récente était déjà enregistrée


class SubmitOut(BaseModel):
    id: uuid.UUID
    status: str
    submitted_at: datetime | None
    submit_reason: str | None


# ---------------------------------------------------------------- enseignant : copies et correction


class AttemptRow(BaseModel):
    id: uuid.UUID
    student_id: uuid.UUID
    student_name: str
    number: int
    status: str
    started_at: datetime
    submitted_at: datetime | None
    submit_reason: str | None
    score_points: float | None
    max_points: float
    pending_reviews: int
    open_incidents: int = 0
    extra_attempts: int = 0  # tentatives supplémentaires accordées à cet étudiant pour cet examen
    exit_code_failures: int = 0  # saisies de code de sortie erronées


class GradeEntry(BaseModel):
    source: str
    points: float | None
    feedback: str | None
    grader_name: str | None
    created_at: datetime
    details: dict = {}  # suggestion IA : justification, critères, confiance, modèle


class ReviewItem(BaseModel):
    question_id: str
    type: str
    stem: str
    points: float
    options: list[OptionView] = []
    response: dict
    key: dict
    awarded: float | None
    needs_review: bool
    grade_source: str | None
    feedback: str | None
    history: list[GradeEntry]


class ReviewOut(BaseModel):
    attempt: AttemptRow
    exam_id: uuid.UUID
    exam_title: str
    teacher_comment: str | None
    results_published: bool
    sections: list[dict]  # [{title, items: [ReviewItem]}]


class GradeIn(BaseModel):
    points: Decimal = Field(ge=0, le=1000)
    feedback: str | None = Field(default=None, max_length=10000)


class CommentIn(BaseModel):
    comment: str | None = Field(default=None, max_length=10000)


class PublishResultsOut(BaseModel):
    published: int
    results_published_at: datetime


# ---------------------------------------------------------------- étudiant : résultat publié


class ResultItem(BaseModel):
    question_id: str
    type: str
    stem: str
    points: float
    options: list[OptionView] = []
    response: dict | None = None
    awarded: float | None = None
    correct_option_ids: list[str] | None = None
    accepted_answers: list[str] | None = None
    expected_value: float | None = None
    explanation: str | None = None
    feedback: str | None = None


class ResultOut(BaseModel):
    attempt_id: uuid.UUID
    exam_title: str
    submitted_at: datetime | None
    score_points: float | None
    max_points: float
    score_pct: float | None
    passed: bool | None
    teacher_comment: str | None
    sections: list[dict]  # [{title, items: [ResultItem]}]


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    title: str
    body: str | None
    link: str | None
    read_at: datetime | None
    created_at: datetime


StudentExamOut.model_rebuild()
