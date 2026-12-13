"""Tests sur un vrai PostgreSQL (base `examsafe_test`) : mêmes contraintes qu'en production."""

import os

os.environ["EXAMSAFE_ENV"] = "test"
os.environ["EXAMSAFE_DATABASE_URL"] = os.environ.get(
    "EXAMSAFE_TEST_DATABASE_URL", "postgresql+psycopg://examsafe:examsafe@db:5432/examsafe_test")
os.environ["EXAMSAFE_REDIS_URL"] = os.environ.get("EXAMSAFE_TEST_REDIS_URL", "redis://redis:6379/15")

import uuid  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.core import mail  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.db import SessionLocal, engine  # noqa: E402
from app.core.redis import get_redis  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Base  # noqa: E402
from app.modules.iam.models import User  # noqa: E402
from app.modules.organizations.models import Membership, Organization  # noqa: E402

PASSWORD = "Correct-Horse-42"


@pytest.fixture(scope="session", autouse=True)
async def _schema():
    """Schéma créé par les migrations Alembic : les migrations sont donc testées aussi."""
    async with engine.begin() as conn:
        await conn.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"))
    cfg = Config("alembic.ini")
    cfg.attributes["database_url"] = get_settings().database_url
    import asyncio
    await asyncio.to_thread(command.upgrade, cfg, "head")
    yield
    await engine.dispose()


@pytest.fixture(autouse=True)
async def _clean():
    tables = ", ".join(t.name for t in reversed(Base.metadata.sorted_tables))
    async with engine.begin() as conn:
        await conn.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    await get_redis().flushdb()
    mail.outbox.clear()
    yield


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
        yield c


@pytest.fixture
def make_client():
    """Fabrique de clients indépendants (un navigateur par utilisateur)."""
    clients: list[httpx.AsyncClient] = []

    def _make() -> httpx.AsyncClient:
        c = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver")
        clients.append(c)
        return c

    yield _make
    # Les clients ASGI n'ont pas de connexion réelle à fermer explicitement.


async def create_org(name: str = "Lycée A", slug: str | None = None) -> Organization:
    async with SessionLocal() as db, db.begin():
        org = Organization(name=name, slug=slug or f"org-{uuid.uuid4().hex[:8]}", settings={})
        db.add(org)
    return org


async def create_user(email: str, *, org: Organization | None = None, role: str = "student",
                      password: str | None = PASSWORD, platform_admin: bool = False,
                      raw_hash: str | None = None) -> User:
    async with SessionLocal() as db, db.begin():
        user = User(email=email, first_name="Prénom", last_name="Nom",
                    password_hash=raw_hash or (hash_password(password) if password else None),
                    is_platform_admin=platform_admin)
        db.add(user)
        await db.flush()
        if org:
            db.add(Membership(organization_id=org.id, user_id=user.id, role=role))
    return user


async def login(client: httpx.AsyncClient, email: str, password: str = PASSWORD) -> dict:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    client.headers["X-CSRF-Token"] = r.json()["csrf_token"]
    return r.json()
