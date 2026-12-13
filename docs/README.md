# Documentation de la refonte ExamSafe

| Document | Contenu |
|---|---|
| [01 — Audit](01-audit.md) | Cartographie fonctionnelle, audit technique, sécurité, audit scientifique de la surveillance et de la correction |
| [02 — Choix technologiques](02-choix-technologiques.md) | Matrices comparatives (backend, frontend, base, infrastructure, IA, vision) et stack retenue |
| [03 — Architecture](03-architecture.md) | Modules, multi-établissements, autorisations, sécurité, correction, IA, surveillance, temps réel, montée en charge, API |
| [04 — Modèle de données](04-modele-donnees.md) | Tables, contraintes, règles de conservation |
| [05 — Migration](05-migration.md) | Mapping de l'ancienne base, contrôles, retour arrière |
| [06 — Plan de reconstruction](06-plan-reconstruction.md) | Jalons priorisés et stratégie de tests |
| [07 — Application v1](07-application-v1.md) | Ce qui a été corrigé dans l'application PHP d'origine, et comment elle s'articule avec la v2 |

## Journal d'avancement

| Date | Jalon | État |
|---|---|---|
| 13/12/2026 | 0 — Urgences | Secret SMTP retiré du code, `.gitignore` ajouté. **Reste à faire par le propriétaire du compte : révoquer le mot de passe d'application Gmail** (il reste dans l'historique Git). |
| 13/12/2026 | 1 — Socle | Docker Compose, FastAPI, SQLAlchemy et Alembic, Procrastinate, Next.js, design system, CI : fait |
| 13/12/2026 | 2 — Identité et établissements | Sessions, CSRF, rate limiting, mots de passe (Argon2id, compatibilité bcrypt), invitations, réinitialisation, établissements, membres, audit : fait. **25 tests API, 12 tests E2E.** |
| 13/12/2026 | 3 — Espaces | Coquille et navigation des 4 espaces, tableau de bord admin sur données réelles : partiel (les tableaux de bord enseignant et étudiant attendent les examens) |
| 13/12/2026 | 3 bis — Application v1 | Code PHP regroupé dans `legacy/`, exécutable dans Docker (PHP 8.3, MySQL 8.4). Failles critiques corrigées (inscription admin, injections SQL, IDOR, CSRF, contrôle d'accès, envois de fichiers), chaîne de correction manuelle reconstruite, fausses statistiques retirées, surveillance alignée sur les principes de la v2. **Test de fumée : 45 vérifications réussies.** |
