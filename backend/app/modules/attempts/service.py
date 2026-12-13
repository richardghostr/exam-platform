"""Passage des examens, correction et résultats.

Règles :
- le temps est celui du serveur : échéance = min(début + durée, fermeture de l'examen), avec 30 s de
  tolérance réseau pour les dernières sauvegardes ;
- une tentative dépassée est remise automatiquement dès qu'on la consulte (et par la tâche périodique) ;
- la remise est atomique (verrou de ligne) et idempotente ;
- les réponses fermées sont notées automatiquement ; une rédaction attend toujours un humain ;
- toute note est historisée (answer_grades) ; la note effective est copiée sur la réponse ;
- l'étudiant ne voit ses résultats qu'après publication par l'enseignant, selon la politique de l'examen.
"""

import random
import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import new_id, utcnow
from app.core.errors import AppError, Conflict, Forbidden, NotFound
from app.modules.academics.models import Subject
from app.modules.attempts import grading
from app.modules.attempts.models import Answer, AnswerGrade, Attempt, Notification
from app.modules.attempts.schemas import (
    AnswerIn,
    AnswerSaved,
    AttemptBrief,
    AttemptRow,
    AttemptView,
    GradeEntry,
    ItemView,
    OptionView,
    ProctoringInfo,
    ResultItem,
    ResultOut,
    ReviewItem,
    ReviewOut,
    SectionView,
    StudentExamOut,
)
from app.modules.audit.models import audit
from app.modules.exams import service as exams
from app.modules.exams.models import Exam, ExamVersion
from app.modules.iam.deps import Context
from app.modules.iam.models import User

GRACE = timedelta(seconds=30)
SUBMITTED = ("submitted", "graded", "published")


class TimeOver(AppError):
    status = 409
    code = "time_over"


class InvalidResponse(AppError):
    status = 422
    code = "invalid_response"


class InvalidGrade(AppError):
    status = 422
    code = "points_out_of_range"


# ---------------------------------------------------------------- outils


def _items(content: dict):
    for s in content["sections"]:
        yield from s["items"]


def _make_layout(content: dict, exam: Exam, rng: random.Random) -> dict:
    sections = []
    options = {}
    for s in content["sections"]:
        ids = [i["question_id"] for i in s["items"]]
        if exam.shuffle_questions:
            rng.shuffle(ids)
        sections.append(ids)
        for i in s["items"]:
            if i.get("options"):
                opt = [o["id"] for o in i["options"]]
                # Un vrai/faux garde toujours l'ordre « Vrai, Faux ».
                if exam.shuffle_options and i["type"] != "true_false":
                    rng.shuffle(opt)
                options[i["question_id"]] = opt
    return {"sections": sections, "options": options}


def _ordered_sections(content: dict, layout: dict) -> list[tuple[str, list[dict]]]:
    out = []
    for idx, s in enumerate(content["sections"]):
        by_id = {i["question_id"]: i for i in s["items"]}
        order = layout.get("sections", [])[idx] if idx < len(layout.get("sections", [])) else list(by_id)
        items = []
        for qid in order:
            item = dict(by_id[qid])
            if item.get("options") and qid in layout.get("options", {}):
                opts = {o["id"]: o for o in item["options"]}
                item["options"] = [opts[o] for o in layout["options"][qid] if o in opts]
            items.append(item)
        out.append((s["title"], items))
    return out


async def _version(db: AsyncSession, attempt: Attempt) -> ExamVersion:
    return await db.get(ExamVersion, attempt.exam_version_id)


async def _answers(db: AsyncSession, attempt_id: uuid.UUID) -> dict[str, Answer]:
    rows = (await db.scalars(select(Answer).where(Answer.attempt_id == attempt_id))).all()
    return {str(a.question_id): a for a in rows}


async def _notify(
    db: AsyncSession,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    kind: str,
    title: str,
    body: str | None,
    link: str | None,
) -> None:
    db.add(
        Notification(organization_id=org_id, user_id=user_id, kind=kind, title=title, body=body, link=link)
    )


# ---------------------------------------------------------------- étudiant : examens disponibles


