import uuid

from fastapi import APIRouter, status

from app.modules.ai import service
from app.modules.ai.schemas import (
    AIUsageOut,
    GenerateQuestionsIn,
    GenerateQuestionsOut,
    OrgSettingsIn,
    OrgSettingsOut,
)
from app.modules.attempts import service as attempts
from app.modules.attempts.schemas import ReviewOut
from app.modules.iam.deps import DB, OrgAdmin, Staff

router = APIRouter(tags=["ai"])


@router.get("/org/settings", response_model=OrgSettingsOut)
async def get_settings(ctx: Staff, db: DB):
    return await service.org_settings(db, ctx)


@router.put("/org/settings", response_model=OrgSettingsOut)
async def put_settings(body: OrgSettingsIn, ctx: OrgAdmin, db: DB):
    return await service.update_org_settings(db, ctx, body)


@router.get("/org/ai-usage", response_model=AIUsageOut)
async def ai_usage(ctx: OrgAdmin, db: DB):
    return await service.usage(db, ctx)


@router.post("/attempts/{attempt_id}/answers/{question_id}/ai-suggestion", response_model=ReviewOut)
async def suggest(attempt_id: uuid.UUID, question_id: uuid.UUID, ctx: Staff, db: DB):
    await service.suggest_grade(db, ctx, attempt_id, question_id)
    return await attempts.review(db, ctx, attempt_id)


@router.post(
    "/questions/ai-generate", response_model=GenerateQuestionsOut, status_code=status.HTTP_201_CREATED
)
async def generate(body: GenerateQuestionsIn, ctx: Staff, db: DB):
    return await service.generate_questions(db, ctx, body)
