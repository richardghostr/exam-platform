import uuid
from datetime import datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.modules.questions.schemas import QuestionType


class OrgSettingsOut(BaseModel):
    ai_enabled: bool
    ai_provider: str | None  # fournisseur configuré sur le serveur (None : IA indisponible)
    proctoring_retention_days: int


class OrgSettingsIn(BaseModel):
    ai_enabled: bool
    proctoring_retention_days: int = Field(ge=7, le=365)


class AIUsageOut(BaseModel):
    since: datetime
    calls: int
    failed: int
    input_tokens: int
    output_tokens: int
    by_kind: dict[str, int]


class GenerateQuestionsIn(BaseModel):
    topic: str = Field(min_length=3, max_length=500)
    level: str | None = Field(default=None, max_length=100)
    types: list[QuestionType] = Field(min_length=1, max_length=6)
    count: int = Field(ge=1, le=10)
    points: Decimal = Field(default=Decimal(1), gt=0, le=100)
    source_text: str | None = Field(default=None, max_length=30000)
    subject_id: uuid.UUID | None = None


class GenerateQuestionsOut(BaseModel):
    created: list[uuid.UUID]
    rejected: list[str]  # raisons, question par question


class SuggestionOut(BaseModel):
    points: float
    max_points: float
    feedback: str
    justification: str
    criteria: list[dict]
    confidence: Literal["faible", "moyenne", "elevee"]
    suspicious_instructions: bool
    model: str
    created_at: datetime
