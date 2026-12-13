"""Tâches d'IA : suggestion de note et génération de questions, avec garde-fous et traçabilité.

Garanties :
- l'IA n'est utilisable que si le serveur a un fournisseur configuré **et** que l'établissement l'a activée ;
- aucune donnée nominative n'est envoyée (ni nom, ni e-mail, ni identifiant d'élève) ;
- une suggestion de note ne modifie jamais la note : seul l'enseignant valide ;
- chaque appel, réussi ou non, est journalisé (`ai_jobs`) et plafonné par utilisateur.
"""

import uuid
from datetime import timedelta
from decimal import Decimal

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import SessionLocal, new_id, utcnow
from app.core.errors import Conflict, NotFound
from app.core.redis import hit
from app.modules.ai import grading as grading_task
from app.modules.ai import questions as questions_task
from app.modules.ai.models import AIJob
from app.modules.ai.provider import AIFailed, AIUnavailable, Usage, configured, get_provider
from app.modules.ai.schemas import GenerateQuestionsIn, GenerateQuestionsOut, OrgSettingsIn, OrgSettingsOut
from app.modules.attempts import service as attempts
from app.modules.attempts.models import Answer, AnswerGrade
from app.modules.audit.models import audit
from app.modules.iam.deps import Context
from app.modules.organizations.models import Organization
from app.modules.proctoring.service import DEFAULT_RETENTION_DAYS
from app.modules.questions import service as questions
from app.modules.questions.schemas import QuestionIn

GRADABLE = ("essay", "short_answer")


# ---------------------------------------------------------------- réglages de l'établissement


async def org_settings(db: AsyncSession, ctx: Context) -> OrgSettingsOut:
    org = await db.get(Organization, ctx.require_org())
    s = org.settings or {}
    return OrgSettingsOut(
        ai_enabled=bool(s.get("ai_enabled")),
        ai_provider=configured(),
        proctoring_retention_days=int(s.get("proctoring_retention_days", DEFAULT_RETENTION_DAYS)),
    )


async def update_org_settings(db: AsyncSession, ctx: Context, data: OrgSettingsIn) -> OrgSettingsOut:
    org = await db.get(Organization, ctx.require_org(), with_for_update=True)
    before = dict(org.settings or {})
    org.settings = {**before, **data.model_dump()}
    await audit(
        db,
        "organization.settings_updated",
        actor_id=ctx.user.id,
        organization_id=org.id,
        entity_type="organization",
        entity_id=org.id,
        before={k: before.get(k) for k in data.model_dump()},
        after=data.model_dump(),
    )
    return await org_settings(db, ctx)


async def _require_ai(db: AsyncSession, ctx: Context) -> None:
    if not configured():
        raise AIUnavailable("L'IA n'est pas configurée sur ce serveur.")
    org = await db.get(Organization, ctx.require_org())
    if not (org.settings or {}).get("ai_enabled"):
        raise AIUnavailable("L'IA n'est pas activée pour votre établissement (réglage de l'administration).")
    await hit(f"ai:{ctx.user.id}", limit=get_settings().ai_calls_per_hour, window_seconds=3600)


async def _log(
    db: AsyncSession | None,
    ctx: Context,
    kind: str,
    usage: Usage | None,
    *,
    entity_id=None,
    error: str | None = None,
) -> None:
    job = AIJob(
        organization_id=ctx.require_org(),
        created_by=ctx.user.id,
        kind=kind,
        status="failed" if error else "succeeded",
        provider=usage.provider if usage else (configured() or "disabled"),
        model=usage.model if usage else "",
        input_tokens=usage.input_tokens if usage else 0,
        output_tokens=usage.output_tokens if usage else 0,
        entity_id=entity_id,
        error=error,
    )
    if db is not None:
        db.add(job)
        return
    # Échec : la transaction de la requête sera annulée, le journal s'écrit à part.
    async with SessionLocal() as other, other.begin():
        other.add(job)


async def _generate(ctx: Context, kind: str, *, system: str, user: str, schema, max_tokens: int, entity_id):
    try:
        return await get_provider().generate(system=system, user=user, schema=schema, max_tokens=max_tokens)
    except AIFailed as e:
        u = e.extra.pop("usage", None)  # pour le journal seulement, pas pour le navigateur
        await _log(None, ctx, kind, Usage(**u) if u else None, entity_id=entity_id, error=str(e))
        raise


async def usage(db: AsyncSession, ctx: Context, days: int = 30) -> dict:
    since = utcnow() - timedelta(days=days)
    where = (AIJob.organization_id == ctx.require_org(), AIJob.created_at >= since)
    row = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(AIJob.status == "failed"),
                func.coalesce(func.sum(AIJob.input_tokens), 0),
                func.coalesce(func.sum(AIJob.output_tokens), 0),
            ).where(*where)
        )
    ).one()
    kinds = dict(
        (await db.execute(select(AIJob.kind, func.count()).where(*where).group_by(AIJob.kind))).all()
    )
    return {
        "since": since,
        "calls": row[0],
        "failed": row[1],
        "input_tokens": row[2],
        "output_tokens": row[3],
        "by_kind": kinds,
    }


