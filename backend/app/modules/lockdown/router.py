import uuid

from fastapi import APIRouter, Request, Response, status

from app.modules.iam.deps import DB, Staff, Student, client_ip
from app.modules.lockdown import service
from app.modules.lockdown.schemas import ExitCodeOut, ExitIn, ExitOut, GrantIn, GrantOut

router = APIRouter(tags=["lockdown"])


@router.post(
    "/attempts/{attempt_id}/exit-code", response_model=ExitCodeOut, status_code=status.HTTP_201_CREATED
)
async def issue_exit_code(attempt_id: uuid.UUID, ctx: Staff, db: DB, response: Response):
    response.headers["Cache-Control"] = "no-store"  # le code ne doit rester dans aucun cache
    return await service.issue_code(db, ctx, attempt_id)


@router.post("/student/attempts/{attempt_id}/exit", response_model=ExitOut)
async def exit_attempt(attempt_id: uuid.UUID, body: ExitIn, ctx: Student, db: DB, request: Request):
    return await service.exit_with_code(db, ctx, attempt_id, body.code, client_ip(request))


@router.post(
    "/exams/{exam_id}/students/{user_id}/attempt-grants",
    response_model=GrantOut,
    status_code=status.HTTP_201_CREATED,
)
async def grant_attempt(exam_id: uuid.UUID, user_id: uuid.UUID, body: GrantIn, ctx: Staff, db: DB):
    return await service.grant_attempt(db, ctx, exam_id, user_id, body.reason)
