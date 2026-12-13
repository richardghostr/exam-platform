"""Règles d'authentification : connexion, sessions, mots de passe, jetons à usage unique."""

import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import redis as rl
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, NotAuthenticated
from app.core.security import hash_password, hash_token, new_token, password_problems, verify_password
from app.modules.audit.models import audit
from app.modules.iam.models import AuthToken, Session, User
from app.modules.organizations.models import Membership

INVALID_CREDENTIALS = "Adresse e-mail ou mot de passe incorrect."


@dataclass
class NewSession:
    token: str
    session: Session
    user: User


async def find_user_by_email(db: AsyncSession, email: str) -> User | None:
    return await db.scalar(
        select(User).where(func.lower(User.email) == email.strip().lower(), User.deleted_at.is_(None))
    )


async def default_organization_id(db: AsyncSession, user_id: uuid.UUID) -> uuid.UUID | None:
    return await db.scalar(
        select(Membership.organization_id)
        .where(Membership.user_id == user_id, Membership.status == "active")
        .order_by(Membership.created_at)
        .limit(1)
    )


async def login(db: AsyncSession, email: str, password: str, *, ip: str | None, user_agent: str | None
                ) -> NewSession:
    s = get_settings()
    email_key = email.strip().lower()
    # Seuls les ÉCHECS sont comptés : une classe entière se connecte souvent depuis la même IP
    # (réseau de l'établissement) au début d'un examen, ce qui ne doit pas déclencher de blocage.
    ip_key, acct_key = f"login:ip:{ip}", f"login:acct:{email_key}"
    await rl.check(ip_key, limit=s.login_max_attempts * 5)
    await rl.check(acct_key, limit=s.login_max_attempts)

    user = await find_user_by_email(db, email_key)
    ok, needs_rehash = verify_password(password, user.password_hash if user else None)
    if not user or not ok or user.status != "active":
        await audit(db, "auth.login_failed", actor_id=user.id if user else None, ip=ip, email=email_key)
        await db.commit()  # la trace d'échec doit survivre au rollback déclenché par l'exception
        await rl.hit(ip_key, limit=10**9, window_seconds=s.login_window_seconds)
        await rl.hit(acct_key, limit=10**9, window_seconds=s.login_window_seconds)
        raise NotAuthenticated(INVALID_CREDENTIALS, code="invalid_credentials")

    if needs_rehash:
        user.password_hash = hash_password(password)
    user.last_login_at = utcnow()
    await rl.reset(acct_key)

    new = await create_session(db, user, ip=ip, user_agent=user_agent)
    await audit(db, "auth.login", actor_id=user.id, organization_id=new.session.organization_id, ip=ip)
    return new


async def create_session(db: AsyncSession, user: User, *, ip: str | None, user_agent: str | None
                         ) -> NewSession:
    s = get_settings()
    token = new_token()
    session = Session(
        user_id=user.id,
        token_hash=hash_token(token),
        csrf_token=new_token(),
        organization_id=await default_organization_id(db, user.id),
        ip=ip,
        user_agent=(user_agent or "")[:400],
        expires_at=utcnow() + timedelta(hours=s.session_absolute_hours),
    )
    db.add(session)
    await db.flush()
    return NewSession(token=token, session=session, user=user)


async def resolve_session(db: AsyncSession, token: str) -> tuple[Session, User] | None:
    s = get_settings()
    row = (await db.execute(
        select(Session, User).join(User, User.id == Session.user_id)
        .where(Session.token_hash == hash_token(token))
    )).first()
    if not row:
        return None
    session, user = row
    now = utcnow()
    idle_limit = session.last_seen_at + timedelta(minutes=s.session_idle_minutes)
    if (session.revoked_at or session.expires_at <= now or idle_limit <= now
            or user.status != "active" or user.deleted_at):
        return None
    # Mise à jour de l'activité au plus une fois par minute (évite une écriture par requête).
    if now - session.last_seen_at > timedelta(minutes=1):
        session.last_seen_at = now
    return session, user


async def revoke_session(db: AsyncSession, session: Session) -> None:
    session.revoked_at = utcnow()


async def revoke_all_sessions(db: AsyncSession, user_id: uuid.UUID, *, except_id: uuid.UUID | None = None
                              ) -> None:
    stmt = update(Session).where(Session.user_id == user_id, Session.revoked_at.is_(None))
    if except_id:
        stmt = stmt.where(Session.id != except_id)
    await db.execute(stmt.values(revoked_at=utcnow()))


def ensure_password_ok(password: str, email: str | None = None) -> None:
    problems = password_problems(password, min_length=get_settings().password_min_length, email=email)
    if problems:
        raise AppError(" ".join(problems), code="weak_password", extra={"problems": problems})


async def issue_token(db: AsyncSession, user_id: uuid.UUID, purpose: str, ttl: timedelta) -> str:
    # Un seul jeton valide par usage et par utilisateur.
    await db.execute(
        update(AuthToken)
        .where(AuthToken.user_id == user_id, AuthToken.purpose == purpose, AuthToken.used_at.is_(None))
        .values(used_at=utcnow())
    )
    token = new_token()
    db.add(AuthToken(user_id=user_id, purpose=purpose, token_hash=hash_token(token),
                     expires_at=utcnow() + ttl))
    return token


async def consume_token(db: AsyncSession, token: str, purpose: str) -> User:
    row = (await db.execute(
        select(AuthToken, User).join(User, User.id == AuthToken.user_id)
        .where(AuthToken.token_hash == hash_token(token), AuthToken.purpose == purpose)
        .with_for_update(of=AuthToken)
    )).first()
    if not row or row[0].used_at or row[0].expires_at <= utcnow() or row[1].deleted_at:
        raise AppError("Lien invalide ou expiré.", code="invalid_token")
    auth_token, user = row
    auth_token.used_at = utcnow()
    return user


async def set_password(db: AsyncSession, user: User, password: str) -> None:
    ensure_password_ok(password, user.email)
    user.password_hash = hash_password(password)
    await revoke_all_sessions(db, user.id)
