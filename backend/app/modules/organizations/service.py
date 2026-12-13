"""Établissements et adhésions. Toute requête est bornée à `organization_id` côté serveur."""

import uuid
from datetime import timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, Conflict, NotFound
from app.core.mail import send_mail
from app.modules.audit.models import audit
from app.modules.iam import service as iam
from app.modules.iam.models import User
from app.modules.organizations.models import Membership, Organization
from app.modules.organizations.schemas import DayActivity, MemberIn, MemberOut, MemberPatch, OrgStats

INVITATION_TTL = timedelta(days=7)
ROLE_LABELS = {"org_admin": "administrateur", "teacher": "enseignant", "student": "étudiant"}


async def member_counts(db: AsyncSession, organization_id: uuid.UUID) -> dict[str, int]:
    rows = await db.execute(
        select(Membership.role, func.count()).where(
            Membership.organization_id == organization_id, Membership.status == "active"
        ).group_by(Membership.role)
    )
    counts = {"org_admin": 0, "teacher": 0, "student": 0}
    counts.update({role: n for role, n in rows.all()})
    return counts


async def create_organization(db: AsyncSession, *, name: str, slug: str, admin_email: str,
                              admin_first_name: str, admin_last_name: str, actor_id: uuid.UUID
                              ) -> Organization:
    if await db.scalar(select(Organization.id).where(Organization.slug == slug)):
        raise Conflict("Cet identifiant d'établissement est déjà utilisé.", code="slug_taken")
    org = Organization(name=name.strip(), slug=slug, settings={})
    db.add(org)
    await db.flush()
    await audit(db, "organization.created", actor_id=actor_id, organization_id=org.id,
                entity_type="organization", entity_id=org.id, name=org.name)
    await add_member(db, org, MemberIn(email=admin_email, first_name=admin_first_name,
                                       last_name=admin_last_name, role="org_admin"), actor_id=actor_id)
    return org


async def add_member(db: AsyncSession, org: Organization, data: MemberIn, *, actor_id: uuid.UUID
                     ) -> Membership:
    """Crée le compte si nécessaire et l'invite par e-mail (l'utilisateur choisit son mot de passe)."""
    user = await iam.find_user_by_email(db, data.email)
    created = False
    if not user:
        user = User(email=data.email.strip().lower(), first_name=data.first_name.strip(),
                    last_name=data.last_name.strip(), password_hash=None)
        db.add(user)
        await db.flush()
        created = True
    elif await db.scalar(select(Membership.id).where(
            Membership.organization_id == org.id, Membership.user_id == user.id)):
        raise Conflict("Cet utilisateur est déjà membre de l'établissement.", code="already_member")

    membership = Membership(organization_id=org.id, user_id=user.id, role=data.role,
                            student_number=data.student_number)
    db.add(membership)
    await db.flush()

    role_label = ROLE_LABELS[data.role]
    if created or user.password_hash is None:
        token = await iam.issue_token(db, user.id, "invitation", INVITATION_TTL)
        link = f"{get_settings().public_url}/invitation?token={token}"
        body = (f"Bonjour {user.first_name},\n\nVous avez été ajouté(e) à « {org.name} » sur ExamSafe "
                f"en tant que {role_label}.\nChoisissez votre mot de passe (lien valable 7 jours) :\n{link}")
    else:
        body = (f"Bonjour {user.first_name},\n\nVous avez été ajouté(e) à « {org.name} » sur ExamSafe "
                f"en tant que {role_label}. Connectez-vous avec votre compte habituel.")
    await send_mail(user.email, f"Invitation à rejoindre {org.name} sur ExamSafe", body)
    await audit(db, "membership.created", actor_id=actor_id, organization_id=org.id,
                entity_type="membership", entity_id=membership.id, user_id=str(user.id), role=data.role)
    return membership


def _member_out(m: Membership, u: User) -> MemberOut:
    return MemberOut(membership_id=m.id, user_id=u.id, email=u.email, first_name=u.first_name,
                     last_name=u.last_name, role=m.role, status=m.status, student_number=m.student_number,
                     last_login_at=u.last_login_at, invitation_pending=u.password_hash is None,
                     created_at=m.created_at)