async def list_student_exams(db: AsyncSession, ctx: Context) -> list[StudentExamOut]:
    org_id = ctx.require_org()
    exam_rows = (
        await db.scalars(
            select(Exam)
            .where(
                Exam.organization_id == org_id,
                Exam.status.in_(("published", "closed")),
                Exam.id.in_(exams.assigned_exam_ids_for(ctx.user.id)),
            )
            .order_by(Exam.opens_at.desc())
        )
    ).all()
    if not exam_rows:
        return []
    ids = [e.id for e in exam_rows]
    attempts = (
        await db.scalars(
            select(Attempt)
            .where(Attempt.exam_id.in_(ids), Attempt.user_id == ctx.user.id)
            .order_by(Attempt.number)
        )
    ).all()
    subjects = {
        s.id: s.name
        for s in (
            await db.scalars(
                select(Subject).where(Subject.id.in_({e.subject_id for e in exam_rows if e.subject_id}))
            )
        ).all()
    }
    teachers = {
        u.id: u.full_name
        for u in (await db.scalars(select(User).where(User.id.in_({e.owner_id for e in exam_rows})))).all()
    }
    versions = {}
    for e in exam_rows:
        v = await exams.latest_version(db, e.id)
        versions[e.id] = v
    from app.modules.lockdown.models import AttemptGrant  # import local : lockdown dépend d'attempts

    grants = dict(
        (
            await db.execute(
                select(AttemptGrant.exam_id, func.count())
                .where(AttemptGrant.exam_id.in_(ids), AttemptGrant.user_id == ctx.user.id)
                .group_by(AttemptGrant.exam_id)
            )
        ).all()
    )
    now = utcnow()
    out = []
    for e in exam_rows:
        mine = [a for a in attempts if a.exam_id == e.id]
        allowed_attempts = e.max_attempts + grants.get(e.id, 0)
        phase = exams.phase(e, now)
        in_progress = next((a for a in mine if a.status == "in_progress"), None)
        v = versions[e.id]
        out.append(
            StudentExamOut(
                id=e.id,
                title=e.title,
                subject_name=subjects.get(e.subject_id),
                teacher_name=teachers.get(e.owner_id, ""),
                phase="closed" if phase in ("closed", "archived") else phase,
                opens_at=e.opens_at,
                closes_at=e.closes_at,
                duration_minutes=e.duration_minutes,
                question_count=sum(1 for _ in _items(v.content)) if v else 0,
                max_attempts=allowed_attempts,
                attempts_used=len(mine),
                in_progress_attempt_id=in_progress.id if in_progress else None,
                can_start=phase == "open"
                and in_progress is None
                and len(mine) < allowed_attempts
                and v is not None,
                proctoring=proctoring_info(e),
                results=[
                    AttemptBrief(
                        attempt_id=a.id,
                        number=a.number,
                        status=a.status,
                        submitted_at=a.submitted_at,
                        result_available=a.status == "published",
                    )
                    for a in mine
                    if a.status != "in_progress"
                ],
            )
        )
    return out


# ---------------------------------------------------------------- étudiant : passage


def proctoring_info(exam: Exam) -> ProctoringInfo:
    p = exam.proctoring_policy or {}
    secure = dict(
        fullscreen_required=bool(p.get("fullscreen_required")),
        block_context_menu=bool(p.get("block_context_menu")),
        block_clipboard=bool(p.get("block_clipboard")),
        exit_code_required=bool(p.get("exit_code_required")),
    )
    if not p.get("enabled"):
        return ProctoringInfo(**secure)
    return ProctoringInfo(
        enabled=True,
        camera=bool(p.get("camera")),
        microphone=bool(p.get("microphone")),
        browser=bool(p.get("browser")),
        max_exits=p.get("max_exits"),
        exits_action=p.get("exits_action", "warn"),
        **secure,
    )


async def extra_attempts(db: AsyncSession, exam_id: uuid.UUID, user_ids) -> dict[uuid.UUID, int]:
    """Tentatives supplémentaires accordées par un enseignant ou l'administration."""
    from app.modules.lockdown.models import AttemptGrant  # import local : lockdown dépend d'attempts

    ids = list(user_ids)
    if not ids:
        return {}
    rows = await db.execute(
        select(AttemptGrant.user_id, func.count())
        .where(AttemptGrant.exam_id == exam_id, AttemptGrant.user_id.in_(ids))
        .group_by(AttemptGrant.user_id)
    )
    return dict(rows.all())


