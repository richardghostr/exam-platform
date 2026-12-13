"""Dépendances FastAPI : contexte authentifié, CSRF, contrôle des rôles."""

import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import Forbidden, NotAuthenticated
from app.core.security import tokens_equal
from app.modules.iam import service
from app.modules.iam.models import Session, User
from app.modules.organizations.models import Membership, Role

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

DB = Annotated[AsyncSession, Depends(get_db)]


@dataclass
class Context:
    """Qui fait la requête, et dans quel établissement. Toujours dérivé du serveur."""

    user: User
    session: Session
    organization_id: uuid.UUID | None
    role: str | None  # rôle dans l'établissement actif

    @property
    def is_platform_admin(self) -> bool:
        return self.user.is_platform_admin

    def require_org(self) -> uuid.UUID:
        if not self.organization_id or not self.role:
            raise Forbidden("Aucun établissement actif.", code="no_organization")
        return self.organization_id


def client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


async def get_context(request: Request, db: DB) -> Context:
    token = request.cookies.get(get_settings().session_cookie_name)
    if not token:
        raise NotAuthenticated("Authentification requise.")
    resolved = await service.resolve_session(db, token)
    if not resolved:
        raise NotAuthenticated("Session expirée. Veuillez vous reconnecter.", code="session_expired")
    session, user = resolved

    # CSRF : toute requête modifiante doit renvoyer le jeton de la session dans un en-tête.
    if request.method not in SAFE_METHODS:
        header = request.headers.get("x-csrf-token", "")
        if not header or not tokens_equal(header, session.csrf_token):
            raise Forbidden("Jeton CSRF manquant ou invalide.", code="csrf_failed")

    role = None
    if session.organization_id:
        membership = await db.scalar(select(Membership).where(
            Membership.organization_id == session.organization_id,
            Membership.user_id == user.id,
            Membership.status == "active",
        ))
        role = membership.role if membership else None
    return Context(user=user, session=session,
                   organization_id=session.organization_id if role else None, role=role)


CurrentContext = Annotated[Context, Depends(get_context)]


def require_roles(*roles: Role):
    allowed = {r.value for r in roles}

    async def _check(ctx: CurrentContext) -> Context:
        ctx.require_org()
        if ctx.role not in allowed:
            raise Forbidden("Action non autorisée pour votre rôle.")
        return ctx

    return Depends(_check)


async def _platform_admin(ctx: CurrentContext) -> Context:
    if not ctx.is_platform_admin:
        raise Forbidden("Réservé à l'administration de la plateforme.")
    return ctx


PlatformAdmin = Annotated[Context, Depends(_platform_admin)]
OrgAdmin = Annotated[Context, require_roles(Role.ORG_ADMIN)]
Staff = Annotated[Context, require_roles(Role.ORG_ADMIN, Role.TEACHER)]
Student = Annotated[Context, require_roles(Role.STUDENT)]
