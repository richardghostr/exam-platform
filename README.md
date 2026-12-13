# ExamSafe

Plateforme d'examens en ligne : préparation des sujets, passage chronométré, surveillance, correction
et résultats, pour trois profils (administration, enseignants, étudiants).

> **Refonte en cours (v2).** La nouvelle application se trouve dans `backend/` (FastAPI) et
> `frontend/` (Next.js). L'ancienne application PHP est conservée à la racine jusqu'à la migration
> des données, puis sera déplacée dans `legacy/`.
> Audit, choix techniques, architecture et plan : voir [docs/](docs/README.md).

## Démarrer en local

Prérequis : **Docker Desktop**, et rien d'autre (ni PHP, ni MySQL, ni PostgreSQL à installer).

```bash
cp .env.example .env              # facultatif : les valeurs par défaut suffisent en local
docker compose up -d              # base, Redis, API, worker, interface web, Mailpit
docker compose exec api python -m app.cli seed-demo   # comptes de démonstration
```

| Service | Adresse |
|---|---|
| Application | http://localhost:3000 |
| Documentation de l'API (OpenAPI) | http://localhost:8010/api/docs |
| E-mails envoyés en local (Mailpit) | http://localhost:8025 |
| Gestion de la base (Adminer) | `docker compose --profile tools up -d adminer` puis http://localhost:8081 (serveur `db`, utilisateur et mot de passe `examsafe`) |

Comptes de démonstration (mot de passe `Demo-ExamSafe-2026`) :

- `admin.demo@example.com` : administrateur de l'établissement et de la plateforme
- `prof.demo@example.com` : enseignant
- `etudiant.demo@example.com` : étudiant

En cas de conflit de port, définir `EXAMSAFE_WEB_PORT`, `EXAMSAFE_API_PORT` ou `EXAMSAFE_DB_PORT` dans `.env`.

### Créer le premier administrateur (hors démonstration)

```bash
docker compose exec api python -m app.cli create-platform-admin --email vous@exemple.fr --first-name Prénom --last-name Nom
```

Le mot de passe est demandé de façon interactive, jamais passé en argument.

## Tests

```bash
docker compose exec api python -m pytest -q          # API : tests sur un vrai PostgreSQL (base examsafe_test)
docker compose exec api ruff check app tests migrations
cd frontend && npm run typecheck && npm run lint
cd frontend && npx playwright test                    # bout en bout (pile démarrée + seed-demo)
```

## Base de données

```bash
docker compose exec api alembic upgrade head                               # appliquer les migrations
docker compose exec api alembic revision --autogenerate -m "description"   # nouvelle migration (à relire)
docker compose exec db pg_dump -U examsafe -Fc examsafe > backups/examsafe.dump              # sauvegarde
docker compose exec -T db pg_restore -U examsafe -d examsafe --clean < backups/examsafe.dump # restauration
```

## Structure

```
backend/    API FastAPI (monolithe modulaire), migrations Alembic, tests pytest
frontend/   Next.js 16 (admin, enseignant, étudiant), tests Playwright
docs/       audit, choix techniques, architecture, modèle de données, migration, plan
infra/      scripts d'initialisation des services
```
