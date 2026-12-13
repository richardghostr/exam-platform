import uuid
from typing import Literal

from fastapi import APIRouter

from app.modules.iam.deps import DB, Staff, Student
from app.modules.proctoring import service
from app.modules.proctoring.schemas import DecisionIn, EventsAccepted, EventsIn, IncidentDetail, IncidentOut

router = APIRouter(tags=["proctoring"])


@router.post("/student/attempts/{attempt_id}/events", response_model=EventsAccepted)
async def send_events(attempt_id: uuid.UUID, body: EventsIn, ctx: Student, db: DB):
    return await service.ingest(db, ctx, attempt_id, body)


@router.get("/exams/{exam_id}/incidents", response_model=list[IncidentOut])
async def exam_incidents(
    exam_id: uuid.UUID,
    ctx: Staff,
    db: DB,
    status: Literal["open", "under_review", "dismissed", "confirmed_minor", "confirmed_major"] | None = None,
):
    return await service.exam_incidents(db, ctx, exam_id, status)


@router.get("/incidents/{incident_id}", response_model=IncidentDetail)
async def incident(incident_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.detail(db, ctx, incident_id)


@router.post("/incidents/{incident_id}/decisions", response_model=IncidentDetail)
async def decide(incident_id: uuid.UUID, body: DecisionIn, ctx: Staff, db: DB):
    await service.decide(db, ctx, incident_id, body.decision, body.comment)
    return await service.detail(db, ctx, incident_id)
