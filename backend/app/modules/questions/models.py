import uuid

from sqlalchemy import CheckConstraint, ForeignKey, Numeric, SmallInteger, String, Text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base, IdMixin, TimestampMixin

QUESTION_TYPES = ("single_choice", "multiple_choice", "true_false", "short_answer", "numeric", "essay")
CHOICE_TYPES = ("single_choice", "multiple_choice", "true_false")


class Question(IdMixin, TimestampMixin, Base):
    """Question de la banque. Une fois publiée dans un examen, elle est figée dans l'instantané de
    l'examen : la modifier ensuite ne change pas ce que les étudiants ont vu."""

    __tablename__ = "questions"
    __table_args__ = (
        CheckConstraint(f"type IN {QUESTION_TYPES}", name="type"),
        CheckConstraint("difficulty BETWEEN 1 AND 5", name="difficulty"),
        CheckConstraint("status IN ('draft','ready','archived')", name="status"),
        CheckConstraint("origin IN ('manual','ai','import','legacy')", name="origin"),
        CheckConstraint("default_points > 0", name="points"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    subject_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("subjects.id"))
    type: Mapped[str] = mapped_column(String(20))
    stem: Mapped[str] = mapped_column(Text)
    explanation: Mapped[str | None] = mapped_column(Text)
    default_points: Mapped[float] = mapped_column(Numeric(8, 2), default=1)
    difficulty: Mapped[int] = mapped_column(SmallInteger, default=2)
    tags: Mapped[list[str]] = mapped_column(ARRAY(String(40)), default=list)
    # Paramètres propres au type : réponses acceptées, valeur numérique et tolérance, barème critérié…
    settings: Mapped[dict] = mapped_column(JSONB, default=dict)
    shared: Mapped[bool] = mapped_column(default=False)
    status: Mapped[str] = mapped_column(String(10), default="ready")
    origin: Mapped[str] = mapped_column(String(10), default="manual")

    options: Mapped[list[QuestionOption]] = relationship(
        order_by="QuestionOption.position", cascade="all, delete-orphan", lazy="selectin"
    )


class QuestionOption(IdMixin, Base):
    __tablename__ = "question_options"

    question_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(SmallInteger)
    text: Mapped[str] = mapped_column(Text)
    is_correct: Mapped[bool] = mapped_column(default=False)
