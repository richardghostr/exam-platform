"""Signaux de surveillance → incidents → revue humaine.

Règles intangibles :
- un signal automatique n'est jamais une preuve ; aucune sanction n'est appliquée sans décision humaine ;
- seuls les capteurs activés par la politique de l'examen sont acceptés, et seulement après consentement ;
- les données sont purgées après la publication des résultats (30 jours par défaut), sauf incident confirmé.
"""

import uuid
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import new_id, utcnow
from app.core.errors import AppError, Conflict, NotFound
from app.modules.attempts.models import Attempt
from app.modules.attempts.service import ConsentRequired
from app.modules.audit.models import audit
from app.modules.exams import service as exams
from app.modules.exams.models import Exam
from app.modules.iam.deps import Context
from app.modules.iam.models import User
from app.modules.organizations.models import Organization
from app.modules.proctoring.models import Incident, IncidentDecision, ProctoringEvent
from app.modules.proctoring.schemas import (
    TYPE_LABELS,
    DecisionOut,
    EventOut,
    EventsAccepted,
    EventsIn,
    IncidentDetail,
    IncidentOut,
)

GROUP_GAP = timedelta(seconds=30)
LATE_EVENTS = timedelta(seconds=90)  # derniers signaux envoyés juste après la remise
DEFAULT_RETENTION_DAYS = 30

SOURCE = {
    "face_absent": "camera",
    "multiple_faces": "camera",
    "looking_away": "camera",
    "phone_detected": "camera",
    "speech_detected": "audio",
    "tab_hidden": "browser",
    "window_blur": "browser",
    "fullscreen_exit": "browser",
    "copy": "browser",
    "paste": "browser",
    "connection_lost": "network",
    "sensor_unavailable": "device",
}
POLICY_FLAG = {
    "camera": "camera",
    "audio": "microphone",
    "browser": "browser",
    "network": "enabled",
    "device": "enabled",
}

# Gravité indicative : (gravité de base, seuils en secondes cumulées vers medium puis high).
SEVERITY_RULES: dict[str, tuple[str, int | None, int | None]] = {
    "face_absent": ("low", 30, 120),
    "multiple_faces": ("medium", None, 30),
    "looking_away": ("info", 120, None),  # indice faible : reste « info » sous deux minutes cumulées
    "phone_detected": ("medium", None, 20),
    "speech_detected": ("low", 60, None),
    "tab_hidden": ("low", 30, 120),
    "window_blur": ("info", 30, 120),
    "fullscreen_exit": ("low", 60, None),
    "copy": ("low", None, None),
    "paste": ("low", None, None),
    "connection_lost": ("info", None, None),
    # Caméra ou micro demandé mais refusé ou en panne : la surveillance n'a pas pu avoir lieu.
    "sensor_unavailable": ("medium", None, None),
}
ORDER = ["info", "low", "medium", "high"]


def severity(event_type: str, total_seconds: int, event_count: int) -> str:
    """Gravité indicative d'un incident. Elle aide à trier les revues ; elle ne décide de rien."""
    base, to_medium, to_high = SEVERITY_RULES[event_type]
    level = ORDER.index(base)
    if to_medium is not None and total_seconds >= to_medium:
        level = max(level, ORDER.index("medium"))
    if to_high is not None and total_seconds >= to_high:
        level = max(level, ORDER.index("high"))
    if event_type in ("copy", "paste") and event_count >= 5:
        level = max(level, ORDER.index("medium"))
    return ORDER[level]


def allowed(policy: dict, event_type: str) -> bool:
    if not policy.get("enabled"):
        return False
    if event_type == "fullscreen_exit" and policy.get("fullscreen_required"):
        return True
    return bool(policy.get(POLICY_FLAG[SOURCE[event_type]]))


class CommentRequired(AppError):
    status = 422
    code = "comment_required"


# ---------------------------------------------------------------- étudiant


