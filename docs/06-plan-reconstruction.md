# 06 — Plan de reconstruction priorisé

Chaque jalon se termine par un livrable **qui fonctionne de bout en bout et est testé**. Aucun écran
n'est livré sans son API, et aucune API sans tests.

| # | Jalon | Contenu | Critère de fin |
|---|---|---|---|
| **0** | **Urgences sur l'ancienne application** | Révoquer le mot de passe SMTP Gmail (action manuelle), `.gitignore`, retrait des secrets du code | Aucun secret dans le code courant |
| **1** | **Socle** | Docker Compose (PostgreSQL, Redis, API, web, Adminer, Mailpit), FastAPI structuré, SQLAlchemy + Alembic, configuration par environnement, erreurs RFC 9457, logs JSON, `/health`, pytest sur un vrai PostgreSQL, Next.js + Tailwind + design system, CI | `docker compose up` → API et web accessibles ; tests verts |
| **2** | **Identité et établissements** | Argon2id, sessions en base, CSRF, rate limiting, connexion, déconnexion, `/me`, mot de passe oublié (Mailpit), invitations, établissements, adhésions, rôles, politiques, audit, admin plateforme initial | Tests d'autorisation (matrice rôle × action) verts |
| **3** | **Espaces et navigation** | Layouts admin, enseignant et étudiant, garde de route, tableaux de bord branchés sur de vraies requêtes (états vides propres) | Chaque rôle n'accède qu'à son espace (testé côté API) |
| **4** | **Pédagogie** | Matières, classes, inscriptions, import CSV d'utilisateurs | CRUD + import testés |
| **5** | **Banque de questions et examens** | 6 types de questions (choix unique, choix multiple, V/F, réponse courte, numérique, rédaction), sections, barèmes, attribution, programmation, prévisualisation, publication (instantané) | Un examen publié est visible par les étudiants attribués, et seulement eux |
| **6** | **Passage d'examen** | Démarrage, chronomètre serveur, sauvegarde idempotente avec file hors ligne, signalement de question, soumission, clôture automatique | Tests de concurrence, d'échéance et de soumission multiple |
| **7** | **Correction et résultats** | Correction auto, interface de correction rapide (copie par copie et question par question), historique, finalisation, publication, vue résultat étudiant | Scénario E2E complet (17 étapes) vert |
| **8** | **Surveillance** | Moteur navigateur (MediaPipe), consentement, événements, incidents, revue et décision, supervision en direct (WebSocket), rétention | Tests unitaires de l'agrégateur ; revue d'incident testée de bout en bout |
| **9** | **IA** | LLMProvider (Claude, Ollama, désactivé), génération de questions → brouillons, correction assistée avec validation humaine, corrigés, synthèse pédagogique, tableau de fiabilité | Tests avec un fournisseur simulé ; aucune note IA effective sans validation (test) |
| **10** | **Analytique et rapports** | Statistiques admin et enseignant (SQL réel), analyse par question et par compétence, exports PDF, XLSX et CSV | Chiffres vérifiés par tests sur jeu de données connu |
| **11** | **Migration** | ETL MySQL → PostgreSQL, rapport, contrôles | Test de migration sur `exam_platform.sql` vert |
| **12** | **Durcissement et livraison** | RLS PostgreSQL, CSP, tests de charge (k6), audit d'accessibilité, documentation d'exploitation, sauvegardes, déploiement, ancienne application déplacée dans `legacy/` | Checklist de mise en production validée |

## Stratégie de tests

| Niveau | Outil | Cible |
|---|---|---|
| Unitaires | pytest | Politiques d'accès, barèmes, correction, agrégation d'incidents, échéances |
| Intégration | pytest + httpx + PostgreSQL réel | Chaque endpoint : succès, 401, 403, 404, 422, isolation entre établissements |
| Sécurité | pytest (suite dédiée) | IDOR, CSRF, injection, rate limit, fixation de session, réponses après échéance, double soumission, résultats non publiés |
| Frontend | Vitest + Testing Library | Composants critiques (chronomètre, file de sauvegarde) |
| E2E | Playwright | Scénario métier en 17 étapes, sur les 3 rôles |
| Charge | k6 | 500 étudiants qui sauvegardent toutes les 10 s ; démarrage simultané |
| Migration | pytest | Chargement de `exam_platform.sql` → ETL → contrôles |

## Hors périmètre initial (à décider plus tard)

- Types de questions dessin, code exécutable, glisser-déposer : prévus dans le modèle (`type`, `settings`)
  mais pas dans la V1.
- Navigateur verrouillé, SSO établissement, application mobile native.
- Paiement et abonnements (la page tarifs actuelle est vitrine).
