"""Mode examen sécurisé côté serveur : sortie par code, limite de sorties, tentatives accordées.

Tout ce qui décide est ici, jamais dans le navigateur :
- le code de sortie est tiré au hasard par le serveur, remis à l'enseignant une seule fois, conservé
  sous forme d'empreinte salée ; il est lié à une tentative, expire, ne sert qu'une fois et se bloque
  après `MAX_FAILURES` erreurs ;
- la clôture passe par `attempts.finalize`, sous verrou de ligne : les réponses enregistrées sont
  conservées, et un double envoi ou un appel concurrent ne clôt jamais deux fois ;
- une sortie (onglet masqué, plein écran quitté) n'est pas une fraude : elle est comptée, et seule la
  règle choisie par l'enseignant décide d'une remise automatique.
"""

import hashlib
import re
import secrets
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import SessionLocal, utcnow
from app.core.errors import AppError, Conflict, NotFound
from app.core.redis import hit
from app.modules.attempts import service as attempts
from app.modules.attempts.models import Attempt
from app.modules.audit.models import audit
from app.modules.exams import service as exams
from app.modules.exams.models import Exam
from app.modules.iam.deps import Context
from app.modules.lockdown.models import AttemptGrant, ExitCode
from app.modules.lockdown.schemas import ExitCodeOut, ExitOut, GrantOut
from app.modules.proctoring.models import ProctoringEvent

ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"  # ni 0/O ni 1/I : se dicte sans ambiguïté
CODE_LENGTH = 8  # 32^8 ≈ 10^12 combinaisons
VALIDITY = timedelta(minutes=15)
MAX_FAILURES = 5  # par code
RATE_LIMIT = 10  # saisies par tentative et par quart d'heure, tous codes confondus
EXIT_TYPES = ("tab_hidden", "fullscreen_exit")
SAME_EXIT = timedelta(seconds=2)  # un changement d'onglet en plein écran émet deux signaux : une seule sortie


class InvalidExitCode(AppError):
    status = 422
    code = "invalid_exit_code"


