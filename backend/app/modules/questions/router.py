import uuid
from typing import Literal

from fastapi import APIRouter, Query, status

from app.modules.iam.deps import DB, Staff
from app.modules.organizations.schemas import Page
from app.modules.questions import service
from app.modules.questions.schemas import QuestionIn, QuestionOut, QuestionType

router = APIRouter(prefix="/questions", tags=["questions"])


@router.get("", response_model=Page[QuestionOut])
async def search_questions(
    ctx: Staff,
    db: DB,
    q: str | None = Query(default=None, max_length=200),
    type: QuestionType | None = None,
    subject_id: uuid.UUID | None = None,
    tag: str | None = Query(default=None, max_length=40),
    scope: Literal["all", "mine", "shared"] = "all",
    include_archived: bool = False,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    rows, total = await service.search(
        db,
        ctx,
        q=q,
        type_=type,
        subject_id=subject_id,
        tag=tag,
        scope=scope,
        include_archived=include_archived,
        page=page,
        page_size=page_size,
    )
    return Page[QuestionOut](
        items=await service.to_out(db, ctx, rows), total=total, page=page, page_size=page_size
    )


@router.post("", response_model=QuestionOut, status_code=status.HTTP_201_CREATED)
async def create_question(body: QuestionIn, ctx: Staff, db: DB):
    q = await service.create(db, ctx, body)
    return (await service.to_out(db, ctx, [q]))[0]


@router.get("/{question_id}", response_model=QuestionOut)
async def get_question(question_id: uuid.UUID, ctx: Staff, db: DB):
    return (await service.to_out(db, ctx, [await service.get_visible(db, ctx, question_id)]))[0]


@router.put("/{question_id}", response_model=QuestionOut)
async def update_question(question_id: uuid.UUID, body: QuestionIn, ctx: Staff, db: DB):
    q = await service.update(db, ctx, question_id, body)
    return (await service.to_out(db, ctx, [q]))[0]


@router.delete("/{question_id}")
async def delete_question(question_id: uuid.UUID, ctx: Staff, db: DB):
    return {"result": await service.remove(db, ctx, question_id)}
