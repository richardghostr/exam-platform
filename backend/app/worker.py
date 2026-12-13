"""Tâches asynchrones (Procrastinate, file stockée dans PostgreSQL). Même code que l'API.

Lancement : procrastinate --app=app.worker.app worker
"""

from datetime import timedelta

import procrastinate
from sqlalchemy import delete, or_

from app.core.config import get_settings
from app.core.db import SessionLocal, utcnow
from app.modules.iam.models import AuthToken, Session


def libpq_url(sqlalchemy_url: str) -> str:
    """`postgresql+psycopg://…` (SQLAlchemy) → `postgresql://…` (libpq)."""
    return sqlalchemy_url.replace("postgresql+psycopg://", "postgresql://", 1)


app = procrastinate.App(
    connector=procrastinate.PsycopgConnector(conninfo=libpq_url(get_settings().database_url)),
    import_paths=["app.worker"],
)


@app.periodic(cron="0 3 * * *")
@app.task(queue="maintenance", name="purge_expired_auth")
async def purge_expired_auth(timestamp: int) -> int:
    """Purge quotidienne des sessions et jetons expirés (minimisation des données)."""
    cutoff = utcnow() - timedelta(days=7)
    async with SessionLocal() as db, db.begin():
        s = await db.execute(
            delete(Session).where(or_(Session.expires_at < cutoff, Session.revoked_at < cutoff))
        )
        t = await db.execute(delete(AuthToken).where(AuthToken.expires_at < cutoff))
    return (s.rowcount or 0) + (t.rowcount or 0)


@app.periodic(cron="* * * * *")
@app.task(queue="exams", name="sweep_expired_attempts", queueing_lock="sweep_expired_attempts")
async def sweep_expired_attempts(timestamp: int) -> int:
    """Remet chaque minute les copies dont le temps est écoulé (navigateur fermé, coupure réseau…)."""
    from app.modules.attempts.service import sweep_expired

    async with SessionLocal() as db, db.begin():
        return await sweep_expired(db)


@app.periodic(cron="30 3 * * *")
@app.task(queue="maintenance", name="purge_proctoring", queueing_lock="purge_proctoring")
async def purge_proctoring(timestamp: int) -> int:
    """Efface les données de surveillance arrivées au bout de leur durée de conservation (RGPD)."""
    from app.modules.proctoring.service import purge

    async with SessionLocal() as db, db.begin():
        return await purge(db)