async def list_members(db: AsyncSession, organization_id: uuid.UUID, *, role: str | None, q: str | None,
                       status: str | None, page: int, page_size: int) -> tuple[list[MemberOut], int]:
    stmt = (select(Membership, User).join(User, User.id == Membership.user_id)
            .where(Membership.organization_id == organization_id, User.deleted_at.is_(None)))
    if role:
        stmt = stmt.where(Membership.role == role)
    if status:
        stmt = stmt.where(Membership.status == status)
    if q:
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(or_(func.lower(User.email).like(like), func.lower(User.first_name).like(like),
                              func.lower(User.last_name).like(like),
                              func.lower(Membership.student_number).like(like)))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = (await db.execute(stmt.order_by(User.last_name, User.first_name)
                             .offset((page - 1) * page_size).limit(page_size))).all()
    return [_member_out(m, u) for m, u in rows], total or 0


async def get_member(db: AsyncSession, organization_id: uuid.UUID, membership_id: uuid.UUID
                     ) -> tuple[Membership, User]:
    row = (await db.execute(
        select(Membership, User).join(User, User.id == Membership.user_id)
        .where(Membership.id == membership_id, Membership.organization_id == organization_id)
    )).first()
    if not row:
        raise NotFound("Membre introuvable.")
    return row[0], row[1]


async def update_member(db: AsyncSession, organization_id: uuid.UUID, membership_id: uuid.UUID,
                        patch: MemberPatch, *, actor_id: uuid.UUID) -> MemberOut:
    m, u = await get_member(db, organization_id, membership_id)
    changes = patch.model_dump(exclude_unset=True)
    removes_admin = m.role == "org_admin" and (
        changes.get("role", "org_admin") != "org_admin" or changes.get("status", "active") != "active")
    if removes_admin:
        admins = await db.scalar(select(func.count()).where(
            Membership.organization_id == organization_id, Membership.role == "org_admin",
            Membership.status == "active"))
        if admins <= 1:
            raise AppError("L'établissement doit conserver au moins un administrateur actif.",
                           code="last_admin")
    before = {"role": m.role, "status": m.status}
    for key in ("role", "status", "student_number"):
        if key in changes:
            setattr(m, key, changes[key])
    for key in ("first_name", "last_name"):
        if key in changes:
            setattr(u, key, changes[key].strip())
    if changes.get("status") == "disabled":
        await iam.revoke_all_sessions(db, u.id)
    await audit(db, "membership.updated", actor_id=actor_id, organization_id=organization_id,
                entity_type="membership", entity_id=m.id, before=before,
                after={"role": m.role, "status": m.status})
    return _member_out(m, u)


async def org_stats(db: AsyncSession, organization_id: uuid.UUID) -> OrgStats:
    since = utcnow() - timedelta(days=30)
    base = (select(func.count()).select_from(Membership).join(User, User.id == Membership.user_id)
            .where(Membership.organization_id == organization_id, Membership.status == "active"))
    return OrgStats(
        members=await member_counts(db, organization_id),
        active_members_30d=await db.scalar(base.where(User.last_login_at >= since)) or 0,
        new_members_30d=await db.scalar(base.where(Membership.created_at >= since)) or 0,
        activity=await _activity(db, organization_id, days=30),
        open_incidents=await _open_incidents(db, organization_id),
    )


async def _activity(db: AsyncSession, organization_id: uuid.UUID, *, days: int) -> list[DayActivity]:
    """Copies commencées et remises par jour (UTC), sur `days` jours, jours vides compris."""
    from app.modules.attempts.models import Attempt  # import local : attempts dépend d'organizations

    today = utcnow().date()
    first = today - timedelta(days=days - 1)

    async def per_day(column) -> dict:
        day = func.date(func.timezone("UTC", column))
        rows = await db.execute(
            select(day, func.count())
            .where(Attempt.organization_id == organization_id, day >= first)
            .group_by(day)
        )
        return dict(rows.all())

    started, submitted = await per_day(Attempt.started_at), await per_day(Attempt.submitted_at)
    return [
        DayActivity(day=d, started=started.get(d, 0), submitted=submitted.get(d, 0))
        for d in (first + timedelta(days=i) for i in range(days))
    ]


async def _open_incidents(db: AsyncSession, organization_id: uuid.UUID) -> int:
    from app.modules.proctoring.models import Incident  # import local, même raison

    return await db.scalar(
        select(func.count()).select_from(Incident).where(
            Incident.organization_id == organization_id, Incident.status.in_(("open", "under_review"))
        )
    ) or 0
