import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.modules.proctoring.models import EVENT_TYPES

EventType = Literal[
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
]
assert set(EventType.__args__) == set(EVENT_TYPES)

TYPE_LABELS = {
    "face_absent": "Visage absent",
    "multiple_faces": "Plusieurs visages",
    "looking_away": "Regard détourné",
    "phone_detected": "Téléphone détecté",
    "speech_detected": "Parole détectée",
    "tab_hidden": "Onglet quitté",
    "window_blur": "Fenêtre quittée",
    "fullscreen_exit": "Sortie du plein écran",
    "copy": "Copie de texte",
    "paste": "Collage de texte",
    "connection_lost": "Connexion perdue",
    "sensor_unavailable": "Caméra ou micro indisponible",
}

Decision = Literal["under_review", "dismissed", "confirmed_minor", "confirmed_major"]


class EventIn(BaseModel):
    client_id: uuid.UUID
    type: EventType
    started_at: datetime
    ended_at: datetime
    confidence: float = Field(ge=0, le=1)
    metrics: dict[str, float | int | bool] = Field(default_factory=dict, max_length=10)

    @field_validator("metrics")
    @classmethod
    def _keys(cls, v: dict) -> dict:
        if any(len(k) > 40 for k in v):
            raise ValueError("Clé de mesure trop longue.")
        return v


class EventsIn(BaseModel):
    events: list[EventIn] = Field(min_length=1, max_length=100)


class EventsAccepted(BaseModel):
    accepted: int
    duplicates: int
    ignored: int
    exits: int | None = None  # sorties comptées par le serveur, si l'examen fixe une limite
    max_exits: int | None = None
    attempt_closed: bool = False  # limite dépassée et remise d'office prévue par l'enseignant


class DecisionIn(BaseModel):
    decision: Decision
    comment: str | None = Field(default=None, max_length=5000)


class DecisionOut(BaseModel):
    decision: str
    comment: str | None
    decided_by_name: str
    created_at: datetime


class IncidentOut(BaseModel):
    id: uuid.UUID
    summary: str | None = None
    attempt_id: uuid.UUID
    student_name: str
    type: str
    type_label: str
    severity: str
    confidence: float
    first_at: datetime
    last_at: datetime
    total_seconds: int
    event_count: int
    status: str
    decisions: list[DecisionOut]


class EventOut(BaseModel):
    type: str
    started_at: datetime
    ended_at: datetime
    confidence: float
    metrics: dict


class IncidentDetail(IncidentOut):
    events: list[EventOut]