class ConsentRequired(AppError):
    status = 409
    code = "consent_required"


async def start(
    db: AsyncSession, ctx: Context, exam_id: uuid.UUID, ip: str | None, *, proctoring_consent: bool = False
) -> Attempt:
    org_id = ctx.require_org()
    exam = await db.scalar(select(Exam).where(Exam.id == exam_id, Exam.organization_id == org_id))
    if not exam or not await exams.is_assigned(db, exam.id, ctx.user.id):
        raise NotFound("Examen introuvable.")
    if exams.phase(exam) != "open":
        raise Conflict("Cet examen n'est pas ouvert.")
    existing = await db.scalar(
        select(Attempt).where(
            Attempt.exam_id == exam.id, Attempt.user_id == ctx.user.id, Attempt.status == "in_progress"
        )
    )
    if existing:
        return existing  # reprise après fermeture du navigateur, coupure réseau…
    used = (
        await db.scalar(
            select(func.count())
            .select_from(Attempt)
            .where(Attempt.exam_id == exam.id, Attempt.user_id == ctx.user.id)
        )
        or 0
    )
    granted = await extra_attempts(db, exam.id, [ctx.user.id])
    allowed_attempts = exam.max_attempts + granted.get(ctx.user.id, 0)
    if used >= allowed_attempts:
        raise Conflict("Vous avez utilisé toutes vos tentatives pour cet examen.")
    supervised = proctoring_info(exam).enabled
    if supervised and not proctoring_consent:
        # Pas de surveillance à l'insu de l'étudiant : il doit avoir lu ce qui est observé et l'accepter.
        raise ConsentRequired("Cet examen est surveillé : votre consentement explicite est nécessaire.")
    version = await exams.latest_version(db, exam.id)
    now = utcnow()
    attempt = Attempt(
        organization_id=org_id,
        exam_id=exam.id,
        exam_version_id=version.id,
        user_id=ctx.user.id,
        number=used + 1,
        status="in_progress",
        started_at=now,
        deadline_at=min(now + timedelta(minutes=exam.duration_minutes), exam.closes_at),
        layout=_make_layout(version.content, exam, random.SystemRandom()),
        max_points=version.max_points,
        pending_reviews=0,
        ip=ip,
        proctoring_consent_at=now if supervised else None,
    )
    try:
        async with db.begin_nested():
            db.add(attempt)
            await db.flush()
    except IntegrityError:
        # Double clic sur « Commencer » : l'index unique garantit une seule tentative en cours.
        existing = await db.scalar(
            select(Attempt).where(
                Attempt.exam_id == exam.id, Attempt.user_id == ctx.user.id, Attempt.status == "in_progress"
            )
        )
        if existing:
            return existing
        raise
    await audit(
        db,
        "attempt.started",
        actor_id=ctx.user.id,
        organization_id=org_id,
        entity_type="attempt",
        entity_id=attempt.id,
        ip=ip,
        exam_id=str(exam.id),
        proctoring_consent=supervised,
    )
    return attempt


async def _own_attempt(
    db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, *, lock: bool = False
) -> Attempt:
    stmt = select(Attempt).where(
        Attempt.id == attempt_id, Attempt.user_id == ctx.user.id, Attempt.organization_id == ctx.require_org()
    )
    if lock:
        stmt = stmt.with_for_update()
    attempt = await db.scalar(stmt)
    if not attempt:
        raise NotFound("Tentative introuvable.")
    return attempt


async def _expire_if_needed(db: AsyncSession, attempt: Attempt) -> bool:
    """Remet automatiquement une tentative dont l'échéance (+ tolérance) est passée."""
    if attempt.status == "in_progress" and utcnow() > attempt.deadline_at + GRACE:
        await finalize(db, attempt, reason="timeout")
        return True
    return False


