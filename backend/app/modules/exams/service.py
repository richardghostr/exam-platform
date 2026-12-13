"""Examens : préparation (brouillon), publication (instantané figé), fermeture, archivage.

Un enseignant ne voit que ses examens ; un administrateur d'établissement les voit tous.
Le contenu n'est modifiable qu'en brouillon : une fois publié, les étudiants composent sur un
instantané (`ExamVersion`) qui ne bouge plus, même si les questions de la banque changent.
"""

import uuid
from decimal import Decimal

from sqlalchemy import delete, func, literal_column, select, union
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import utcnow
from app.core.errors import AppError, Conflict, Forbidden, NotFound
from app.modules.academics import service as academics
from app.modules.academics.models import ClassMember, SchoolClass, Subject
from app.modules.attempts.models import Attempt, Notification
from app.modules.audit.models import audit
from app.modules.exams.models import Exam, ExamAssignment, ExamItem, ExamSection, ExamVersion
from app.modules.exams.schemas import (
    AssignmentsIn,
    ContentIn,
    ExamDetail,
    ExamIn,
    ExamSummary,
    ItemOut,
    ProctoringPolicy,
    ResultsPolicy,
    SectionOut,
)
from app.modules.iam.deps import Context
from app.modules.iam.models import User
from app.modules.organizations.models import Membership
from app.modules.questions import service as questions
from app.modules.questions.models import Question
from app.modules.questions.schemas import TYPE_LABELS

SUBMITTED = ("submitted", "graded", "published")


class NotPublishable(AppError):
    status = 409
    code = "exam_not_publishable"


# ---------------------------------------------------------------- accès


async def get_exam(db: AsyncSession, ctx: Context, exam_id: uuid.UUID, *, for_update: bool = False) -> Exam:
    stmt = select(Exam).where(Exam.id == exam_id, Exam.organization_id == ctx.require_org())
    if for_update:
        stmt = stmt.with_for_update()
    exam = await db.scalar(stmt)
    if not exam:
        raise NotFound("Examen introuvable.")
    if ctx.role != "org_admin" and exam.owner_id != ctx.user.id:
        raise NotFound("Examen introuvable.")
    return exam


def phase(exam: Exam, now=None) -> str:
    now = now or utcnow()
    if exam.status in ("draft", "archived", "closed"):
        return exam.status
    if now < exam.opens_at:
        return "scheduled"
    if now >= exam.closes_at:
        return "closed"
    return "open"


# ---------------------------------------------------------------- étudiants attribués


def _assigned_pairs():
    """(exam_id, user_id) pour chaque étudiant actif attribué, directement ou via une classe."""
    via_class = (
        select(ExamAssignment.exam_id, ClassMember.user_id)
        .join(
            ClassMember, (ClassMember.class_id == ExamAssignment.class_id) & (ClassMember.role == "student")
        )
        .join(SchoolClass, SchoolClass.id == ClassMember.class_id)
        .join(Exam, Exam.id == ExamAssignment.exam_id)
        .join(
            Membership,
            (Membership.user_id == ClassMember.user_id)
            & (Membership.organization_id == Exam.organization_id),
        )
        .where(Membership.status == "active", Membership.role == "student")
    )
    direct = (
        select(ExamAssignment.exam_id, ExamAssignment.user_id)
        .join(Exam, Exam.id == ExamAssignment.exam_id)
        .join(
            Membership,
            (Membership.user_id == ExamAssignment.user_id)
            & (Membership.organization_id == Exam.organization_id),
        )
        .where(
            ExamAssignment.user_id.is_not(None), Membership.status == "active", Membership.role == "student"
        )
    )
    return union(via_class, direct).subquery("assigned")


async def assigned_students(db: AsyncSession, exam_id: uuid.UUID) -> set[uuid.UUID]:
    pairs = _assigned_pairs()
    return set((await db.scalars(select(pairs.c.user_id).where(pairs.c.exam_id == exam_id))).all())


