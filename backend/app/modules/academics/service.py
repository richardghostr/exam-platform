"""Matières, classes et inscriptions. Tout est borné à l'établissement de la requête."""

import csv
import io
import uuid

from pydantic import ValidationError
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import utcnow
from app.core.errors import AppError, Conflict, NotFound
from app.modules.academics.models import ClassMember, SchoolClass, Subject
from app.modules.academics.schemas import ClassOut, ImportLineError, ImportReport
from app.modules.audit.models import audit
from app.modules.iam.deps import Context
from app.modules.iam.models import User
from app.modules.organizations import service as orgs
from app.modules.organizations.models import Membership, Organization
from app.modules.organizations.schemas import MemberIn


def current_academic_year() -> str:
    now = utcnow()
    start = now.year if now.month >= 8 else now.year - 1
    return f"{start}-{start + 1}"


async def get_class(db: AsyncSession, org_id: uuid.UUID, class_id: uuid.UUID) -> SchoolClass:
    c = await db.scalar(
        select(SchoolClass).where(SchoolClass.id == class_id, SchoolClass.organization_id == org_id)
    )
    if not c:
        raise NotFound("Classe introuvable.")
    return c


async def can_manage_class(db: AsyncSession, ctx: Context, class_id: uuid.UUID) -> bool:
    if ctx.role == "org_admin":
        return True
    return bool(
        await db.scalar(
            select(ClassMember.class_id).where(
                ClassMember.class_id == class_id,
                ClassMember.user_id == ctx.user.id,
                ClassMember.role == "teacher",
            )
        )
    )


async def list_classes(db: AsyncSession, ctx: Context, *, include_archived: bool = False) -> list[ClassOut]:
    org_id = ctx.require_org()
    stmt = select(SchoolClass).where(SchoolClass.organization_id == org_id)
    if not include_archived:
        stmt = stmt.where(SchoolClass.archived_at.is_(None))
    if ctx.role == "teacher":
        stmt = stmt.where(
            SchoolClass.id.in_(
                select(ClassMember.class_id).where(
                    ClassMember.user_id == ctx.user.id, ClassMember.role == "teacher"
                )
            )
        )
    classes = (await db.scalars(stmt.order_by(SchoolClass.academic_year.desc(), SchoolClass.name))).all()
    if not classes:
        return []
    ids = [c.id for c in classes]
    counts = dict(
        (
            await db.execute(
                select(ClassMember.class_id, func.count())
                .where(ClassMember.class_id.in_(ids), ClassMember.role == "student")
                .group_by(ClassMember.class_id)
            )
        ).all()
    )
    teachers: dict[uuid.UUID, list[str]] = {}
    for class_id, first, last in (
        await db.execute(
            select(ClassMember.class_id, User.first_name, User.last_name)
            .join(User, User.id == ClassMember.user_id)
            .where(ClassMember.class_id.in_(ids), ClassMember.role == "teacher")
            .order_by(User.last_name)
        )
    ).all():
        teachers.setdefault(class_id, []).append(f"{first} {last}")
    return [
        ClassOut(
            id=c.id,
            name=c.name,
            academic_year=c.academic_year,
            archived=c.archived_at is not None,
            student_count=counts.get(c.id, 0),
            teacher_names=teachers.get(c.id, []),
        )
        for c in classes
    ]


async def create_class(
    db: AsyncSession, org_id: uuid.UUID, name: str, year: str, actor: uuid.UUID
) -> SchoolClass:
    if await db.scalar(
        select(SchoolClass.id).where(
            SchoolClass.organization_id == org_id,
            SchoolClass.name == name.strip(),
            SchoolClass.academic_year == year,
        )
    ):
        raise Conflict("Une classe porte déjà ce nom pour cette année.", code="class_exists")
    c = SchoolClass(organization_id=org_id, name=name.strip(), academic_year=year)
    db.add(c)
    await db.flush()
    await audit(
        db, "class.created", actor_id=actor, organization_id=org_id, entity_type="class", entity_id=c.id
    )
    return c


async def add_class_members(
    db: AsyncSession, org_id: uuid.UUID, class_id: uuid.UUID, user_ids: list[uuid.UUID], role: str
) -> int:
    await get_class(db, org_id, class_id)
    # Seuls des membres actifs de l'établissement, avec un rôle compatible, peuvent être inscrits.
    expected_roles = ("student",) if role == "student" else ("teacher", "org_admin")
    valid = set(
        (
            await db.scalars(
                select(Membership.user_id).where(
                    Membership.organization_id == org_id,
                    Membership.user_id.in_(user_ids),
                    Membership.status == "active",
                    Membership.role.in_(expected_roles),
                )
            )
        ).all()
    )
    invalid = set(user_ids) - valid
    if invalid:
        raise AppError(
            f"{len(invalid)} personne(s) ne peuvent pas être inscrites avec ce rôle.",
            code="invalid_members",
            extra={"user_ids": [str(i) for i in invalid]},
        )
    result = await db.execute(
        insert(ClassMember)
        .values([{"class_id": class_id, "user_id": u, "role": role} for u in valid])
        .on_conflict_do_nothing()
    )
    return result.rowcount or 0