async def ingest(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, body: EventsIn) -> EventsAccepted:
    attempt = await db.scalar(
        select(Attempt).where(
            Attempt.id == attempt_id,
            Attempt.user_id == ctx.user.id,
            Attempt.organization_id == ctx.require_org(),
        )
    )
    if not attempt:
        raise NotFound("Tentative introuvable.")
    now = utcnow()
    if attempt.status != "in_progress" and not (
        attempt.submitted_at and now - attempt.submitted_at <= LATE_EVENTS
    ):
        raise Conflict("Cette copie est remise : la surveillance est terminée.", code="attempt_closed")
    exam = await db.get(Exam, attempt.exam_id)
    policy = exam.proctoring_policy or {}
    if not policy.get("enabled"):
        return EventsAccepted(accepted=0, duplicates=0, ignored=len(body.events))
    if not attempt.proctoring_consent_at:
        raise ConsentRequired("Le consentement à la surveillance n'a pas été donné.")

    accepted = duplicates = ignored = 0
    window_start = attempt.started_at - timedelta(seconds=5)
    window_end = now + timedelta(seconds=5)
    for ev in sorted(body.events, key=lambda e: e.started_at):
        # Horodatage du navigateur borné à la tentative : ni avant le début, ni dans le futur.
        started = min(max(ev.started_at, window_start), window_end)
        ended = min(max(ev.ended_at, started), window_end)
        if not allowed(policy, ev.type):
            ignored += 1
            continue
        stmt = (
            insert(ProctoringEvent)
            .values(
                id=new_id(),
                organization_id=attempt.organization_id,
                attempt_id=attempt.id,
                client_id=ev.client_id,
                type=ev.type,
                source=SOURCE[ev.type],
                started_at=started,
                ended_at=ended,
                confidence=Decimal(str(round(ev.confidence, 3))),
                metrics=ev.metrics,
            )
            .on_conflict_do_nothing(index_elements=["attempt_id", "client_id"])
            .returning(ProctoringEvent.id)
        )
        event_id = await db.scalar(stmt)
        if not event_id:
            duplicates += 1
            continue
        accepted += 1
        await _attach(db, attempt, event_id, ev.type, started, ended, ev.confidence)
    # Import local : lockdown dépend de proctoring.
    from app.modules.lockdown.service import enforce_exit_limit

    exits, closed = await enforce_exit_limit(db, attempt, exam)
    return EventsAccepted(
        accepted=accepted,
        duplicates=duplicates,
        ignored=ignored,
        exits=exits,
        max_exits=policy.get("max_exits"),
        attempt_closed=closed,
    )


async def _attach(
    db: AsyncSession,
    attempt: Attempt,
    event_id: uuid.UUID,
    event_type: str,
    started,
    ended,
    confidence: float,
) -> None:
    """Rattache l'événement à l'incident ouvert du même type s'il est proche (< 30 s), sinon en crée un."""
    incident = await db.scalar(
        select(Incident)
        .where(
            Incident.attempt_id == attempt.id,
            Incident.type == event_type,
            Incident.status.in_(("open", "under_review")),
            Incident.last_at >= started - GROUP_GAP,
        )
        .order_by(Incident.last_at.desc())
        .limit(1)
        .with_for_update()
    )
    duration = max(0, int((ended - started).total_seconds()))
    if incident is None:
        incident = Incident(
            id=new_id(),
            organization_id=attempt.organization_id,
            attempt_id=attempt.id,
            type=event_type,
            severity="info",
            confidence=Decimal(0),
            first_at=started,
            last_at=ended,
            total_seconds=0,
            event_count=0,
            status="open",
        )
        db.add(incident)
    incident.first_at = min(incident.first_at, started)
    incident.last_at = max(incident.last_at, ended)
    incident.total_seconds += duration
    incident.event_count += 1
    incident.confidence = max(Decimal(incident.confidence), Decimal(str(round(confidence, 3))))
    incident.severity = severity(event_type, incident.total_seconds, incident.event_count)
    await db.flush()
    await db.execute(
        ProctoringEvent.__table__.update()
        .where(ProctoringEvent.id == event_id)
        .values(incident_id=incident.id)
    )


# ---------------------------------------------------------------- enseignant


async def _names(db: AsyncSession, user_ids) -> dict[uuid.UUID, str]:
    ids = set(user_ids)
    if not ids:
        return {}
    return {u.id: u.full_name for u in (await db.scalars(select(User).where(User.id.in_(ids)))).all()}


async def _to_out(db: AsyncSession, incidents: list[Incident]) -> list[IncidentOut]:
    if not incidents:
        return []
    attempts = {
        a.id: a
        for a in (
            await db.scalars(select(Attempt).where(Attempt.id.in_({i.attempt_id for i in incidents})))
        ).all()
    }
    decisions: dict[uuid.UUID, list[IncidentDecision]] = {}
    for d in (
        await db.scalars(
            select(IncidentDecision)
            .where(IncidentDecision.incident_id.in_([i.id for i in incidents]))
            .order_by(IncidentDecision.created_at)
        )
    ).all():
        decisions.setdefault(d.incident_id, []).append(d)
    names = await _names(
        db, [a.user_id for a in attempts.values()] + [d.decided_by for ds in decisions.values() for d in ds]
    )
    return [
        IncidentOut(
            id=i.id,
            attempt_id=i.attempt_id,
            student_name=names.get(attempts[i.attempt_id].user_id, ""),
            type=i.type,
            type_label=TYPE_LABELS[i.type],
            severity=i.severity,
            confidence=float(i.confidence),
            first_at=i.first_at,
            last_at=i.last_at,
            total_seconds=i.total_seconds,
            event_count=i.event_count,
            status=i.status,
            summary=i.summary,
            decisions=[
                DecisionOut(
                    decision=d.decision,
                    comment=d.comment,
                    decided_by_name=names.get(d.decided_by, ""),
                    created_at=d.created_at,
                )
                for d in decisions.get(i.id, [])
            ],
        )
        for i in incidents
    ]


