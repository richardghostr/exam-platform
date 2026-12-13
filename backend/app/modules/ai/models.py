"""Journal des appels à l'IA : qui, pour quoi, avec quel modèle, combien de jetons, quel résultat.

Il ne contient ni le prompt ni la réponse de l'élève (minimisation) ; le résultat utile est rangé là où
il sert (suggestion de note dans `answer_grades`, questions en brouillon dans la banque).
"""

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, IdMixin

KINDS = ("grading_suggestion", "question_generation")


class AIJob(IdMixin, Base):
    __tablename__ = "ai_jobs"
    __table_args__ = (
        CheckConstraint(f"kind IN {KINDS}", name="kind"),
        CheckConstraint("status IN ('succeeded', 'failed')", name="status"),
        Index("ix_ai_jobs_org_created", "organization_id", "created_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(24))
    status: Mapped[str] = mapped_column(String(10))
    provider: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(80))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    entity_id: Mapped[uuid.UUID | None] = mapped_column()  # copie ou première question créée
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
