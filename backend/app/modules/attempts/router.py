import uuid

from fastapi import APIRouter, Request, status
from sqlalchemy import select, update

from app.core.db import utcnow
from app.modules.attempts import service
from app.modules.attempts.models import Notification
from app.modules.attempts.schemas import (
    AnswerIn,
    AnswerSaved,
    AttemptRow,
    AttemptView,
    CommentIn,
    GradeIn,
    NotificationOut,
    PublishResultsOut,
    ResultOut,
    ReviewOut,
    StartIn,
    StudentExamOut,
    SubmitOut,
)
from app.modules.iam.deps import DB, CurrentContext, Staff, Student, client_ip

router = APIRouter(tags=["attempts"])


# ---------------------------------------------------------------- étudiant


@router.get("/student/exams", response_model=list[StudentExamOut])
async def my_exams(ctx: Student, db: DB):
    return await service.list_student_exams(db, ctx)


@router.post(
    "/student/exams/{exam_id}/attempts", response_model=AttemptView, status_code=status.HTTP_201_CREATED
)
async def start_attempt(
    exam_id: uuid.UUID, ctx: Student, db: DB, request: Request, body: StartIn | None = None
):
    consent = body.proctoring_consent if body else False
    attempt = await service.start(db, ctx, exam_id, client_ip(request), proctoring_consent=consent)
    return await service.view(db, ctx, attempt.id)


@router.get("/student/attempts/{attempt_id}", response_model=AttemptView)
async def get_attempt(attempt_id: uuid.UUID, ctx: Student, db: DB):
    return await service.view(db, ctx, attempt_id)


@router.put("/student/attempts/{attempt_id}/answers/{question_id}", response_model=AnswerSaved)
async def save_answer(attempt_id: uuid.UUID, question_id: uuid.UUID, body: AnswerIn, ctx: Student, db: DB):
    return await service.save_answer(db, ctx, attempt_id, question_id, body)


@router.post("/student/attempts/{attempt_id}/submit", response_model=SubmitOut)
async def submit(attempt_id: uuid.UUID, ctx: Student, db: DB):
    a = await service.submit(db, ctx, attempt_id)
    return SubmitOut(id=a.id, status=a.status, submitted_at=a.submitted_at, submit_reason=a.submit_reason)


@router.get("/student/attempts/{attempt_id}/result", response_model=ResultOut)
async def result(attempt_id: uuid.UUID, ctx: Student, db: DB):
    return await service.result(db, ctx, attempt_id)


# ---------------------------------------------------------------- enseignant


@router.get("/exams/{exam_id}/attempts", response_model=list[AttemptRow])
async def exam_attempts(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.exam_attempts(db, ctx, exam_id)


@router.post("/exams/{exam_id}/publish-results", response_model=PublishResultsOut)
async def publish_results(exam_id: uuid.UUID, ctx: Staff, db: DB):
    n, at = await service.publish_results(db, ctx, exam_id)
    return PublishResultsOut(published=n, results_published_at=at)


@router.get("/attempts/{attempt_id}/review", response_model=ReviewOut)
async def review(attempt_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.review(db, ctx, attempt_id)


@router.put("/attempts/{attempt_id}/grades/{question_id}", response_model=ReviewOut)
async def grade(attempt_id: uuid.UUID, question_id: uuid.UUID, body: GradeIn, ctx: Staff, db: DB):
    await service.grade_answer(db, ctx, attempt_id, question_id, body.points, body.feedback)
    return await service.review(db, ctx, attempt_id)


@router.put("/attempts/{attempt_id}/comment", response_model=ReviewOut)
async def comment(attempt_id: uuid.UUID, body: CommentIn, ctx: Staff, db: DB):
    await service.set_comment(db, ctx, attempt_id, body.comment)
    return await service.review(db, ctx, attempt_id)


# ---------------------------------------------------------------- notifications (tous rôles)


@router.get("/notifications", response_model=list[NotificationOut])
async def notifications(ctx: CurrentContext, db: DB, unread: bool = False):
    stmt = select(Notification).where(
        Notification.user_id == ctx.user.id, Notification.organization_id == ctx.require_org()
    )
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    return (await db.scalars(stmt.order_by(Notification.created_at.desc()).limit(50))).all()


@router.post("/notifications/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_read(ctx: CurrentContext, db: DB):
    await db.execute(
        update(Notification)
        .where(Notification.user_id == ctx.user.id, Notification.read_at.is_(None))
        .values(read_at=utcnow())
    )
