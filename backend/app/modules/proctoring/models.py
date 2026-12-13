"""Surveillance : des signaux automatiques, jamais des preuves.

- `proctoring_events` : signaux bruts envoyés par le navigateur, immuables.
- `incidents` : regroupement des signaux proches, soumis à une revue humaine.
- `incident_decisions` : décisions nominatives, en ajout seul.
Aucune sanction n'est jamais appliquée automatiquement.
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, IdMixin

EVENT_TYPES = (
    "face_absent",
    "multiple_faces",
    "looking_away",
    "phone_detected",
    "speech_detected",
    "tab_hidden",
    "window_blur",
    "fullscreen_exit",
    "copy",
    "paste",
    "connection_lost",
    "sensor_unavailable",
)
SOURCES = ("camera", "audio", "browser", "network", "device", "server")
STATUSES = ("open", "under_review", "dismissed", "confirmed_minor", "confirmed_major")


class ProctoringEvent(IdMixin, Base):
    __tablename__ = "proctoring_events"
    __table_args__ = (
        CheckConstraint(f"type IN {EVENT_TYPES}", name="type"),
        CheckConstraint(f"source IN {SOURCES}", name="source"),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="confidence"),
        # Un événement renvoyé deux fois (reprise réseau) n'est enregistré qu'une fois.
        UniqueConstraint("attempt_id", "client_id"),
        Index("ix_proctoring_events_attempt_started", "attempt_id", "started_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"))
    client_id: Mapped[uuid.UUID]
    type: Mapped[str] = mapped_column(String(20))
    source: Mapped[str] = mapped_column(String(10))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    confidence: Mapped[float] = mapped_column(Numeric(4, 3))
    metrics: Mapped[dict] = mapped_column(JSONB, default=dict)
    incident_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("incidents.id", ondelete="SET NULL"), index=True
    )
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Incident(IdMixin, Base):
    __tablename__ = "incidents"
    __table_args__ = (
        CheckConstraint(f"status IN {STATUSES}", name="status"),
        CheckConstraint("severity IN ('info','low','medium','high')", name="severity"),
        Index("ix_incidents_org_status", "organization_id", "status"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    attempt_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("attempts.id", ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(20))
    severity: Mapped[str] = mapped_column(String(10))
    confidence: Mapped[float] = mapped_column(Numeric(4, 3))
    first_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    total_seconds: Mapped[int] = mapped_column(Integer, default=0)
    event_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(16), default="open")
    # Contexte qui ne vient pas des capteurs (ex. description d'un incident repris de la v1).
    summary: Mapped[str | None] = mapped_column(Text)


class IncidentDecision(IdMixin, Base):
    __tablename__ = "incident_decisions"

    incident_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    decided_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    decision: Mapped[str] = mapped_column(String(16))
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
