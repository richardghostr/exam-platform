from datetime import timedelta

from fastapi import APIRouter, Request, Response, status
from sqlalchemy import select

from app.core import redis as rl
from app.core.config import get_settings
from app.core.db import utcnow
from app.core.errors import AppError, Forbidden
from app.core.mail import send_mail
from app.core.security import hash_password, verify_password
from app.modules.audit.models import audit
from app.modules.iam import service
from app.modules.iam.deps import DB, CurrentContext, client_ip
from app.modules.iam.schemas import (
    ChangePasswordIn,
    ForgotPasswordIn,
    LoginIn,
    MeOut,
    OrganizationRef,
    ResetPasswordIn,
    SwitchOrgIn,
    UserOut,
)
from app.modules.organizations.models import Membership, Organization

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_cookies(response: Response, token: str, csrf: str) -> None:
    s = get_settings()
    max_age = s.session_absolute_hours * 3600
    response.set_cookie(s.session_cookie_name, token, max_age=max_age, httponly=True,
                        secure=s.cookie_secure, samesite="lax", path="/")
    # Lisible par le JavaScript (double soumission), sans valeur hors de la session.
    response.set_cookie(s.csrf_cookie_name, csrf, max_age=max_age, httponly=False,
                        secure=s.cookie_secure, samesite="lax", path="/")


def _clear_cookies(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(s.session_cookie_name, path="/")
    response.delete_cookie(s.csrf_cookie_name, path="/")


async def _me(db: DB, ctx_user, session) -> MeOut:
    rows = (await db.execute(
        select(Membership, Organization).join(Organization, Organization.id == Membership.organization_id)
        .where(Membership.user_id == ctx_user.id, Membership.status == "active",
               Organization.status == "active")
        .order_by(Organization.name)
    )).all()
    orgs = [OrganizationRef(id=o.id, name=o.name, slug=o.slug, role=m.role) for m, o in rows]
    active = next((o for o in orgs if o.id == session.organization_id), None)
    return MeOut(user=UserOut.model_validate(ctx_user), organizations=orgs,
                 active_organization=active, csrf_token=session.csrf_token)


@router.post("/login", response_model=MeOut)
async def login(body: LoginIn, request: Request, response: Response, db: DB):
    new = await service.login(db, body.email, body.password, ip=client_ip(request),
                              user_agent=request.headers.get("user-agent"))
    _set_cookies(response, new.token, new.session.csrf_token)
    return await _me(db, new.user, new.session)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(ctx: CurrentContext, response: Response, db: DB):
    await service.revoke_session(db, ctx.session)
    _clear_cookies(response)


@router.get("/me", response_model=MeOut)
async def me(ctx: CurrentContext, db: DB):
    return await _me(db, ctx.user, ctx.session)


@router.post("/switch-organization", response_model=MeOut)
async def switch_organization(body: SwitchOrgIn, ctx: CurrentContext, db: DB):
    membership = await db.scalar(select(Membership).where(
        Membership.user_id == ctx.user.id, Membership.organization_id == body.organization_id,
        Membership.status == "active"))
    if not membership:
        raise Forbidden("Vous n'êtes pas membre de cet établissement.")
    ctx.session.organization_id = body.organization_id
    return await _me(db, ctx.user, ctx.session)


@router.post("/password/forgot", status_code=status.HTTP_202_ACCEPTED)
async def forgot_password(body: ForgotPasswordIn, request: Request, db: DB):
    """Réponse identique que le compte existe ou non (pas d'énumération)."""
    await rl.hit(f"forgot:ip:{client_ip(request)}", limit=10, window_seconds=3600)
    user = await service.find_user_by_email(db, body.email)
    if user and user.status == "active":
        token = await service.issue_token(db, user.id, "password_reset", timedelta(hours=1))
        link = f"{get_settings().public_url}/reset-password?token={token}"
        await send_mail(user.email, "Réinitialisation de votre mot de passe ExamSafe",
                        f"Bonjour {user.first_name},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien "
                        f"(valable 1 heure) :\n{link}\n\nSi vous n'êtes pas à l'origine de cette demande, "
                        "ignorez ce message.")
        await audit(db, "auth.password_reset_requested", actor_id=user.id, ip=client_ip(request))
    return {"detail": "Si un compte existe pour cette adresse, un e-mail a été envoyé."}


@router.post("/password/reset", status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(body: ResetPasswordIn, request: Request, db: DB):
    await rl.hit(f"reset:ip:{client_ip(request)}", limit=20, window_seconds=3600)
    user = await service.consume_token(db, body.token, "password_reset")
    await service.set_password(db, user, body.password)
    await audit(db, "auth.password_reset", actor_id=user.id, ip=client_ip(request))


@router.post("/invitation/accept", status_code=status.HTTP_204_NO_CONTENT)
async def accept_invitation(body: ResetPasswordIn, request: Request, db: DB):
    await rl.hit(f"invite:ip:{client_ip(request)}", limit=20, window_seconds=3600)
    user = await service.consume_token(db, body.token, "invitation")
    await service.set_password(db, user, body.password)
    user.email_verified_at = user.email_verified_at or utcnow()
    await audit(db, "auth.invitation_accepted", actor_id=user.id, ip=client_ip(request))


@router.post("/password/change", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(body: ChangePasswordIn, ctx: CurrentContext, db: DB):
    ok, _ = verify_password(body.current_password, ctx.user.password_hash)
    if not ok:
        raise AppError("Mot de passe actuel incorrect.", code="invalid_password")
    service.ensure_password_ok(body.new_password, ctx.user.email)
    ctx.user.password_hash = hash_password(body.new_password)
    # Les autres appareils sont déconnectés ; la session courante reste valide.
    await service.revoke_all_sessions(db, ctx.user.id, except_id=ctx.session.id)
    await audit(db, "auth.password_changed", actor_id=ctx.user.id)
