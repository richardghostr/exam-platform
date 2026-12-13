import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, IdMixin


class Attempt(IdMixin, Base):
    __tablename__ = "attempts"
    __table_args__ = (
        CheckConstraint("status IN ('in_progress','submitted','graded','published','voided')", name="status"),
        CheckConstraint(
            "submit_reason IN ('user','timeout','closed','exit_code','exit_limit')", name="submit_reason"
        ),
        UniqueConstraint("exam_id", "user_id", "number"),
        # Une seule tentative en cours par étudiant et par examen, garanti par la base.
        Index(
            "uq_attempts_one_in_progress",
            "exam_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'in_progress'"),
        ),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exams.id"), index=True)
    exam_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exam_versions.id"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    number: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str] = mapped_column(String(12), default="in_progress")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deadline_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    submit_reason: Mapped[str | None] = mapped_column(String(10))
    # Ordre des questions et des options propre à cette tentative (mélange éventuel), figé au départ.
    layout: Mapped[dict] = mapped_column(JSONB, default=dict)
    score_points: Mapped[float | None] = mapped_column(Numeric(8, 2))
    max_points: Mapped[float] = mapped_column(Numeric(8, 2))
    pending_reviews: Mapped[int] = mapped_column(Integer, default=0)
    teacher_comment: Mapped[str | None] = mapped_column(Text)
    graded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ip: Mapped[str | None] = mapped_column(String(45))
    # Consentement à la surveillance, donné avant le démarrage quand l'examen est surveillé.
    proctoring_consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Answer(IdMixin, Base):
    """Réponse d'un étudiant. La note effective est dénormalisée ici ; l'historique est dans answer_grades."""

    __tablename__ = "answers"
    __table_args__ = (UniqueConstraint("attempt_id", "question_id"),)

    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"), index=True)
    question_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("questions.id"))
    response: Mapped[dict] = mapped_column(JSONB, default=dict)
    client_revision: Mapped[int] = mapped_column(Integer, default=0)
    flagged: Mapped[bool] = mapped_column(default=False)
    saved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    points: Mapped[float | None] = mapped_column(Numeric(8, 2))
    needs_review: Mapped[bool] = mapped_column(default=False)
    grade_source: Mapped[str | None] = mapped_column(String(10))
    feedback: Mapped[str | None] = mapped_column(Text)


class AnswerGrade(IdMixin, Base):
    """Historique en ajout seul de toutes les notes (automatiques, suggestions IA, manuelles)."""

    __tablename__ = "answer_grades"
    __table_args__ = (CheckConstraint("source IN ('auto','ai_suggestion','manual')", name="source"),)

    answer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("answers.id", ondelete="CASCADE"), index=True)
    source: Mapped[str] = mapped_column(String(14))
    points: Mapped[float | None] = mapped_column(Numeric(8, 2))
    max_points: Mapped[float] = mapped_column(Numeric(8, 2))
    feedback: Mapped[str | None] = mapped_column(Text)
    details: Mapped[dict] = mapped_column(JSONB, default=dict)
    grader_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Notification(IdMixin, Base):
    __tablename__ = "notifications"

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str | None] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(String(300))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