async def view(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID) -> AttemptView:
    attempt = await _own_attempt(db, ctx, attempt_id, lock=True)
    await _expire_if_needed(db, attempt)
    version = await _version(db, attempt)
    answers = await _answers(db, attempt.id)
    sections = []
    answered = total = 0
    for title, items in _ordered_sections(version.content, attempt.layout):
        views = []
        for i in items:
            a = answers.get(i["question_id"])
            total += 1
            if a and not grading.is_empty(i["type"], a.response):
                answered += 1
            views.append(
                ItemView(
                    question_id=i["question_id"],
                    type=i["type"],
                    stem=i["stem"],
                    points=float(i["points"]),
                    options=[OptionView(**o) for o in i.get("options", [])],
                    response=a.response if a else {},
                    flagged=a.flagged if a else False,
                    client_revision=a.client_revision if a else 0,
                )
            )
        sections.append(SectionView(title=title, items=views))
    now = utcnow()
    exam = await db.get(Exam, attempt.exam_id)
    return AttemptView(
        id=attempt.id,
        exam_id=attempt.exam_id,
        title=version.content.get("title", ""),
        instructions=version.content.get("instructions"),
        status=attempt.status,
        submit_reason=attempt.submit_reason,
        started_at=attempt.started_at,
        deadline_at=attempt.deadline_at,
        server_now=now,
        remaining_seconds=max(0, int((attempt.deadline_at - now).total_seconds()))
        if attempt.status == "in_progress"
        else 0,
        sections=sections,
        answered=answered,
        total=total,
        proctoring=proctoring_info(exam),
        proctoring_consent_at=attempt.proctoring_consent_at,
    )


async def save_answer(
    db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, question_id: uuid.UUID, body: AnswerIn
) -> AnswerSaved:
    attempt = await _own_attempt(db, ctx, attempt_id, lock=True)
    if attempt.status != "in_progress":
        raise Conflict("Cette copie a déjà été remise.", code="attempt_closed")
    if await _expire_if_needed(db, attempt):
        raise TimeOver("Le temps est écoulé : votre copie a été remise automatiquement.")
    version = await _version(db, attempt)
    item = next((i for i in _items(version.content) if i["question_id"] == str(question_id)), None)
    if not item:
        raise NotFound("Question introuvable dans cet examen.")
    try:
        response = grading.validate_response(item, body.response)
    except ValueError as e:
        raise InvalidResponse(str(e)) from e

    answer = await db.scalar(
        select(Answer).where(Answer.attempt_id == attempt.id, Answer.question_id == question_id)
    )
    now = utcnow()
    if answer and body.client_revision <= answer.client_revision:
        # Requête en retard (réseau instable) : on garde la version la plus récente.
        return AnswerSaved(
            question_id=str(question_id),
            client_revision=answer.client_revision,
            saved_at=answer.saved_at,
            stale=True,
        )
    if not answer:
        answer = Answer(id=new_id(), attempt_id=attempt.id, question_id=question_id)
        db.add(answer)
    answer.response = response
    answer.client_revision = body.client_revision
    answer.flagged = body.flagged
    answer.saved_at = now
    await db.flush()
    return AnswerSaved(
        question_id=str(question_id), client_revision=body.client_revision, saved_at=now, stale=False
    )


async def submit(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID) -> Attempt:
    attempt = await _own_attempt(db, ctx, attempt_id, lock=True)
    if attempt.status == "in_progress":
        reason = "timeout" if utcnow() >= attempt.deadline_at else "user"
        await finalize(db, attempt, reason=reason)
    return attempt


# ---------------------------------------------------------------- remise et correction automatique


async def finalize(db: AsyncSession, attempt: Attempt, *, reason: str) -> None:
    """Remet la copie et applique la correction automatique. L'appelant détient le verrou de ligne."""
    if attempt.status != "in_progress":
        return
    version = await _version(db, attempt)
    answers = await _answers(db, attempt.id)
    now = utcnow()
    for item in _items(version.content):
        qid = item["question_id"]
        key = version.answer_key[qid]
        answer = answers.get(qid)
        if not answer:
            answer = Answer(
                id=new_id(),
                attempt_id=attempt.id,
                question_id=uuid.UUID(qid),
                response={},
                client_revision=0,
                flagged=False,
            )
            db.add(answer)
        result = grading.grade(key, answer.response)
        answer.points = result.points
        answer.needs_review = result.needs_review or result.points is None
        answer.grade_source = "auto" if result.points is not None else None
        if result.points is not None or result.needs_review:
            db.add(
                AnswerGrade(
                    answer_id=answer.id,
                    source="auto",
                    points=result.points,
                    max_points=Decimal(str(key["points"])),
                    details=result.details,
                )
            )
    attempt.submitted_at = now
    attempt.submit_reason = reason
    await db.flush()
    await recompute(db, attempt)
    await audit(
        db,
        "attempt.submitted",
        actor_id=attempt.user_id,
        organization_id=attempt.organization_id,
        entity_type="attempt",
        entity_id=attempt.id,
        reason=reason,
    )


