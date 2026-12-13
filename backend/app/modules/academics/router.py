import uuid

from fastapi import APIRouter, status

from app.core.db import utcnow
from app.core.errors import Forbidden
from app.modules.academics import service
from app.modules.academics.schemas import (
    ClassIn,
    ClassMemberOut,
    ClassMembersIn,
    ClassOut,
    ImportIn,
    ImportReport,
    SubjectIn,
    SubjectOut,
)
from app.modules.iam.deps import DB, OrgAdmin, Staff
from app.modules.organizations.models import Organization

router = APIRouter(tags=["academics"])


@router.get("/subjects", response_model=list[SubjectOut])
async def list_subjects(ctx: Staff, db: DB):
    return await service.list_subjects(db, ctx.require_org())


@router.post("/subjects", response_model=SubjectOut, status_code=status.HTTP_201_CREATED)
async def create_subject(body: SubjectIn, ctx: OrgAdmin, db: DB):
    return await service.create_subject(db, ctx.require_org(), body.name, body.code)


@router.get("/classes", response_model=list[ClassOut])
async def list_classes(ctx: Staff, db: DB, include_archived: bool = False):
    return await service.list_classes(db, ctx, include_archived=include_archived)


@router.post("/classes", response_model=ClassOut, status_code=status.HTTP_201_CREATED)
async def create_class(body: ClassIn, ctx: OrgAdmin, db: DB):
    c = await service.create_class(db, ctx.require_org(), body.name, body.academic_year, ctx.user.id)
    return ClassOut(
        id=c.id, name=c.name, academic_year=c.academic_year, archived=False, student_count=0, teacher_names=[]
    )


@router.post("/classes/{class_id}/archive", status_code=status.HTTP_204_NO_CONTENT)
async def archive_class(class_id: uuid.UUID, ctx: OrgAdmin, db: DB):
    c = await service.get_class(db, ctx.require_org(), class_id)
    c.archived_at = c.archived_at or utcnow()


@router.get("/classes/{class_id}/members", response_model=list[ClassMemberOut])
async def class_members(class_id: uuid.UUID, ctx: Staff, db: DB):
    if not await service.can_manage_class(db, ctx, class_id):
        raise Forbidden("Vous n'enseignez pas dans cette classe.")
    return await service.class_members(db, ctx.require_org(), class_id)


@router.post("/classes/{class_id}/members", status_code=status.HTTP_200_OK)
async def add_class_members(class_id: uuid.UUID, body: ClassMembersIn, ctx: OrgAdmin, db: DB):
    added = await service.add_class_members(db, ctx.require_org(), class_id, body.user_ids, body.role)
    return {"added": added}


@router.delete("/classes/{class_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_class_member(class_id: uuid.UUID, user_id: uuid.UUID, ctx: OrgAdmin, db: DB):
    await service.remove_class_member(db, ctx.require_org(), class_id, user_id)


@router.post("/org/members/import", response_model=ImportReport)
async def import_members(body: ImportIn, ctx: OrgAdmin, db: DB):
    org = await db.get(Organization, ctx.require_org())
    return await service.import_members(db, org, body.csv, ctx.user.id)