# ---------------------------------------------------------------- suggestion de note


def _item(version, question_id: uuid.UUID) -> dict:
    for s in version.content["sections"]:
        for i in s["items"]:
            if i["question_id"] == str(question_id):
                return i
    raise NotFound("Question introuvable dans cette copie.")


async def suggest_grade(
    db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, question_id: uuid.UUID
) -> None:
    attempt, _exam = await attempts._staff_attempt(db, ctx, attempt_id)  # enseignant de l'examen ou admin
    if attempt.status == "in_progress":
        raise Conflict("Cette copie n'a pas encore été remise.")
    version = await attempts._version(db, attempt)
    item = _item(version, question_id)
    if item["type"] not in GRADABLE:
        raise Conflict("La suggestion de note concerne les réponses rédigées (rédaction, réponse courte).")
    answer = await db.scalar(
        select(Answer).where(Answer.attempt_id == attempt.id, Answer.question_id == question_id)
    )
    text = ((answer.response or {}).get("text") or "").strip() if answer else ""
    if not text:
        raise Conflict("La réponse est vide : il n'y a rien à évaluer.")
    await _require_ai(db, ctx)

    key = version.answer_key[str(question_id)]
    max_points = float(key["points"])
    prompt = grading_task.build_prompt(stem=item["stem"], points=max_points, response_text=text, key=key)
    result, use = await _generate(
        ctx,
        "grading_suggestion",
        system=grading_task.SYSTEM,
        user=prompt,
        schema=grading_task.GradingSuggestion,
        max_tokens=8000,
        entity_id=attempt.id,
    )
    points = grading_task.round_quarter(result.points)
    if not 0 <= points <= max_points:
        await _log(None, ctx, "grading_suggestion", use, entity_id=attempt.id, error="note hors barème")
        raise AIFailed("La note proposée par l'IA sort du barème : suggestion écartée.")
    db.add(
        AnswerGrade(
            answer_id=answer.id,
            source="ai_suggestion",
            points=Decimal(str(points)),
            max_points=Decimal(str(max_points)),
            feedback=result.commentaire_eleve.strip() or None,
            details={
                "justification": result.justification,
                "criteria": [c.model_dump() for c in result.criteres],
                "confidence": result.confiance,
                "suspicious_instructions": result.consignes_suspectes,
                "provider": use.provider,
                "model": use.model,
            },
            grader_id=ctx.user.id,  # qui a demandé la suggestion
        )
    )
    await _log(db, ctx, "grading_suggestion", use, entity_id=attempt.id)
    await audit(
        db,
        "ai.grade_suggested",
        actor_id=ctx.user.id,
        organization_id=attempt.organization_id,
        entity_type="attempt",
        entity_id=attempt.id,
        question_id=str(question_id),
        points=str(points),
    )


# ---------------------------------------------------------------- génération de questions


async def generate_questions(
    db: AsyncSession, ctx: Context, data: GenerateQuestionsIn
) -> GenerateQuestionsOut:
    await _require_ai(db, ctx)
    if data.subject_id:
        await questions._check_subject(db, ctx.require_org(), data.subject_id)
    types = sorted(set(data.types))
    prompt = questions_task.build_prompt(
        topic=data.topic.strip(),
        level=data.level,
        types=types,
        count=data.count,
        source=(data.source_text or "").strip() or None,
    )
    batch = new_id()
    result, use = await _generate(
        ctx,
        "question_generation",
        system=questions_task.SYSTEM,
        user=prompt,
        schema=questions_task.GeneratedQuestions,
        max_tokens=16000,
        entity_id=batch,
    )
    created: list[uuid.UUID] = []
    rejected: list[str] = []
    for n, q in enumerate(result.questions[: data.count], start=1):
        if questions_task.TYPES[q.type] not in types:
            rejected.append(f"Question {n} : type non demandé.")
            continue
        try:
            payload = QuestionIn.model_validate(
                questions_task.to_question_in(
                    q, points=float(data.points), subject_id=data.subject_id, tags=["ia"]
                )
            )
        except ValidationError as e:
            reason = e.errors()[0]["msg"].removeprefix("Value error, ")
            rejected.append(f"Question {n} : {reason}")
            continue
        question = await questions.create(db, ctx, payload, origin="ai")
        created.append(question.id)
    await _log(db, ctx, "question_generation", use, entity_id=created[0] if created else None)
    await audit(
        db,
        "ai.questions_generated",
        actor_id=ctx.user.id,
        organization_id=ctx.require_org(),
        entity_type="question",
        created=len(created),
        rejected=len(rejected),
    )
    return GenerateQuestionsOut(created=created, rejected=rejected)
