# ExamSafe

Plateforme d'examens en ligne : préparation des sujets, passage chronométré, surveillance, correction
et résultats, pour trois profils (administration, enseignants, étudiants).

> **Refonte en cours (v2).** La nouvelle application se trouve dans `backend/` (FastAPI) et
> `frontend/` (Next.js). L'application PHP d'origine (v1) est dans `legacy/` : sécurisée, réparée et
> exécutable dans Docker pendant la transition ; ses données seront migrées vers la v2.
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

### Ancienne application (v1, PHP)

```bash
docker compose --profile legacy up -d --build   # PHP 8.3 + MySQL 8.4 (dump d'origine + tables manquantes)
bash infra/legacy/smoke-test.sh                  # 45 vérifications de sécurité et du parcours d'examen
```

Elle est servie sur http://localhost:8080 ; ses e-mails arrivent aussi dans Mailpit. Les comptes du dump
d'origine gardent leur mot de passe. Détails des corrections : [docs/07-application-v1.md](docs/07-application-v1.md).

### Reprendre les données de la v1 dans la v2

```bash
docker compose --profile legacy up -d                                  # la base MySQL de la v1 doit tourner
docker compose exec db pg_dump -U examsafe -d examsafe -Fc > avant-migration.dump   # sauvegarde de la v2
docker compose exec api python -m app.cli migrate-legacy --dry-run     # simulation : rien n'est écrit
docker compose exec api python -m app.cli migrate-legacy               # migration (rejouable sans doublon)
```

La base de la v1 est lue en lecture seule et n'est jamais modifiée. Comptes, classes, examens, questions,
copies et notes sont repris dans un établissement « ExamSafe (historique v1) » ; chacun garde son mot de
passe. Chaque écart est consigné dans `storage/migration-report.json`. Une fois la migration faite,
`EXAMSAFE_V2_ANNOUNCE=1` affiche dans la v1 un bandeau qui renvoie vers la v2. Détails :
[docs/05-migration.md](docs/05-migration.md).

### Assistance IA (facultative)

Désactivée par défaut. Pour l'activer, définir `EXAMSAFE_AI_PROVIDER` (`anthropic` ou `ollama`) et ses
réglages dans `.env`, relancer `docker compose up -d api worker`, puis cocher l'option dans
**Administration → Réglages**. L'IA propose des notes pour les réponses rédigées et des brouillons de
questions ; l'enseignant valide toujours. Détails : [docs/09-ia.md](docs/09-ia.md).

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
legacy/     application PHP d'origine (v1), sécurisée, servie par le profil Docker « legacy »
docs/       audit, choix techniques, architecture, modèle de données, migration, plan
infra/      scripts d'initialisation des services, image et test de fumée de la v1
```
