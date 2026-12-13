import uuid
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import Response

from app.modules.analytics import export, service
from app.modules.analytics.schemas import ExamAnalytics
from app.modules.audit.models import audit
from app.modules.iam.deps import DB, Staff

router = APIRouter(tags=["analytics"])

MEDIA = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


@router.get("/exams/{exam_id}/analytics", response_model=ExamAnalytics)
async def analytics(exam_id: uuid.UUID, ctx: Staff, db: DB):
    return await service.exam_analytics(db, ctx, exam_id)


@router.get("/exams/{exam_id}/gradebook")
async def gradebook(exam_id: uuid.UUID, ctx: Staff, db: DB, format: Literal["csv", "xlsx"] = "csv"):
    exam, header, rows = await service.gradebook(db, ctx, exam_id)
    body = export.to_csv(header, rows) if format == "csv" else export.to_xlsx(exam.title, header, rows)
    # Un relevé contient des données personnelles : chaque export est tracé.
    await audit(
        db,
        "exam.gradebook_exported",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
        format=format,
        rows=len(rows),
    )
    name = export.filename(exam.title, format)
    return Response(
        body,
        media_type=MEDIA[format],
        headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"},
    )