async def remove_class_member(
    db: AsyncSession, org_id: uuid.UUID, class_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    await get_class(db, org_id, class_id)
    await db.execute(
        delete(ClassMember).where(ClassMember.class_id == class_id, ClassMember.user_id == user_id)
    )


async def class_members(db: AsyncSession, org_id: uuid.UUID, class_id: uuid.UUID) -> list[dict]:
    await get_class(db, org_id, class_id)
    rows = (
        await db.execute(
            select(User, ClassMember.role, Membership.student_number)
            .join(ClassMember, ClassMember.user_id == User.id)
            .outerjoin(Membership, (Membership.user_id == User.id) & (Membership.organization_id == org_id))
            .where(ClassMember.class_id == class_id)
            .order_by(ClassMember.role.desc(), User.last_name, User.first_name)
        )
    ).all()
    return [
        {
            "user_id": u.id,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "email": u.email,
            "role": role,
            "student_number": num,
        }
        for u, role, num in rows
    ]


IMPORT_COLUMNS = {"email", "prenom", "nom", "role", "numero", "classe"}
ROLE_ALIASES = {
    "etudiant": "student",
    "étudiant": "student",
    "student": "student",
    "eleve": "student",
    "élève": "student",
    "enseignant": "teacher",
    "professeur": "teacher",
    "teacher": "teacher",
    "admin": "org_admin",
    "administrateur": "org_admin",
    "org_admin": "org_admin",
}


async def import_members(db: AsyncSession, org: Organization, raw_csv: str, actor: uuid.UUID) -> ImportReport:
    """Import CSV (séparateur `,` ou `;`) : email, prenom, nom, role, numero, classe.

    Chaque ligne est traitée dans un point de sauvegarde : une ligne invalide est signalée sans annuler
    les autres. La colonne `classe` accepte plusieurs classes séparées par `|`.
    """
    sample = raw_csv[:2000]
    dialect = csv.Sniffer().sniff(sample, delimiters=",;") if sample.strip() else csv.excel
    reader = csv.DictReader(io.StringIO(raw_csv.lstrip("﻿")), dialect=dialect)
    headers = {(h or "").strip().lower() for h in reader.fieldnames or []}
    missing = {"email", "prenom", "nom"} - headers
    if missing:
        raise AppError(f"Colonnes manquantes : {', '.join(sorted(missing))}.", code="import_columns")

    report = ImportReport(created=0, already_members=0, class_links=0, errors=[])
    year = current_academic_year()
    class_cache: dict[str, SchoolClass] = {}
    for line_no, row in enumerate(reader, start=2):
        if line_no > 2001:
            report.errors.append(ImportLineError(line=line_no, message="Limite de 2000 lignes atteinte."))
            break
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        role = ROLE_ALIASES.get(row.get("role", "").lower() or "etudiant")
        if not role:
            report.errors.append(
                ImportLineError(line=line_no, message=f"Rôle inconnu : « {row.get('role')} ».")
            )
            continue
        try:
            data = MemberIn(
                email=row.get("email", ""),
                first_name=row.get("prenom", ""),
                last_name=row.get("nom", ""),
                role=role,
                student_number=row.get("numero") or None,
            )
        except ValidationError as e:
            field = str(e.errors()[0]["loc"][0])
            label = {"email": "adresse e-mail", "first_name": "prénom", "last_name": "nom"}.get(field, field)
            report.errors.append(ImportLineError(line=line_no, message=f"Valeur invalide : {label}."))
            continue
        try:
            async with db.begin_nested():
                try:
                    await orgs.add_member(db, org, data, actor_id=actor)
                    report.created += 1
                except Conflict:
                    report.already_members += 1
                user = await db.scalar(select(User).where(func.lower(User.email) == data.email.lower()))
                for class_name in filter(None, (c.strip() for c in row.get("classe", "").split("|"))):
                    key = class_name.lower()
                    if key not in class_cache:
                        existing = await db.scalar(
                            select(SchoolClass).where(
                                SchoolClass.organization_id == org.id,
                                func.lower(SchoolClass.name) == key,
                                SchoolClass.academic_year == year,
                            )
                        )
                        class_cache[key] = existing or await create_class(db, org.id, class_name, year, actor)
                    member_role = "student" if role == "student" else "teacher"
                    res = await db.execute(
                        insert(ClassMember)
                        .values(class_id=class_cache[key].id, user_id=user.id, role=member_role)
                        .on_conflict_do_nothing()
                    )
                    report.class_links += res.rowcount or 0
        except Exception as exc:  # noqa: BLE001 — une ligne en erreur ne doit pas bloquer l'import
            report.errors.append(
                ImportLineError(line=line_no, message=f"Ligne ignorée ({type(exc).__name__}).")
            )
    await audit(
        db,
        "members.imported",
        actor_id=actor,
        organization_id=org.id,
        created=report.created,
        errors=len(report.errors),
    )
    return report


async def list_subjects(db: AsyncSession, org_id: uuid.UUID) -> list[Subject]:
    return list(
        (
            await db.scalars(select(Subject).where(Subject.organization_id == org_id).order_by(Subject.name))
        ).all()
    )


async def create_subject(db: AsyncSession, org_id: uuid.UUID, name: str, code: str | None) -> Subject:
    if await db.scalar(
        select(Subject.id).where(
            Subject.organization_id == org_id, func.lower(Subject.name) == name.strip().lower()
        )
    ):
        raise Conflict("Cette matière existe déjà.", code="subject_exists")
    s = Subject(organization_id=org_id, name=name.strip(), code=(code or "").strip() or None)
    db.add(s)
    await db.flush()
    return s
