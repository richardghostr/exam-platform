"""Commandes d'administration.

    python -m app.cli create-platform-admin --email admin@exemple.fr --first-name Ada --last-name Admin
    python -m app.cli seed-demo        (données de démonstration, environnement de dev uniquement)
    python -m app.cli migrate-legacy   (reprise des données de la v1 PHP/MySQL ; --dry-run pour simuler)

Le mot de passe est lu sur l'entrée standard (ou EXAMSAFE_BOOTSTRAP_PASSWORD), jamais en argument
de ligne de commande (il resterait dans l'historique du shell).
"""

import argparse
import asyncio
import getpass
import os
import sys
from pathlib import Path

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.security import hash_password
from app.modules.iam.models import User
from app.modules.iam.service import ensure_password_ok, find_user_by_email
from app.modules.organizations.models import Membership, Organization


def _read_password() -> str:
    pwd = os.environ.get("EXAMSAFE_BOOTSTRAP_PASSWORD")
    if pwd:
        return pwd
    if not sys.stdin.isatty():
        return sys.stdin.readline().rstrip("\n")
    pwd = getpass.getpass("Mot de passe : ")
    if pwd != getpass.getpass("Confirmation : "):
        sys.exit("Les mots de passe ne correspondent pas.")
    return pwd


async def create_platform_admin(email: str, first_name: str, last_name: str) -> None:
    password = _read_password()
    ensure_password_ok(password, email)
    async with SessionLocal() as db, db.begin():
        user = await find_user_by_email(db, email)
        if user:
            user.is_platform_admin = True
            user.password_hash = hash_password(password)
            print(f"Utilisateur existant promu administrateur plateforme : {email}")
        else:
            db.add(
                User(
                    email=email.lower(),
                    first_name=first_name,
                    last_name=last_name,
                    password_hash=hash_password(password),
                    is_platform_admin=True,
                )
            )
            print(f"Administrateur plateforme créé : {email}")


DEMO_PASSWORD = "Demo-ExamSafe-2026"  # noqa: S105 — compte de démonstration local uniquement
DEMO_USERS = [
    ("admin.demo@example.com", "Alice", "Admin", "org_admin", True),
    ("prof.demo@example.com", "Paul", "Professeur", "teacher", False),
    ("etudiant.demo@example.com", "Emma", "Étudiante", "student", False),
]


async def seed_demo() -> None:
    if get_settings().env == "production":
        sys.exit("Interdit en production.")
    async with SessionLocal() as db, db.begin():
        org = await db.scalar(select(Organization).where(Organization.slug == "demo"))
        if not org:
            org = Organization(name="Lycée de démonstration", slug="demo", settings={})
            db.add(org)
            await db.flush()
        for email, first, last, role, platform in DEMO_USERS:
            user = await find_user_by_email(db, email)
            if not user:
                user = User(
                    email=email,
                    first_name=first,
                    last_name=last,
                    password_hash=hash_password(DEMO_PASSWORD),
                    is_platform_admin=platform,
                )
                db.add(user)
                await db.flush()
            if not await db.scalar(
                select(Membership.id).where(
                    Membership.organization_id == org.id, Membership.user_id == user.id
                )
            ):
                db.add(Membership(organization_id=org.id, user_id=user.id, role=role))
    print(f"Comptes de démonstration (mot de passe : {DEMO_PASSWORD}) :")
    for email, *_rest, role, _ in DEMO_USERS:
        print(f"  {role:10} {email}")


async def migrate_legacy(
    dry_run: bool, org_name: str, org_slug: str, timezone: str, report_path: str
) -> None:
    import json

    from app.modules.legacy.migrate import migrate
    from app.modules.legacy.source import MySQLSettings, read_all

    password = os.environ.get("EXAMSAFE_LEGACY_DB_PASSWORD")
    if not password:
        sys.exit("EXAMSAFE_LEGACY_DB_PASSWORD n'est pas défini (accès en lecture à la base MySQL de la v1).")
    cfg = MySQLSettings(
        host=os.environ.get("EXAMSAFE_LEGACY_DB_HOST", "legacy-mysql"),
        port=int(os.environ.get("EXAMSAFE_LEGACY_DB_PORT", "3306")),
        user=os.environ.get("EXAMSAFE_LEGACY_DB_USER", "examsafe_v1"),
        password=password,
        database=os.environ.get("EXAMSAFE_LEGACY_DB_NAME", "exam_platform"),
    )
    data = await asyncio.to_thread(read_all, cfg)

    class _Simulation(Exception):
        """Lever cette exception annule la transaction : rien n'est écrit."""

    report = None
    try:
        async with SessionLocal() as db, db.begin():
            report = await migrate(
                db, data, org_name=org_name, org_slug=org_slug, timezone=timezone, dry_run=dry_run
            )
            if dry_run:
                raise _Simulation
    except _Simulation:
        pass
    result = report.as_dict()
    payload = json.dumps(result, ensure_ascii=False, indent=2, default=str)
    await asyncio.to_thread(Path(report_path).write_text, payload, encoding="utf-8")
    print("Simulation : rien n'a été écrit." if dry_run else "Migration validée.")
    for table, counts in result["counts"].items():
        print(f"  {table:22} " + ", ".join(f"{k} : {v}" for k, v in counts.items()))
    print(f"{len(result['anomalies'])} écart(s) consigné(s) ; rapport complet : {report_path}")
    for note in result["notes"]:
        print(f"  • {note}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("create-platform-admin")
    p.add_argument("--email", required=True)
    p.add_argument("--first-name", required=True)
    p.add_argument("--last-name", required=True)
    sub.add_parser("seed-demo")
    m = sub.add_parser(
        "migrate-legacy", help="Reprend les données de la base MySQL de la v1 (lecture seule)."
    )
    m.add_argument("--dry-run", action="store_true", help="Simule : tout est annulé à la fin.")
    m.add_argument("--org-name", default="ExamSafe (historique v1)")
    m.add_argument("--org-slug", default="examsafe-v1")
    m.add_argument(
        "--timezone", default="Europe/Paris", help="Fuseau des dates MySQL de la v1 (celui de PHP)."
    )
    m.add_argument("--report", default="storage/migration-report.json")
    args = parser.parse_args()
    if args.cmd == "create-platform-admin":
        asyncio.run(create_platform_admin(args.email, args.first_name, args.last_name))
    elif args.cmd == "seed-demo":
        asyncio.run(seed_demo())
    elif args.cmd == "migrate-legacy":
        asyncio.run(migrate_legacy(args.dry_run, args.org_name, args.org_slug, args.timezone, args.report))


if __name__ == "__main__":
    main()