def _normalize(raw: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", raw.upper())


def _digest(salt: str, code: str) -> str:
    return hashlib.sha256(f"{salt}:{code}".encode()).hexdigest()


def _secure(exam: Exam) -> dict:
    return exam.proctoring_policy or {}


# ---------------------------------------------------------------- enseignant


async def issue_code(db: AsyncSession, ctx: Context, attempt_id: uuid.UUID) -> ExitCodeOut:
    attempt, exam = await attempts._staff_attempt(db, ctx, attempt_id, lock=True)
    if not _secure(exam).get("exit_code_required"):
        raise Conflict("Cet examen n'utilise pas la sortie par code.")
    if attempt.status != "in_progress":
        raise Conflict("Cette copie est déjà remise.", code="attempt_closed")
    now = utcnow()
    # Renouveler révoque le code précédent : un seul code valable à la fois.
    await db.execute(
        update(ExitCode)
        .where(ExitCode.attempt_id == attempt.id, ExitCode.used_at.is_(None), ExitCode.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    code = "".join(secrets.choice(ALPHABET) for _ in range(CODE_LENGTH))
    salt = secrets.token_hex(16)
    row = ExitCode(
        organization_id=attempt.organization_id,
        attempt_id=attempt.id,
        salt=salt,
        code_hash=_digest(salt, code),
        created_by=ctx.user.id,
        expires_at=now + VALIDITY,
        failed_attempts=0,
    )
    db.add(row)
    await db.flush()
    await audit(
        db,
        "attempt.exit_code_issued",
        actor_id=ctx.user.id,
        organization_id=attempt.organization_id,
        entity_type="attempt",
        entity_id=attempt.id,
        expires_at=row.expires_at.isoformat(),
    )  # jamais le code lui-même
    return ExitCodeOut(code=f"{code[:4]}-{code[4:]}", expires_at=row.expires_at)


async def grant_attempt(
    db: AsyncSession, ctx: Context, exam_id: uuid.UUID, user_id: uuid.UUID, reason: str
) -> GrantOut:
    exam = await exams.get_exam(db, ctx, exam_id)  # propriétaire de l'examen ou administrateur
    has_attempt = await db.scalar(
        select(func.count())
        .select_from(Attempt)
        .where(Attempt.exam_id == exam.id, Attempt.user_id == user_id)
    )
    if not has_attempt and not await exams.is_assigned(db, exam.id, user_id):
        raise NotFound("Étudiant introuvable pour cet examen.")
    db.add(
        AttemptGrant(
            organization_id=exam.organization_id,
            exam_id=exam.id,
            user_id=user_id,
            granted_by=ctx.user.id,
            reason=reason.strip(),
        )
    )
    await db.flush()
    await audit(
        db,
        "attempt.extra_granted",
        actor_id=ctx.user.id,
        organization_id=exam.organization_id,
        entity_type="exam",
        entity_id=exam.id,
        student_id=str(user_id),
        reason=reason.strip(),
    )
    extra = (await attempts.extra_attempts(db, exam.id, [user_id])).get(user_id, 0)
    return GrantOut(extra_attempts=extra)


async def failures(db: AsyncSession, attempt_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    """Saisies de code erronées, par tentative (affichées à l'enseignant)."""
    if not attempt_ids:
        return {}
    rows = await db.execute(
        select(ExitCode.attempt_id, func.sum(ExitCode.failed_attempts))
        .where(ExitCode.attempt_id.in_(attempt_ids))
        .group_by(ExitCode.attempt_id)
    )
    return {a: int(n or 0) for a, n in rows.all()}


# ---------------------------------------------------------------- étudiant


async def _record_failure(
    attempt: Attempt, user_id: uuid.UUID, code_id: uuid.UUID | None, why: str, ip
) -> int:
    """Consigne l'échec dans une transaction à part : la requête, elle, sera annulée par l'erreur."""
    remaining = 0
    async with SessionLocal() as other, other.begin():
        if code_id is not None:
            row = await other.get(ExitCode, code_id, with_for_update=True)
            row.failed_attempts += 1
            if row.failed_attempts >= MAX_FAILURES:
                row.revoked_at = utcnow()
            remaining = max(0, MAX_FAILURES - row.failed_attempts)
        await audit(
            other,
            "attempt.exit_code_failed",
            actor_id=user_id,
            organization_id=attempt.organization_id,
            entity_type="attempt",
            entity_id=attempt.id,
            ip=ip,
            reason=why,
        )
    return remaining


async def exit_with_code(
    db: AsyncSession, ctx: Context, attempt_id: uuid.UUID, raw_code: str, ip: str | None
) -> ExitOut:
    attempt = await attempts._own_attempt(db, ctx, attempt_id, lock=True)
    if attempt.status != "in_progress":
        raise Conflict("Cette copie est déjà remise.", code="attempt_closed")
    exam = await db.get(Exam, attempt.exam_id)
    if not _secure(exam).get("exit_code_required"):
        raise Conflict("Cet examen n'utilise pas la sortie par code : remettez votre copie.")
    await hit(f"exit:{attempt.id}", limit=RATE_LIMIT, window_seconds=900)

    code = _normalize(raw_code)
    now = utcnow()
    codes = (await db.scalars(select(ExitCode).where(ExitCode.attempt_id == attempt.id))).all()
    match = next((c for c in codes if secrets.compare_digest(_digest(c.salt, code), c.code_hash)), None)
    active = next((c for c in codes if c.used_at is None and c.revoked_at is None), None)

    problem = None
    if match is None:
        problem = "Code incorrect."
    elif match.used_at is not None:
        problem = "Ce code a déjà été utilisé."
    elif match.revoked_at is not None:
        problem = (
            "Ce code est désactivé après trop d'essais erronés : demandez-en un nouveau."
            if match.failed_attempts >= MAX_FAILURES
            else "Ce code a été remplacé par un plus récent : demandez le nouveau code."
        )
    elif match.expires_at <= now:
        problem = "Ce code a expiré : demandez-en un nouveau à votre enseignant."
    if problem:
        # Seul un code faux use le code actif : un code périmé saisi par erreur ne pénalise pas l'étudiant.
        penalize = active.id if (match is None and active is not None) else None
        remaining = await _record_failure(attempt, ctx.user.id, penalize, problem, ip)
        extra = {"remaining_tries": remaining} if penalize else {}
        if penalize and remaining == 0:
            problem = "Code incorrect. Trop d'essais : ce code est désactivé, demandez-en un nouveau."
        raise InvalidExitCode(problem, extra=extra)

    match.used_at = now
    await attempts.finalize(db, attempt, reason="exit_code")
    await audit(
        db,
        "attempt.exit_authorized",
        actor_id=ctx.user.id,
        organization_id=attempt.organization_id,
        entity_type="attempt",
        entity_id=attempt.id,
        ip=ip,
        code_issued_by=str(match.created_by),
    )
    return ExitOut(status=attempt.status, submit_reason=attempt.submit_reason or "exit_code")


# ---------------------------------------------------------------- sorties tolérées


async def count_exits(db: AsyncSession, attempt_id: uuid.UUID) -> int:
    """Nombre de sorties : signaux d'onglet et de plein écran fusionnés quand ils se recouvrent."""
    rows = (
        await db.execute(
            select(ProctoringEvent.started_at, ProctoringEvent.ended_at)
            .where(ProctoringEvent.attempt_id == attempt_id, ProctoringEvent.type.in_(EXIT_TYPES))
            .order_by(ProctoringEvent.started_at)
        )
    ).all()
    exits = 0
    end = None
    for started, ended in rows:
        if end is None or started > end + SAME_EXIT:
            exits += 1
            end = ended
        else:
            end = max(end, ended)
    return exits


async def enforce_exit_limit(db: AsyncSession, attempt: Attempt, exam: Exam) -> tuple[int | None, bool]:
    """Après de nouveaux signaux : (sorties comptées, copie remise d'office). Rien si pas de limite."""
    policy = _secure(exam)
    limit = policy.get("max_exits")
    if limit is None:
        return None, False
    exits = await count_exits(db, attempt.id)
    if exits <= limit or policy.get("exits_action") != "submit" or attempt.status != "in_progress":
        return exits, False
    locked = await db.scalar(
        select(Attempt)
        .where(Attempt.id == attempt.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked.status != "in_progress":
        return exits, False
    await attempts.finalize(db, locked, reason="exit_limit")
    await audit(
        db,
        "attempt.exit_limit_reached",
        organization_id=locked.organization_id,
        entity_type="attempt",
        entity_id=locked.id,
        exits=exits,
        limit=limit,
    )
    return exits, True
