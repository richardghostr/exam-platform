from datetime import datetime

from pydantic import BaseModel, Field


class ExitCodeOut(BaseModel):
    """Renvoyé une seule fois à l'enseignant, qui le communique à l'étudiant (oralement, en salle)."""

    code: str
    expires_at: datetime


class ExitIn(BaseModel):
    code: str = Field(min_length=1, max_length=32)


class ExitOut(BaseModel):
    status: str
    submit_reason: str


class GrantIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class GrantOut(BaseModel):
    extra_attempts: int
