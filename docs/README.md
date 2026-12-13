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
| [08 — Surveillance](08-surveillance.md) | Surveillance implémentée : consentement, signaux, incidents, revue humaine, conservation, écarts et limites |
| [09 — Assistance IA](09-ia.md) | Suggestion de note et génération de questions : principes, garde-fous, configuration, écarts et limites |
| [10 — Statistiques et relevés](10-analytique.md) | Règles de calcul, analyse par question, fiabilité de l'IA, relevés CSV et XLSX |
| [11 — Mode examen sécurisé](11-mode-securise.md) | Restrictions ciblées, plein écran vérifié, sorties comptées, sortie par code d'autorisation, limites, évaluation de Safe Exam Browser |

## Journal d'avancement

| Date | Jalon | État |
|---|---|---|
| 13/12/2026 | 0 — Urgences | Secret SMTP retiré du code, `.gitignore` ajouté. **Reste à faire par le propriétaire du compte : révoquer le mot de passe d'application Gmail** (il reste dans l'historique Git). |
| 13/12/2026 | 1 — Socle | Docker Compose, FastAPI, SQLAlchemy et Alembic, Procrastinate, Next.js, design system, CI : fait |
| 13/12/2026 | 2 — Identité et établissements | Sessions, CSRF, rate limiting, mots de passe (Argon2id, compatibilité bcrypt), invitations, réinitialisation, établissements, membres, audit : fait. **25 tests API, 12 tests E2E.** |
| 13/12/2026 | 3 — Espaces | Coquille et navigation des 4 espaces ; tableaux de bord admin, enseignant et étudiant sur données réelles : fait |
| 13/12/2026 | 3 bis — Application v1 | Code PHP regroupé dans `legacy/`, exécutable dans Docker (PHP 8.3, MySQL 8.4). Failles critiques corrigées (inscription admin, injections SQL, IDOR, CSRF, contrôle d'accès, envois de fichiers), chaîne de correction manuelle reconstruite, fausses statistiques retirées, surveillance alignée sur les principes de la v2. **Test de fumée : 45 vérifications réussies.** |
| 13/12/2026 | 4 à 7 — Classes, questions, examens, passage, correction | Classes et matières ; banque de questions (6 types) ; examens (brouillon, contenu, attribution, publication d'un instantané figé, fermeture, archivage) ; passage chronométré par le serveur avec sauvegarde automatique, reprise et remise d'office à l'échéance ; correction automatique et manuelle historisée ; publication des résultats selon la politique de l'examen ; notifications. **38 tests API, 16 tests E2E (dont le parcours complet sur ordinateur et mobile).** |
| 13/12/2026 | 11 — Migration v1 → v2 | `python -m app.cli migrate-legacy` : lecture seule de MySQL, une transaction, rejouable (`legacy_id_map`), rapport d'écarts. Exécutée sur la base de développement : 23 comptes, 8 examens, 13 questions, 5 copies et 5 réponses repris, 21 écarts expliqués, notes identiques à la v1. Correctif v1 associé : horloges PHP et MySQL alignées. |
| 13/12/2026 | 8 — Surveillance | Consentement explicite obligatoire, politique figée dès le premier départ ; analyse dans le navigateur (navigateur, plein écran, caméra MediaPipe, micro), aucune image ni aucun son transmis ; signaux idempotents regroupés en incidents ; revue humaine motivée et auditée ; purge planifiée. Défauts corrigés au passage : `Permissions-Policy` bloquait caméra et micro ; télémétrie de MediaPipe bloquée par la CSP. Reportés : supervision en direct, captures, détection d'objets ([08](08-surveillance.md)). **43 tests API, 20 tests E2E.** |
| 13/12/2026 | 9 — IA | Fournisseur interchangeable (Claude, Ollama, désactivé), activation par établissement ; suggestion de note pour les réponses rédigées, rangée dans l'historique et jamais effective sans l'enseignant ; génération de questions en brouillon, revalidées comme une saisie manuelle ; un examen contenant un brouillon ne peut plus être publié ; réglages et consommation pour l'administrateur ; journal `ai_jobs` et limitation de débit. Défaut corrigé au passage : modifier une question renvoyait une erreur 500 (horodatage relu hors contexte async). Reportés : suggestion automatique à la remise, PDF, tableau de fiabilité ([09](09-ia.md)). **51 tests API, 24 tests E2E. Appel réel à l'API Anthropic non exécuté.** |
| 13/12/2026 | 10 — Statistiques et relevés (partiel) | Onglet « Statistiques » de chaque examen : participation, moyenne, médiane, écart-type, taux de réussite, répartition ; réussite, discrimination et choix des étudiants par question ; fiabilité des suggestions IA. Relevé de notes CSV et XLSX, absents compris, protégé contre l'injection de formules, téléchargement audité. Reportés : statistiques de l'établissement, compétences, PDF ([10](10-analytique.md)). **53 tests API, 24 tests E2E.** |
| 13/12/2026 | Mode examen sécurisé | Réglages par examen : plein écran (vérifié avant de créer la copie, indépendant de la surveillance), copier-coller, clic droit, sorties tolérées (avertir ou remettre), sortie par code. Restrictions ciblées dans la page, sans gêner la saisie. Sorties comptées par le serveur. Code de sortie à usage unique, 15 min, haché et salé, 5 échecs puis désactivé, limité en débit, journalisé ; copie remise définitivement ; nouvelle tentative seulement sur autorisation motivée. Safe Exam Browser évalué, non intégré ([11](11-mode-securise.md)). **60 tests API, 26 tests E2E (changement d'onglet simulé dans Chromium sans affichage).** |
