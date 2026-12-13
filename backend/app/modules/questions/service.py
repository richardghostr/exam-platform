"""Banque de questions : visible par son auteur, les administrateurs,
et les autres enseignants si elle est partagée."""

import uuid

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Forbidden, NotFound
from app.modules.academics.models import Subject
from app.modules.audit.models import audit
from app.modules.exams.models import ExamItem
from app.modules.iam.deps import Context
from app.modules.iam.models import User
from app.modules.questions.models import Question, QuestionOption
from app.modules.questions.schemas import TYPE_LABELS, OptionOut, QuestionIn, QuestionOut

TRUE_FALSE_LABELS = ("Vrai", "Faux")


def visible_filter(ctx: Context) -> Select:
    stmt = select(Question).where(Question.organization_id == ctx.require_org())
    if ctx.role != "org_admin":
        stmt = stmt.where(
            or_(Question.owner_id == ctx.user.id, (Question.shared.is_(True)) & (Question.status == "ready"))
        )
    return stmt


def can_edit(ctx: Context, q: Question) -> bool:
    return ctx.role == "org_admin" or q.owner_id == ctx.user.id


async def get_visible(db: AsyncSession, ctx: Context, question_id: uuid.UUID) -> Question:
    q = await db.scalar(visible_filter(ctx).where(Question.id == question_id))
    if not q:
        raise NotFound("Question introuvable.")
    return q


def _apply(q: Question, data: QuestionIn) -> None:
    q.type = data.type
    q.stem = data.stem.strip()
    q.explanation = (data.explanation or "").strip() or None
    q.default_points = data.default_points
    q.difficulty = data.difficulty
    q.tags = data.tags
    q.subject_id = data.subject_id
    q.shared = data.shared
    q.status = data.status
    q.settings = data.settings.model_dump(mode="json", exclude_defaults=True)
    if data.type == "true_false":
        options = [
            (TRUE_FALSE_LABELS[0], data.settings.correct is True),
            (TRUE_FALSE_LABELS[1], data.settings.correct is False),
        ]
    else:
        options = [(o.text.strip(), o.is_correct) for o in data.options]
    q.options.clear()
    for i, (text, ok) in enumerate(options):
        q.options.append(QuestionOption(position=i, text=text, is_correct=ok))


async def _check_subject(db: AsyncSession, org_id: uuid.UUID, subject_id: uuid.UUID | None) -> None:
    if subject_id and not await db.scalar(
        select(Subject.id).where(Subject.id == subject_id, Subject.organization_id == org_id)
    ):
        raise NotFound("Matière introuvable.")


async def create(db: AsyncSession, ctx: Context, data: QuestionIn, *, origin: str = "manual") -> Question:
    org_id = ctx.require_org()
    await _check_subject(db, org_id, data.subject_id)
    q = Question(organization_id=org_id, owner_id=ctx.user.id, origin=origin, options=[])
    _apply(q, data)
    db.add(q)
    await db.flush()
    return q


async def update(db: AsyncSession, ctx: Context, question_id: uuid.UUID, data: QuestionIn) -> Question:
    q = await get_visible(db, ctx, question_id)
    if not can_edit(ctx, q):
        raise Forbidden("Seul l'auteur de la question peut la modifier.")
    await _check_subject(db, ctx.require_org(), data.subject_id)
    _apply(q, data)
    await db.flush()
    return q


async def remove(db: AsyncSession, ctx: Context, question_id: uuid.UUID) -> str:
    q = await get_visible(db, ctx, question_id)
    if not can_edit(ctx, q):
        raise Forbidden("Seul l'auteur de la question peut la supprimer.")
    if await db.scalar(select(func.count()).select_from(ExamItem).where(ExamItem.question_id == q.id)):
        q.status = "archived"  # utilisée dans un examen : conservée pour l'historique
        result = "archived"
    else:
        await db.delete(q)
        result = "deleted"
    await audit(
        db,
        f"question.{result}",
        actor_id=ctx.user.id,
        organization_id=ctx.organization_id,
        entity_type="question",
        entity_id=question_id,
    )
    return result


async def to_out(db: AsyncSession, ctx: Context, questions: list[Question]) -> list[QuestionOut]:
    if not questions:
        return []
    ids = [q.id for q in questions]
    usage = dict(
        (
            await db.execute(
                select(ExamItem.question_id, func.count())
                .where(ExamItem.question_id.in_(ids))
                .group_by(ExamItem.question_id)
            )
        ).all()
    )
    owners = {
        u.id: u.full_name
        for u in (await db.scalars(select(User).where(User.id.in_({q.owner_id for q in questions})))).all()
    }
    return [
        QuestionOut(
            id=q.id,
            type=q.type,
            type_label=TYPE_LABELS[q.type],
            stem=q.stem,
            explanation=q.explanation,
            default_points=float(q.default_points),
            difficulty=q.difficulty,
            tags=q.tags or [],
            subject_id=q.subject_id,
            shared=q.shared,
            status=q.status,
            origin=q.origin,
            settings=q.settings or {},
            options=[OptionOut(id=o.id, text=o.text, is_correct=o.is_correct) for o in q.options],
            owner_id=q.owner_id,
            owner_name=owners.get(q.owner_id, ""),
            editable=can_edit(ctx, q),
            used_in_exams=usage.get(q.id, 0),
            updated_at=q.updated_at,
        )
        for q in questions
    ]


async def search(
    db: AsyncSession,
    ctx: Context,
    *,
    q: str | None,
    type_: str | None,
    subject_id: uuid.UUID | None,
    tag: str | None,
    scope: str,
    include_archived: bool,
    page: int,
    page_size: int,
) -> tuple[list[Question], int]:
    stmt = visible_filter(ctx)
    if not include_archived:
        stmt = stmt.where(Question.status != "archived")
    if scope == "mine":
        stmt = stmt.where(Question.owner_id == ctx.user.id)
    elif scope == "shared":
        stmt = stmt.where(Question.owner_id != ctx.user.id)
    if q:
        stmt = stmt.where(Question.stem.ilike(f"%{q.strip()}%"))
    if type_:
        stmt = stmt.where(Question.type == type_)
    if subject_id:
        stmt = stmt.where(Question.subject_id == subject_id)
    if tag:
        stmt = stmt.where(Question.tags.any(tag.strip().lower()))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (
        await db.scalars(
            stmt.order_by(Question.updated_at.desc()).offset((page - 1) * page_size).limit(page_size)
        )
    ).all()
    return list(rows), total
