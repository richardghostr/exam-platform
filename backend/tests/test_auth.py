import bcrypt
from sqlalchemy import select

from app.core import mail
from app.core.db import SessionLocal
from app.modules.audit.models import AuditLog
from app.modules.iam.models import User
from tests.conftest import PASSWORD, create_org, create_user, login


async def test_health(client):
    assert (await client.get("/health")).json() == {"status": "ok"}
    assert (await client.get("/ready")).status_code == 200


async def test_login_sets_httponly_session_and_returns_context(client):
    org = await create_org()
    await create_user("prof@a.fr", org=org, role="teacher")
    r = await client.post("/api/v1/auth/login", json={"email": "PROF@a.fr", "password": PASSWORD})
    assert r.status_code == 200
    body = r.json()
    assert body["active_organization"]["role"] == "teacher"
    set_cookie = r.headers.get_list("set-cookie")
    session_cookie = next(c for c in set_cookie if c.startswith("examsafe_session="))
    assert "HttpOnly" in session_cookie and "SameSite=lax" in session_cookie
    assert (await client.get("/api/v1/auth/me")).status_code == 200


async def test_wrong_password_and_unknown_user_get_same_generic_error(client):
    await create_user("a@a.fr")
    r1 = await client.post("/api/v1/auth/login", json={"email": "a@a.fr", "password": "nope-nope-nope"})
    r2 = await client.post("/api/v1/auth/login", json={"email": "ghost@a.fr", "password": "nope-nope-nope"})
    assert r1.status_code == r2.status_code == 401
    assert r1.json()["detail"] == r2.json()["detail"]
    async with SessionLocal() as db:
        failures = (await db.scalars(select(AuditLog).where(AuditLog.action == "auth.login_failed"))).all()
    assert len(failures) == 2, "les échecs de connexion doivent être audités malgré le rollback"


async def test_login_is_rate_limited_per_account(client):
    await create_user("victim@a.fr")
    codes = [
        (await client.post("/api/v1/auth/login", json={"email": "victim@a.fr", "password": "bad-bad-bad"}))
        .status_code for _ in range(9)
    ]
    assert codes[:8] == [401] * 8 and codes[8] == 429
    # Même le bon mot de passe est refusé pendant le blocage.
    r = await client.post("/api/v1/auth/login", json={"email": "victim@a.fr", "password": PASSWORD})
    assert r.status_code == 429


async def test_disabled_user_cannot_login(client):
    user = await create_user("off@a.fr")
    async with SessionLocal() as db, db.begin():
        (await db.get(User, user.id)).status = "disabled"
    r = await client.post("/api/v1/auth/login", json={"email": "off@a.fr", "password": PASSWORD})
    assert r.status_code == 401


async def test_csrf_required_on_state_changing_requests(client):
    await create_user("u@a.fr")
    await login(client, "u@a.fr")
    token = client.headers.pop("X-CSRF-Token")
    assert (await client.post("/api/v1/auth/logout")).status_code == 403
    r = await client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": "forged"})
    assert r.status_code == 403
    r = await client.post("/api/v1/auth/logout", headers={"X-CSRF-Token": token})
    assert r.status_code == 204


async def test_logout_revokes_session_server_side(client):
    await create_user("u@a.fr")
    await login(client, "u@a.fr")
    stolen_cookie = client.cookies.get("examsafe_session")
    assert (await client.post("/api/v1/auth/logout")).status_code == 204
    # Rejouer l'ancien cookie (vol de cookie) ne fonctionne plus.
    client.cookies.set("examsafe_session", stolen_cookie)
    assert (await client.get("/api/v1/auth/me")).status_code == 401


async def test_legacy_php_bcrypt_hash_is_accepted_then_upgraded_to_argon2(client):
    legacy = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode().replace("$2b$", "$2y$", 1)
    user = await create_user("old@a.fr", raw_hash=legacy)
    await login(client, "old@a.fr")
    async with SessionLocal() as db:
        upgraded = (await db.get(User, user.id)).password_hash
    assert upgraded.startswith("$argon2id$")


async def test_password_reset_flow_is_single_use_and_revokes_sessions(client, make_client):
    await create_user("r@a.fr")
    other_device = make_client()
    await login(other_device, "r@a.fr")

    r = await client.post("/api/v1/auth/password/forgot", json={"email": "r@a.fr"})
    assert r.status_code == 202
    # Même réponse pour une adresse inconnue (pas d'énumération) et aucun e-mail envoyé.
    r2 = await client.post("/api/v1/auth/password/forgot", json={"email": "nobody@a.fr"})
    assert r2.status_code == 202 and r2.json() == r.json()
    assert len(mail.outbox) == 1
    token = mail.outbox[0].get_content().split("token=")[1].split()[0]

    weak = await client.post("/api/v1/auth/password/reset", json={"token": token, "password": "short"})
    assert weak.status_code == 400 and weak.json()["title"] == "weak_password"

    ok = await client.post("/api/v1/auth/password/reset", json={"token": token, "password": "New-Strong-Pass-9"})
    assert ok.status_code == 204
    again = await client.post("/api/v1/auth/password/reset", json={"token": token, "password": "Other-Strong-9x"})
    assert again.status_code == 400 and again.json()["title"] == "invalid_token"

    assert (await other_device.get("/api/v1/auth/me")).status_code == 401
    await login(client, "r@a.fr", "New-Strong-Pass-9")


async def test_change_password_keeps_current_session_only(client, make_client):
    await create_user("c@a.fr")
    other = make_client()
    await login(other, "c@a.fr")
    await login(client, "c@a.fr")
    r = await client.post("/api/v1/auth/password/change",
                          json={"current_password": "wrong", "new_password": "New-Strong-Pass-9"})
    assert r.status_code == 400
    r = await client.post("/api/v1/auth/password/change",
                          json={"current_password": PASSWORD, "new_password": "New-Strong-Pass-9"})
    assert r.status_code == 204
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    assert (await other.get("/api/v1/auth/me")).status_code == 401


async def test_many_successful_logins_from_one_school_ip_are_not_blocked(make_client):
    """Une salle de 45 étudiants derrière la même IP doit pouvoir se connecter en même temps."""
    org = await create_org()
    for i in range(45):
        await create_user(f"eleve{i}@lycee.fr", org=org)
    for i in range(45):
        await login(make_client(), f"eleve{i}@lycee.fr")


async def test_failures_from_one_ip_across_accounts_are_limited(client):
    for i in range(40):
        await create_user(f"cible{i}@a.fr")
    codes = [
        (await client.post("/api/v1/auth/login", json={"email": f"cible{i}@a.fr", "password": "bad-bad-bad"}))
        .status_code for i in range(41)
    ]
    assert codes[:40] == [401] * 40 and codes[40] == 429