async def recompute(db: AsyncSession, attempt: Attempt) -> None:
    answers = (await db.scalars(select(Answer).where(Answer.attempt_id == attempt.id))).all()
    attempt.score_points = sum((Decimal(a.points) for a in answers if a.points is not None), Decimal(0))
    attempt.pending_reviews = sum(1 for a in answers if a.needs_review)
    if attempt.status != "published":
        attempt.status = "submitted" if attempt.pending_reviews else "graded"
        attempt.graded_at = None if attempt.pending_reviews else utcnow()


async def finalize_open_attempts(db: AsyncSession, exam_id: uuid.UUID, *, reason: str) -> int:
    rows = (
        await db.scalars(
            select(Attempt)
            .where(Attempt.exam_id == exam_id, Attempt.status == "in_progress")
            .with_for_update()
        )
    ).all()
    for a in rows:
        await finalize(db, a, reason=reason)
    return len(rows)


async def sweep_expired(db: AsyncSession) -> int:
    """Tâche périodique : remet les tentatives dont l'échéance est dépassée."""
    rows = (
        await db.scalars(
            select(Attempt)
            .where(Attempt.status == "in_progress", Attempt.deadline_at < utcnow() - GRACE)
            .with_for_update(skip_locked=True)
            .limit(500)
        )
    ).all()
    for a in rows:
        await finalize(db, a, reason="timeout")
    return len(rows)


# ---------------------------------------------------------------- enseignant


async def _staff_attempt(
    db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, *, lock: bool = False
) -> tuple[Attempt, Exam]:
    stmt = select(Attempt).where(Attempt.id == attempt_id, Attempt.organization_id == ctx.require_org())
    if lock:
        stmt = stmt.with_for_update()
    attempt = await db.scalar(stmt)
    if not attempt:
        raise NotFound("Copie introuvable.")
    exam = await exams.get_exam(db, ctx, attempt.exam_id)  # contrôle : propriétaire ou administrateur
    return attempt, exam


async def _rows(db: AsyncSession, attempts: list[Attempt]) -> list[AttemptRow]:
    names = (
        {
            u.id: u.full_name
            for u in (await db.scalars(select(User).where(User.id.in_({a.user_id for a in attempts})))).all()
        }
        if attempts
        else {}
    )
    from app.modules.proctoring.service import open_counts  # import local : proctoring dépend d'attempts

    incidents = await open_counts(db, [a.id for a in attempts]) if attempts else {}
    from app.modules.lockdown.service import failures  # import local : lockdown dépend d'attempts

    exit_failures = await failures(db, [a.id for a in attempts])
    extra: dict[tuple, int] = {}
    for exam_id in {a.exam_id for a in attempts}:
        users = {a.user_id for a in attempts if a.exam_id == exam_id}
        for uid, n in (await extra_attempts(db, exam_id, users)).items():
            extra[(exam_id, uid)] = n
    return [
        AttemptRow(
            id=a.id,
            student_id=a.user_id,
            student_name=names.get(a.user_id, ""),
            number=a.number,
            status=a.status,
            started_at=a.started_at,
            submitted_at=a.submitted_at,
            submit_reason=a.submit_reason,
            score_points=float(a.score_points) if a.score_points is not None else None,
            max_points=float(a.max_points),
            pending_reviews=a.pending_reviews,
            open_incidents=incidents.get(a.id, 0),
            extra_attempts=extra.get((a.exam_id, a.user_id), 0),
            exit_code_failures=exit_failures.get(a.id, 0),
        )
        for a in attempts
    ]


