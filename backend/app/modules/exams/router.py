import uuid
from typing import Literal

from fastapi import APIRouter, Query, status

from app.modules.exams import service
from app.modules.exams.schemas import AssignmentsIn, ContentIn, ExamDetail, ExamIn, ExamSummary
from app.modules.iam.deps import DB, Staff

router = APIRouter(prefix="/exams", tags=["exams"])


@router.get("", response_model=list[ExamSummary])
async def list_exams(
    ctx: Staff,
    db: DB,
    status_: Literal["draft", "published", "closed", "archived"] | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=200),
):
    return await service.list_exams(db, ctx, status=status_, q=q)


@router.post("", response_model=ExamDetail, status_code=status.HTTP_201_CREATED)
async def create_exam(body: ExamIn, ctx: Staff, db: DB):
    return await service.detail(db, await service.create(db, ctx, body))


@router.get("/{exam_id}", response_model=ExamDetail)
async def get_exam(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, await service.get_exam(db, ctx, exam_id))


@router.put("/{exam_id}", response_model=ExamDetail)
async def update_exam(exam_id: uuid.UUID, body: ExamIn, ctx: Staff, db: DB):
    return await service.detail(db, await service.update_settings(db, ctx, exam_id, body))


@router.put("/{exam_id}/content", response_model=ExamDetail)
async def set_content(exam_id: uuid.UUID, body: ContentIn, ctx: Staff, db: DB):
    return await service.detail(db, await service.set_content(db, ctx, exam_id, body))


@router.put("/{exam_id}/assignments", response_model=ExamDetail)
async def set_assignments(exam_id: uuid.UUID, body: AssignmentsIn, ctx: Staff, db: DB):
    return await service.detail(db, await service.set_assignments(db, ctx, exam_id, body))


@router.post("/{exam_id}/publish", response_model=ExamDetail)
async def publish(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, await service.publish(db, ctx, exam_id))


@router.post("/{exam_id}/unpublish", response_model=ExamDetail)
async def unpublish(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, await service.unpublish(db, ctx, exam_id))


@router.post("/{exam_id}/close", response_model=ExamDetail)
async def close(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, await service.close(db, ctx, exam_id))


@router.post("/{exam_id}/duplicate", response_model=ExamDetail, status_code=status.HTTP_201_CREATED)
async def duplicate(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, await service.duplicate(db, ctx, exam_id))


@router.delete("/{exam_id}")
async def archive(exam_id: uuid.UUID, ctx: Staff, db: DB):
    """Supprime un brouillon jamais publié ; archive tout le reste (aucun historique n'est détruit)."""
    return {"result": await service.archive(db, ctx, exam_id)}
