"""Commandes d'administration.

    python -m app.cli create-platform-admin --email admin@exemple.fr --first-name Ada --last-name Admin
    python -m app.cli seed-demo        (données de démonstration, environnement de dev uniquement)

Le mot de passe est lu sur l'entrée standard (ou EXAMSAFE_BOOTSTRAP_PASSWORD), jamais en argument
de ligne de commande (il resterait dans l'historique du shell).
"""

import argparse
import asyncio
import getpass
import os
import sys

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
            db.add(User(email=email.lower(), first_name=first_name, last_name=last_name,
                        password_hash=hash_password(password), is_platform_admin=True))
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
                user = User(email=email, first_name=first, last_name=last,
                            password_hash=hash_password(DEMO_PASSWORD), is_platform_admin=platform)
                db.add(user)
                await db.flush()
            if not await db.scalar(select(Membership.id).where(
                    Membership.organization_id == org.id, Membership.user_id == user.id)):
                db.add(Membership(organization_id=org.id, user_id=user.id, role=role))
    print(f"Comptes de démonstration (mot de passe : {DEMO_PASSWORD}) :")
    for email, *_rest, role, _ in DEMO_USERS:
        print(f"  {role:10} {email}")


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("create-platform-admin")
    p.add_argument("--email", required=True)
    p.add_argument("--first-name", required=True)
    p.add_argument("--last-name", required=True)
    sub.add_parser("seed-demo")
    args = parser.parse_args()
    if args.cmd == "create-platform-admin":
        asyncio.run(create_platform_admin(args.email, args.first_name, args.last_name))
    elif args.cmd == "seed-demo":
        asyncio.run(seed_demo())


if __name__ == "__main__":
    main()
