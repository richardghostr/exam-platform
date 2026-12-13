import uuid
from typing import Literal

from fastapi import APIRouter, Query, status
from sqlalchemy import select

from app.core.errors import NotFound
from app.modules.iam.deps import DB, OrgAdmin, PlatformAdmin, Staff
from app.modules.organizations import service
from app.modules.organizations.models import Organization
from app.modules.organizations.schemas import (
    MemberIn,
    MemberOut,
    MemberPatch,
    OrganizationIn,
    OrganizationOut,
    OrgStats,
    Page,
)

platform_router = APIRouter(prefix="/platform/organizations", tags=["platform"])
org_router = APIRouter(prefix="/org", tags=["organization"])


async def _out(db, org: Organization) -> OrganizationOut:
    return OrganizationOut(id=org.id, name=org.name, slug=org.slug, status=org.status,
                           created_at=org.created_at, member_counts=await service.member_counts(db, org.id))


@platform_router.get("", response_model=list[OrganizationOut])
async def list_organizations(ctx: PlatformAdmin, db: DB):
    orgs = (await db.scalars(select(Organization).order_by(Organization.name))).all()
    return [await _out(db, o) for o in orgs]


@platform_router.post("", response_model=OrganizationOut, status_code=status.HTTP_201_CREATED)
async def create_organization(body: OrganizationIn, ctx: PlatformAdmin, db: DB):
    org = await service.create_organization(
        db, name=body.name, slug=body.slug, admin_email=body.admin_email,
        admin_first_name=body.admin_first_name, admin_last_name=body.admin_last_name, actor_id=ctx.user.id)
    return await _out(db, org)


@org_router.get("/stats", response_model=OrgStats)
async def stats(ctx: Staff, db: DB):
    return await service.org_stats(db, ctx.require_org())


@org_router.get("/members", response_model=Page[MemberOut])
async def list_members(
    ctx: OrgAdmin, db: DB,
    role: Literal["org_admin", "teacher", "student"] | None = None,
    status_: Literal["active", "disabled"] | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=100),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
):
    items, total = await service.list_members(db, ctx.require_org(), role=role, q=q, status=status_,
                                              page=page, page_size=page_size)
    return Page[MemberOut](items=items, total=total, page=page, page_size=page_size)


@org_router.post("/members", response_model=MemberOut, status_code=status.HTTP_201_CREATED)
async def add_member(body: MemberIn, ctx: OrgAdmin, db: DB):
    org = await db.get(Organization, ctx.require_org())
    if not org:
        raise NotFound("Établissement introuvable.")
    membership = await service.add_member(db, org, body, actor_id=ctx.user.id)
    m, u = await service.get_member(db, org.id, membership.id)
    return service._member_out(m, u)


@org_router.patch("/members/{membership_id}", response_model=MemberOut)
async def update_member(membership_id: uuid.UUID, body: MemberPatch, ctx: OrgAdmin, db: DB):
    return await service.update_member(db, ctx.require_org(), membership_id, body, actor_id=ctx.user.id)