async def exam_attempts(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> list[AttemptRow]:
    exam = await exams.get_exam(db, ctx, exam_id)
    # Les copies dont le temps est écoulé sont remises avant d'être listées.
    expired = (
        await db.scalars(
            select(Attempt)
            .where(
                Attempt.exam_id == exam.id,
                Attempt.status == "in_progress",
                Attempt.deadline_at < utcnow() - GRACE,
            )
            .with_for_update()
        )
    ).all()
    for a in expired:
        await finalize(db, a, reason="timeout")
    attempts = (
        await db.scalars(
            select(Attempt)
            .where(Attempt.exam_id == exam.id)
            .order_by(Attempt.submitted_at.is_(None), Attempt.submitted_at)
        )
    ).all()
    return await _rows(db, list(attempts))


async def review(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID) -> ReviewOut:
    attempt, exam = await _staff_attempt(db, ctx, attempt_id)
    if attempt.status == "in_progress":
        raise Conflict("Cette copie n'a pas encore été remise.")
    version = await _version(db, attempt)
    answers = await _answers(db, attempt.id)
    answer_ids = [a.id for a in answers.values()]
    history: dict[uuid.UUID, list[AnswerGrade]] = {}
    if answer_ids:
        for g in (
            await db.scalars(
                select(AnswerGrade)
                .where(AnswerGrade.answer_id.in_(answer_ids))
                .order_by(AnswerGrade.created_at)
            )
        ).all():
            history.setdefault(g.answer_id, []).append(g)
    graders = (
        {
            u.id: u.full_name
            for u in (
                await db.scalars(
                    select(User).where(
                        User.id.in_({g.grader_id for gs in history.values() for g in gs if g.grader_id})
                    )
                )
            ).all()
        }
        if history
        else {}
    )
    sections = []
    for s in version.content["sections"]:
        items = []
        for i in s["items"]:
            a = answers.get(i["question_id"])
            items.append(
                ReviewItem(
                    question_id=i["question_id"],
                    type=i["type"],
                    stem=i["stem"],
                    points=float(i["points"]),
                    options=[OptionView(**o) for o in i.get("options", [])],
                    response=a.response if a else {},
                    key=version.answer_key[i["question_id"]],
                    awarded=float(a.points) if a and a.points is not None else None,
                    needs_review=a.needs_review if a else False,
                    grade_source=a.grade_source if a else None,
                    feedback=a.feedback if a else None,
                    history=[
                        GradeEntry(
                            source=g.source,
                            points=float(g.points) if g.points is not None else None,
                            feedback=g.feedback,
                            grader_name=graders.get(g.grader_id),
                            created_at=g.created_at,
                            details=g.details if g.source == "ai_suggestion" else {},
                        )
                        for g in history.get(a.id, [])
                    ]
                    if a
                    else [],
                ).model_dump(mode="json")
            )
        sections.append({"title": s["title"], "items": items})
    return ReviewOut(
        attempt=(await _rows(db, [attempt]))[0],
        exam_id=exam.id,
        exam_title=exam.title,
        teacher_comment=attempt.teacher_comment,
        results_published=exam.results_published_at is not None,
        sections=sections,
    )


async def grade_answer(
    db: AsyncSession,
    ctx: Context,
    attempt_id: uuid.UUID,
    question_id: uuid.UUID,
    points: Decimal,
    feedback: str | None,
) -> None:
    attempt, exam = await _staff_attempt(db, ctx, attempt_id, lock=True)
    if attempt.status == "in_progress":
        raise Conflict("Cette copie n'a pas encore été remise.")
    version = await _version(db, attempt)
    key = version.answer_key.get(str(question_id))
    if not key:
        raise NotFound("Question introuvable dans cette copie.")
    max_points = Decimal(str(key["points"]))
    if points > max_points:
        raise InvalidGrade(f"La note ne peut pas dépasser {max_points} point(s).")
    answer = await db.scalar(
        select(Answer).where(Answer.attempt_id == attempt.id, Answer.question_id == question_id)
    )
    if not answer:
        answer = Answer(
            id=new_id(),
            attempt_id=attempt.id,
            question_id=question_id,
            response={},
            client_revision=0,
            flagged=False,
        )
        db.add(answer)
    feedback = (feedback or "").strip() or None
    answer.points = grading.q2(points)
    answer.needs_review = False
    answer.grade_source = "manual"
    answer.feedback = feedback
    db.add(
        AnswerGrade(
            answer_id=answer.id,
            source="manual",
            points=answer.points,
            max_points=max_points,
            feedback=feedback,
            grader_id=ctx.user.id,
        )
    )
    await db.flush()
    await recompute(db, attempt)
    await audit(
        db,
        "answer.graded",
        actor_id=ctx.user.id,
        organization_id=attempt.organization_id,
        entity_type="attempt",
        entity_id=attempt.id,
        question_id=str(question_id),
        points=str(answer.points),
    )


async def set_comment(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, comment: str | None) -> None:
    attempt, _ = await _staff_attempt(db, ctx, attempt_id, lock=True)
    attempt.teacher_comment = (comment or "").strip() or None


async def publish_results(db: AsyncSession, ctx: Context, exam_id: uuid.UUID):
    exam = await exams.get_exam(db, ctx, exam_id, for_update=True)
    if exams.phase(exam) not in ("closed", "archived"):
        raise Conflict("Les résultats se publient une fois l'examen fermé.")
    await finalize_open_attempts(db, exam.id, reason="closed")
    pending = await db.scalar(
        select(func.count())
        .select_from(Attempt)
        .where(Attempt.exam_id == exam.id, Attempt.status == "submitted")
    )
    if pending:
        raise Conflict(
            f"{pending} copie(s) attendent encore une correction.",
            code="grading_incomplete",
            extra={"pending": pending},
        )
    attempts = (
        await db.scalars(select(Attempt).where(Attempt.exam_id == exam.id, Attempt.status == "graded"))
    ).all()
    now = utcnow()
    for a in attempts:
        a.status = "published"
        await _notify(
            db,
            exam.organization_id,
            a.user_id,
            "exam.results",
            f"Résultats disponibles : {exam.title}",
            "Votre copie corrigée est consultable.",
            f"/student/attempts/{a.id}",
        )
    exam.results_published_at = exam.results_published_at or now
    await audit(
        db,
        "exam.results_published",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
        attempts=len(attempts),
    )
    return len(attempts), exam.results_published_at


# ---------------------------------------------------------------- étudiant : résultat


async def result(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID) -> ResultOut:
    attempt = await _own_attempt(db, ctx, attempt_id)
    exam = await db.get(Exam, attempt.exam_id)
    if attempt.status != "published" or not exam.results_published_at:
        raise Forbidden(
            "Les résultats de cet examen ne sont pas encore publiés.", code="results_not_published"
        )
    policy = exam.results_policy or {}
    version = await _version(db, attempt)
    answers = await _answers(db, attempt.id)
    sections = []
    if policy.get("show_answers", True):
        for title, items in _ordered_sections(version.content, attempt.layout):
            out = []
            for i in items:
                a = answers.get(i["question_id"])
                k = version.answer_key[i["question_id"]]
                show_key = policy.get("show_correct_answers", True)
                out.append(
                    ResultItem(
                        question_id=i["question_id"],
                        type=i["type"],
                        stem=i["stem"],
                        points=float(i["points"]),
                        options=[OptionView(**o) for o in i.get("options", [])],
                        response=a.response if a else {},
                        awarded=(float(a.points) if a and a.points is not None else None)
                        if policy.get("show_score", True)
                        else None,
                        correct_option_ids=k["correct_option_ids"]
                        if show_key and k["correct_option_ids"]
                        else None,
                        accepted_answers=k["accepted_answers"]
                        if show_key and k["accepted_answers"]
                        else None,
                        expected_value=k["value"] if show_key and k["type"] == "numeric" else None,
                        explanation=k.get("explanation") if show_key else None,
                        feedback=a.feedback if a and policy.get("show_feedback", True) else None,
                    ).model_dump(mode="json")
                )
            sections.append({"title": title, "items": out})
    show_score = policy.get("show_score", True)
    pct = (float(attempt.score_points) / float(attempt.max_points) * 100) if attempt.max_points else 0.0
    return ResultOut(
        attempt_id=attempt.id,
        exam_title=exam.title,
        submitted_at=attempt.submitted_at,
        score_points=float(attempt.score_points) if show_score else None,
        max_points=float(attempt.max_points),
        score_pct=round(pct, 1) if show_score else None,
        passed=pct >= float(exam.passing_score_pct) if show_score else None,
        teacher_comment=attempt.teacher_comment if policy.get("show_feedback", True) else None,
        sections=sections,
    )