async def is_assigned(db: AsyncSession, exam_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    pairs = _assigned_pairs()
    return bool(
        await db.scalar(
            select(literal_column("1"))
            .select_from(pairs)
            .where(pairs.c.exam_id == exam_id, pairs.c.user_id == user_id)
            .limit(1)
        )
    )


def assigned_exam_ids_for(user_id: uuid.UUID):
    pairs = _assigned_pairs()
    return select(pairs.c.exam_id).where(pairs.c.user_id == user_id)


# ---------------------------------------------------------------- lecture


async def summaries(db: AsyncSession, exams: list[Exam]) -> list[ExamSummary]:
    if not exams:
        return []
    ids = [e.id for e in exams]
    pairs = _assigned_pairs()
    assigned = dict(
        (
            await db.execute(
                select(pairs.c.exam_id, func.count())
                .where(pairs.c.exam_id.in_(ids))
                .group_by(pairs.c.exam_id)
            )
        ).all()
    )
    stats: dict[uuid.UUID, dict] = {}
    for exam_id, status, n, pending in (
        await db.execute(
            select(
                Attempt.exam_id,
                Attempt.status,
                func.count(),
                func.coalesce(func.sum(Attempt.pending_reviews), 0),
            )
            .where(Attempt.exam_id.in_(ids))
            .group_by(Attempt.exam_id, Attempt.status)
        )
    ).all():
        s = stats.setdefault(exam_id, {"submitted": 0, "in_progress": 0, "pending": 0})
        if status == "in_progress":
            s["in_progress"] += n
        elif status in SUBMITTED:
            s["submitted"] += n
            s["pending"] += int(pending)
    owners = {
        u.id: u.full_name
        for u in (await db.scalars(select(User).where(User.id.in_({e.owner_id for e in exams})))).all()
    }
    from app.modules.proctoring.models import Incident  # import local : proctoring dépend d'exams

    incidents = dict(
        (
            await db.execute(
                select(Attempt.exam_id, func.count())
                .join(Incident, Incident.attempt_id == Attempt.id)
                .where(Attempt.exam_id.in_(ids), Incident.status.in_(("open", "under_review")))
                .group_by(Attempt.exam_id)
            )
        ).all()
    )
    now = utcnow()
    out = []
    for e in exams:
        items = [i for s in e.sections for i in s.items]
        s = stats.get(e.id, {"submitted": 0, "in_progress": 0, "pending": 0})
        out.append(
            ExamSummary(
                id=e.id,
                title=e.title,
                status=e.status,
                phase=phase(e, now),
                opens_at=e.opens_at,
                closes_at=e.closes_at,
                duration_minutes=e.duration_minutes,
                question_count=len(items),
                max_points=float(sum((Decimal(i.points) for i in items), Decimal(0))),
                assigned_students=assigned.get(e.id, 0),
                submitted=s["submitted"],
                in_progress=s["in_progress"],
                pending_reviews=s["pending"],
                results_published=e.results_published_at is not None,
                owner_name=owners.get(e.owner_id, ""),
                open_incidents=incidents.get(e.id, 0),
            )
        )
    return out


async def list_exams(
    db: AsyncSession, ctx: Context, *, status: str | None, q: str | None
) -> list[ExamSummary]:
    stmt = select(Exam).where(Exam.organization_id == ctx.require_org())
    if ctx.role != "org_admin":
        stmt = stmt.where(Exam.owner_id == ctx.user.id)
    if status:
        stmt = stmt.where(Exam.status == status)
    else:
        stmt = stmt.where(Exam.status != "archived")
    if q:
        stmt = stmt.where(Exam.title.ilike(f"%{q.strip()}%"))
    exams = (await db.scalars(stmt.order_by(Exam.opens_at.desc()))).all()
    return await summaries(db, list(exams))


async def problems(db: AsyncSession, exam: Exam) -> list[str]:
    """Ce qui empêche la publication. Liste vide : l'examen peut être publié."""
    found = []
    items = [i for s in exam.sections for i in s.items]
    if not items:
        found.append("L'examen ne contient aucune question.")
    if exam.closes_at <= utcnow():
        found.append("La date de fermeture est déjà passée.")
    if not await db.scalar(
        select(func.count()).select_from(ExamAssignment).where(ExamAssignment.exam_id == exam.id)
    ):
        found.append("L'examen n'est attribué à aucune classe ni à aucun étudiant.")
    elif not await assigned_students(db, exam.id):
        found.append("Les classes attribuées ne comptent aucun étudiant actif.")
    if items:
        archived = await db.scalar(
            select(func.count())
            .select_from(Question)
            .where(Question.id.in_([i.question_id for i in items]), Question.status == "archived")
        )
        if archived:
            found.append("Certaines questions ont été archivées : retirez-les de l'examen.")
        drafts = await db.scalar(
            select(func.count())
            .select_from(Question)
            .where(Question.id.in_([i.question_id for i in items]), Question.status == "draft")
        )
        if drafts:
            # Notamment les questions générées par l'IA : jamais publiées sans relecture humaine.
            found.append(
                "Certaines questions sont des brouillons (dont celles proposées par l'IA) : "
                "relisez-les et marquez-les prêtes dans la banque de questions."
            )
    return found


async def detail(db: AsyncSession, exam: Exam) -> ExamDetail:
    summary = (await summaries(db, [exam]))[0]
    qids = [i.question_id for s in exam.sections for i in s.items]
    qs = (
        {q.id: q for q in (await db.scalars(select(Question).where(Question.id.in_(qids)))).all()}
        if qids
        else {}
    )
    sections = [
        SectionOut(
            title=s.title,
            items=[
                ItemOut(
                    question_id=i.question_id,
                    type=qs[i.question_id].type,
                    type_label=TYPE_LABELS[qs[i.question_id].type],
                    stem=qs[i.question_id].stem,
                    points=float(i.points),
                    mcq_mode=(i.scoring or {}).get("mcq_mode", "all_or_nothing"),
                )
                for i in s.items
            ],
        )
        for s in exam.sections
    ]
    assignments = (await db.scalars(select(ExamAssignment).where(ExamAssignment.exam_id == exam.id))).all()
    return ExamDetail(
        **summary.model_dump(),
        description=exam.description,
        instructions=exam.instructions,
        subject_id=exam.subject_id,
        max_attempts=exam.max_attempts,
        passing_score_pct=float(exam.passing_score_pct),
        shuffle_questions=exam.shuffle_questions,
        shuffle_options=exam.shuffle_options,
        results_policy=ResultsPolicy(**(exam.results_policy or {})),
        proctoring_policy=ProctoringPolicy(**(exam.proctoring_policy or {})),
        sections=sections,
        class_ids=[a.class_id for a in assignments if a.class_id],
        user_ids=[a.user_id for a in assignments if a.user_id],
        editable_content=exam.status == "draft",
        problems=await problems(db, exam) if exam.status == "draft" else [],
    )


# ---------------------------------------------------------------- écriture


async def _check_subject(db: AsyncSession, org_id: uuid.UUID, subject_id: uuid.UUID | None) -> None:
    if subject_id and not await db.scalar(
        select(Subject.id).where(Subject.id == subject_id, Subject.organization_id == org_id)
    ):
        raise NotFound("Matière introuvable.")


def _apply_settings(exam: Exam, data: ExamIn) -> None:
    exam.title = data.title.strip()
    exam.description = (data.description or "").strip() or None
    exam.instructions = (data.instructions or "").strip() or None
    exam.subject_id = data.subject_id
    exam.opens_at = data.opens_at
    exam.closes_at = data.closes_at
    exam.duration_minutes = data.duration_minutes
    exam.max_attempts = data.max_attempts
    exam.passing_score_pct = data.passing_score_pct
    exam.shuffle_questions = data.shuffle_questions
    exam.shuffle_options = data.shuffle_options
    exam.results_policy = data.results_policy.model_dump()
    exam.proctoring_policy = data.proctoring_policy.model_dump()


async def create(db: AsyncSession, ctx: Context, data: ExamIn) -> Exam:
    org_id = ctx.require_org()
    await _check_subject(db, org_id, data.subject_id)
    exam = Exam(organization_id=org_id, owner_id=ctx.user.id, status="draft", sections=[])
    _apply_settings(exam, data)
    exam.sections.append(ExamSection(position=0, title="", items=[]))
    db.add(exam)
    await db.flush()
    await audit(
        db,
        "exam.created",
        actor_id=ctx.user.id,
        organization_id=org_id,
        entity_type="exam",
        entity_id=exam.id,
    )
    return exam


async def update_settings(db: AsyncSession, ctx: Context, exam_id: uuid.UUID, data: ExamIn) -> Exam:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status in ("closed", "archived"):
        raise Conflict("Un examen fermé ne peut plus être modifié.")
    await _check_subject(db, exam.organization_id, data.subject_id)
    if exam.status == "published":
        started = await db.scalar(select(func.count()).select_from(Attempt).where(Attempt.exam_id == exam.id))
        if started and (
            data.duration_minutes != exam.duration_minutes
            or data.opens_at != exam.opens_at
            or data.max_attempts < exam.max_attempts
        ):
            raise Conflict(
                "Des étudiants ont déjà composé : la durée, l'ouverture et le nombre de tentatives "
                "ne peuvent plus être réduits ou déplacés. Vous pouvez prolonger la fermeture."
            )
        if started and data.proctoring_policy != ProctoringPolicy(**(exam.proctoring_policy or {})):
            # Les étudiants ont consenti à une surveillance précise : elle ne change pas en cours de route.
            raise Conflict("Des étudiants ont déjà composé : la surveillance ne peut plus être modifiée.")
    _apply_settings(exam, data)
    await db.flush()
    await audit(
        db,
        "exam.updated",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
    )
    return exam


async def set_content(db: AsyncSession, ctx: Context, exam_id: uuid.UUID, data: ContentIn) -> Exam:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status != "draft":
        raise Conflict(
            "Le contenu d'un examen publié est figé. Dépubliez-le d'abord (possible tant que "
            "personne n'a commencé)."
        )
    qids = [i.question_id for s in data.sections for i in s.items]
    visible = (
        {
            q.id: q
            for q in (await db.scalars(questions.visible_filter(ctx).where(Question.id.in_(qids)))).all()
        }
        if qids
        else {}
    )
    missing = [q for q in qids if q not in visible]
    if missing:
        raise NotFound("Une ou plusieurs questions sont introuvables.", missing=[str(m) for m in missing])
    if any(visible[q].status == "archived" for q in qids):
        raise Conflict("Une question archivée ne peut pas être ajoutée à un examen.")
    # Remplacement complet : plus simple et sûr que des opérations fines sur l'ordre.
    await db.execute(delete(ExamSection).where(ExamSection.exam_id == exam.id))
    await db.flush()
    db.expire(exam, ["sections"])
    for p, s in enumerate(data.sections):
        section = ExamSection(exam_id=exam.id, position=p, title=s.title.strip(), items=[])
        for j, item in enumerate(s.items):
            section.items.append(
                ExamItem(
                    question_id=item.question_id,
                    position=j,
                    points=item.points
                    if item.points is not None
                    else visible[item.question_id].default_points,
                    scoring={"mcq_mode": item.mcq_mode},
                )
            )
        db.add(section)
    await db.flush()
    await db.refresh(exam, ["sections"])
    return exam


async def set_assignments(db: AsyncSession, ctx: Context, exam_id: uuid.UUID, data: AssignmentsIn) -> Exam:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status in ("closed", "archived"):
        raise Conflict("Un examen fermé ne peut plus être attribué.")
    org_id = exam.organization_id
    class_ids = list(dict.fromkeys(data.class_ids))
    user_ids = list(dict.fromkeys(data.user_ids))
    for class_id in class_ids:
        c = await academics.get_class(db, org_id, class_id)
        if c.archived_at:
            raise Conflict(f"La classe {c.name} est archivée.")
        if not await academics.can_manage_class(db, ctx, class_id):
            raise Forbidden(f"Vous n'enseignez pas dans la classe {c.name}.")
    if user_ids:
        ok = set(
            (
                await db.scalars(
                    select(Membership.user_id).where(
                        Membership.organization_id == org_id,
                        Membership.user_id.in_(user_ids),
                        Membership.role == "student",
                        Membership.status == "active",
                    )
                )
            ).all()
        )
        if len(ok) != len(user_ids):
            raise NotFound("Un ou plusieurs étudiants sont introuvables dans l'établissement.")

    before = await assigned_students(db, exam.id) if exam.status == "published" else set()
    await db.execute(delete(ExamAssignment).where(ExamAssignment.exam_id == exam.id))
    db.add_all(
        [ExamAssignment(exam_id=exam.id, class_id=c) for c in class_ids]
        + [ExamAssignment(exam_id=exam.id, user_id=u) for u in user_ids]
    )
    await db.flush()
    if exam.status == "published":
        await notify(db, exam, (await assigned_students(db, exam.id)) - before, kind="exam.assigned")
    await audit(
        db,
        "exam.assigned",
        actor_id=ctx.user.id,
        organization_id=org_id,
        entity_type="exam",
        entity_id=exam.id,
        classes=len(class_ids),
        students=len(user_ids),
    )
    return exam


async def notify(db: AsyncSession, exam: Exam, user_ids, *, kind: str) -> None:
    texts = {
        "exam.assigned": (
            f"Nouvel examen : {exam.title}",
            "Consultez les dates d'ouverture dans vos examens.",
        ),
        "exam.results": (f"Résultats disponibles : {exam.title}", "Votre copie corrigée est consultable."),
    }
    title, body = texts[kind]
    db.add_all(
        [
            Notification(
                organization_id=exam.organization_id,
                user_id=u,
                kind=kind,
                title=title,
                body=body,
                link=f"/student/exams/{exam.id}",
            )
            for u in user_ids
        ]
    )


def _snapshot(exam: Exam, qs: dict[uuid.UUID, Question]) -> tuple[dict, dict, Decimal]:
    content: dict = {"title": exam.title, "instructions": exam.instructions, "sections": []}
    key: dict = {}
    total = Decimal(0)
    for s in exam.sections:
        items = []
        for i in s.items:
            q = qs[i.question_id]
            points = Decimal(i.points)
            total += points
            item = {"question_id": str(q.id), "type": q.type, "stem": q.stem, "points": str(points)}
            if q.options:
                item["options"] = [{"id": str(o.id), "text": o.text} for o in q.options]
            items.append(item)
            st = q.settings or {}
            key[str(q.id)] = {
                "type": q.type,
                "points": str(points),
                "mcq_mode": (i.scoring or {}).get("mcq_mode", "all_or_nothing"),
                "correct_option_ids": [str(o.id) for o in q.options if o.is_correct],
                "accepted_answers": st.get("accepted_answers", []),
                "case_sensitive": st.get("case_sensitive", False),
                "value": st.get("value"),
                "tolerance": st.get("tolerance", 0),
                "model_answer": st.get("model_answer"),
                "rubric": st.get("rubric", []),
                "explanation": q.explanation,
            }
        content["sections"].append({"title": s.title, "items": items})
    return content, key, total


async def publish(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> Exam:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status != "draft":
        raise Conflict("Seul un brouillon peut être publié.")
    found = await problems(db, exam)
    if found:
        raise NotPublishable("L'examen ne peut pas encore être publié.", extra={"problems": found})
    qids = [i.question_id for s in exam.sections for i in s.items]
    qs = {q.id: q for q in (await db.scalars(select(Question).where(Question.id.in_(qids)))).all()}
    content, key, total = _snapshot(exam, qs)
    last = await db.scalar(select(func.max(ExamVersion.version)).where(ExamVersion.exam_id == exam.id)) or 0
    db.add(
        ExamVersion(
            exam_id=exam.id,
            version=last + 1,
            content=content,
            answer_key=key,
            max_points=total,
            created_at=utcnow(),
        )
    )
    exam.status = "published"
    exam.published_at = utcnow()
    await db.flush()
    await notify(db, exam, await assigned_students(db, exam.id), kind="exam.assigned")
    await audit(
        db,
        "exam.published",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
        version=last + 1,
    )
    return exam


async def unpublish(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> Exam:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status != "published":
        raise Conflict("Cet examen n'est pas publié.")
    if await db.scalar(select(func.count()).select_from(Attempt).where(Attempt.exam_id == exam.id)):
        raise Conflict(
            "Des étudiants ont déjà commencé : l'examen ne peut plus être dépublié. "
            "Fermez-le ou dupliquez-le."
        )
    exam.status = "draft"
    exam.published_at = None
    await audit(
        db,
        "exam.unpublished",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
    )
    return exam


async def close(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> Exam:
    from app.modules.attempts import service as attempts  # import local : attempts dépend de ce module

    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status != "published":
        raise Conflict("Seul un examen publié peut être fermé.")
    exam.status = "closed"
    closed = await attempts.finalize_open_attempts(db, exam.id, reason="closed")
    await audit(
        db,
        "exam.closed",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
        attempts_submitted=closed,
    )
    return exam


async def archive(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> str:
    exam = await get_exam(db, ctx, exam_id, for_update=True)
    if exam.status == "draft" and not await db.scalar(
        select(func.count()).select_from(ExamVersion).where(ExamVersion.exam_id == exam.id)
    ):
        await db.delete(exam)
        result = "deleted"
    elif exam.status == "published" and phase(exam) != "closed":
        raise Conflict("Fermez l'examen avant de l'archiver.")
    else:
        if exam.status == "published":
            from app.modules.attempts import service as attempts

            await attempts.finalize_open_attempts(db, exam.id, reason="closed")
        exam.status = "archived"
        result = "archived"
    await audit(
        db,
        f"exam.{result}",
        actor_id=ctx.user.id,
        organization_id=ctx.organization_id,
        entity_type="exam",
        entity_id=exam_id,
    )
    return result


async def duplicate(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> Exam:
    src = await get_exam(db, ctx, exam_id)
    copy = Exam(
        organization_id=src.organization_id,
        owner_id=ctx.user.id,
        status="draft",
        title=f"{src.title} (copie)"[:200],
        description=src.description,
        instructions=src.instructions,
        subject_id=src.subject_id,
        opens_at=src.opens_at,
        closes_at=src.closes_at,
        duration_minutes=src.duration_minutes,
        max_attempts=src.max_attempts,
        passing_score_pct=src.passing_score_pct,
        shuffle_questions=src.shuffle_questions,
        shuffle_options=src.shuffle_options,
        results_policy=dict(src.results_policy or {}),
        proctoring_policy=dict(src.proctoring_policy or {}),
        sections=[],
    )
    for s in src.sections:
        copy.sections.append(
            ExamSection(
                position=s.position,
                title=s.title,
                items=[
                    ExamItem(
                        question_id=i.question_id,
                        position=i.position,
                        points=i.points,
                        scoring=dict(i.scoring or {}),
                    )
                    for i in s.items
                ],
            )
        )
    db.add(copy)
    await db.flush()
    await audit(
        db,
        "exam.duplicated",
        actor_id=ctx.user.id,
        organization_id=src.organization_id,
        entity_type="exam",
        entity_id=copy.id,
        source=str(src.id),
    )
    return copy


async def latest_version(db: AsyncSession, exam_id: uuid.UUID) -> ExamVersion | None:
    return await db.scalar(
        select(ExamVersion)
        .where(ExamVersion.exam_id == exam_id)
        .order_by(ExamVersion.version.desc())
        .limit(1)
    )
