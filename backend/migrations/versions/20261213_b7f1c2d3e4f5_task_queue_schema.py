"""task queue schema (Procrastinate)

Installe les tables de la file de tâches dans PostgreSQL. Lors d'une mise à jour de Procrastinate,
ajouter une migration Alembic qui exécute les scripts SQL de migration fournis par la bibliothèque
(répertoire `procrastinate/sql/migrations`).

Revision ID: b7f1c2d3e4f5
Revises: ea3c013123ba
Create Date: 2026-12-13
"""
from collections.abc import Sequence

from alembic import op
from procrastinate.schema import SchemaManager

revision: str = "b7f1c2d3e4f5"
down_revision: str | None = "ea3c013123ba"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(SchemaManager.get_schema())


def downgrade() -> None:
    op.execute("""
        DROP TABLE IF EXISTS procrastinate_events, procrastinate_periodic_defers, procrastinate_workers,
            procrastinate_jobs, procrastinate_version CASCADE;
        DROP TYPE IF EXISTS procrastinate_job_status, procrastinate_job_event_type CASCADE;
    """)
