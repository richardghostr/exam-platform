import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, IdMixin, TimestampMixin

DEFAULT_RESULTS_POLICY = {
    "show_score": True,
    "show_answers": True,
    "show_correct_answers": True,
    "show_feedback": True,
}


class Exam(IdMixin, TimestampMixin, Base):
    __tablename__ = "exams"
    __table_args__ = (
        CheckConstraint("status IN ('draft','published','closed','archived')", name="status"),
        CheckConstraint("duration_minutes BETWEEN 1 AND 1440", name="duration"),
        CheckConstraint("max_attempts BETWEEN 1 AND 10", name="max_attempts"),
        CheckConstraint("passing_score_pct BETWEEN 0 AND 100", name="passing"),
        CheckConstraint("closes_at > opens_at", name="window"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    subject_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("subjects.id"))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    instructions: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="draft")
    opens_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    closes_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_minutes: Mapped[int] = mapped_column(Integer)
    max_attempts: Mapped[int] = mapped_column(SmallInteger, default=1)
    passing_score_pct: Mapped[float] = mapped_column(Numeric(5, 2), default=50)
    shuffle_questions: Mapped[bool] = mapped_column(default=False)
    shuffle_options: Mapped[bool] = mapped_column(default=False)
    results_policy: Mapped[dict] = mapped_column(JSONB, default=lambda: dict(DEFAULT_RESULTS_POLICY))
    proctoring_policy: Mapped[dict] = mapped_column(JSONB, default=dict)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    results_published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    sections: Mapped[list[ExamSection]] = relationship(
        order_by="ExamSection.position", cascade="all, delete-orphan", lazy="selectin"
    )


class ExamSection(IdMixin, Base):
    __tablename__ = "exam_sections"

    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exams.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(SmallInteger)
    title: Mapped[str] = mapped_column(String(200), default="")
    items: Mapped[list[ExamItem]] = relationship(
        order_by="ExamItem.position", cascade="all, delete-orphan", lazy="selectin"
    )


class ExamItem(IdMixin, Base):
    __tablename__ = "exam_items"
    __table_args__ = (CheckConstraint("points > 0", name="points"),)

    section_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("exam_sections.id", ondelete="CASCADE"), index=True
    )
    question_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("questions.id"), index=True)
    position: Mapped[int] = mapped_column(SmallInteger)
    points: Mapped[float] = mapped_column(Numeric(8, 2))
    # mode des QCM multiples : all_or_nothing | partial
    scoring: Mapped[dict] = mapped_column(JSONB, default=dict)


class ExamAssignment(IdMixin, Base):
    __tablename__ = "exam_assignments"
    __table_args__ = (
        CheckConstraint("(class_id IS NULL) <> (user_id IS NULL)", name="target"),
        UniqueConstraint("exam_id", "class_id", "user_id"),
    )

    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exams.id", ondelete="CASCADE"), index=True)
    class_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("classes.id"))
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class ExamVersion(IdMixin, Base):
    """Instantané figé à la publication : `content` est envoyé aux étudiants, `answer_key` jamais."""

    __tablename__ = "exam_versions"
    __table_args__ = (UniqueConstraint("exam_id", "version"),)

    exam_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("exams.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(SmallInteger)
    content: Mapped[dict] = mapped_column(JSONB)
    answer_key: Mapped[dict] = mapped_column(JSONB)
    max_points: Mapped[float] = mapped_column(Numeric(8, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