async def exam_incidents(
    db: AsyncSession, ctx: Context, exam_id: uuid.UUID, status: str | None
) -> list[IncidentOut]:
    exam = await exams.get_exam(db, ctx, exam_id)
    stmt = select(Incident).join(Attempt, Attempt.id == Incident.attempt_id).where(Attempt.exam_id == exam.id)
    if status:
        stmt = stmt.where(Incident.status == status)
    rows = (await db.scalars(stmt.order_by(Incident.first_at))).all()
    return await _to_out(db, list(rows))


async def _incident(
    db: AsyncSession, ctx: Context, incident_id: uuid.UUID, *, lock: bool = False
) -> Incident:
    stmt = select(Incident).where(Incident.id == incident_id, Incident.organization_id == ctx.require_org())
    if lock:
        stmt = stmt.with_for_update()
    incident = await db.scalar(stmt)
    if not incident:
        raise NotFound("Incident introuvable.")
    attempt = await db.get(Attempt, incident.attempt_id)
    await exams.get_exam(db, ctx, attempt.exam_id)  # enseignant de l'examen ou administrateur uniquement
    return incident


async def detail(db: AsyncSession, ctx: Context, incident_id: uuid.UUID) -> IncidentDetail:
    incident = await _incident(db, ctx, incident_id)
    events = (
        await db.scalars(
            select(ProctoringEvent)
            .where(ProctoringEvent.incident_id == incident.id)
            .order_by(ProctoringEvent.started_at)
        )
    ).all()
    # Chaque consultation des signaux d'un étudiant est journalisée.
    await audit(
        db,
        "incident.viewed",
        actor_id=ctx.user.id,
        organization_id=incident.organization_id,
        entity_type="incident",
        entity_id=incident.id,
    )
    out = (await _to_out(db, [incident]))[0]
    return IncidentDetail(
        **out.model_dump(),
        events=[
            EventOut(
                type=e.type,
                started_at=e.started_at,
                ended_at=e.ended_at,
                confidence=float(e.confidence),
                metrics=e.metrics,
            )
            for e in events
        ],
    )


async def decide(
    db: AsyncSession, ctx: Context, incident_id: uuid.UUID, decision: str, comment: str | None
) -> None:
    incident = await _incident(db, ctx, incident_id, lock=True)
    comment = (comment or "").strip() or None
    if decision.startswith("confirmed") and not comment:
        raise CommentRequired("Une confirmation doit être motivée : décrivez ce que vous avez constaté.")
    db.add(
        IncidentDecision(incident_id=incident.id, decided_by=ctx.user.id, decision=decision, comment=comment)
    )
    previous = incident.status
    incident.status = decision
    await audit(
        db,
        "incident.decided",
        actor_id=ctx.user.id,
        organization_id=incident.organization_id,
        entity_type="incident",
        entity_id=incident.id,
        previous=previous,
        decision=decision,
    )


async def open_counts(db: AsyncSession, attempt_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not attempt_ids:
        return {}
    rows = await db.execute(
        select(Incident.attempt_id, func.count())
        .where(Incident.attempt_id.in_(attempt_ids), Incident.status.in_(("open", "under_review")))
        .group_by(Incident.attempt_id)
    )
    return dict(rows.all())


# ---------------------------------------------------------------- conservation


async def purge(db: AsyncSession) -> int:
    """Supprime les signaux et incidents non confirmés une fois le délai de conservation écoulé
    après la publication des résultats. Les incidents confirmés sont gardés (durée du recours)."""
    now = utcnow()
    removed = 0
    for org in (await db.scalars(select(Organization))).all():
        days = int((org.settings or {}).get("proctoring_retention_days", DEFAULT_RETENTION_DAYS))
        expired = (
            select(Attempt.id)
            .join(Exam, Exam.id == Attempt.exam_id)
            .where(
                Exam.organization_id == org.id,
                Exam.results_published_at.is_not(None),
                Exam.results_published_at < now - timedelta(days=days),
            )
        )
        kept = select(Incident.id).where(Incident.status.in_(("confirmed_minor", "confirmed_major")))
        events = await db.execute(
            delete(ProctoringEvent).where(
                ProctoringEvent.attempt_id.in_(expired),
                ProctoringEvent.incident_id.is_(None) | ProctoringEvent.incident_id.not_in(kept),
            )
        )
        incidents = await db.execute(
            delete(Incident).where(
                Incident.attempt_id.in_(expired),
                Incident.status.not_in(("confirmed_minor", "confirmed_major")),
            )
        )
        count = (events.rowcount or 0) + (incidents.rowcount or 0)
        if count:
            await audit(db, "proctoring.purged", organization_id=org.id, removed=count, retention_days=days)
        removed += count
    return removed
