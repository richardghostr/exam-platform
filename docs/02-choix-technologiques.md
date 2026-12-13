# 02 — Choix technologiques

> Versions vérifiées le 13/12/2026 sur les registres officiels (`npm view`, `pip index`) et les sites des projets.

## 1. Besoins qui orientent le choix

| Besoin ExamSafe | Conséquence technique |
|---|---|
| Règles métier denses (barèmes, tentatives, publication, droits par établissement) | Typage fort, validation déclarative, couche domaine testable |
| Correction et génération assistées par IA, sorties structurées | Écosystème IA de premier plan, validation de schémas |
| Analyse de preuves de surveillance (images), éventuelle vérification serveur | Accès simple aux bibliothèques de vision (OpenCV, ONNX Runtime) |
| Sauvegarde fréquente des réponses (toutes les quelques secondes × N étudiants) | I/O asynchrones, endpoints légers, idempotence |
| Supervision en direct d'une session (enseignant) | WebSockets |
| Traitements longs (correction IA, exports, rapports) | File de tâches |
| Intégrité des données d'examen | Transactions ACID, contraintes, verrous |
| Développeur seul ou petite équipe | Un seul langage backend, monolithe modulaire, environnement Docker en une commande |

## 2. Backend

| Critère (note sur 5) | **FastAPI (Python)** | Django + DRF | Laravel 12 (PHP) | NestJS 11 (TS) |
|---|---|---|---|---|
| Performance I/O (async) | 5 | 3 (async partiel, ORM sync) | 3 | 4 |
| Sécurité par défaut | 4 (à assembler) | 5 (CSRF, sessions, admin) | 5 | 4 |
| Typage et validation | 5 (Pydantic v2) | 3 (serializers) | 3 | 5 |
| IA, ML et vision | **5** (écosystème natif) | **5** | 2 (service Python séparé) | 3 (service Python séparé) |
| WebSockets | 5 (natif) | 3 (Channels) | 3 (Reverb) | 5 |
| Productivité CRUD et admin | 3 | 5 | 5 | 4 |
| Documentation d'API | 5 (OpenAPI auto) | 3 | 3 | 4 |
| Maturité | 4 (0.x mais très adopté) | 5 | 5 | 4 |
| Continuité avec l'existant | 1 | 1 | 4 | 1 |
| **Total** | **37** | 33 | 33 | 34 |

**Décision : Python + FastAPI**, en monolithe modulaire.

- **Pourquoi** : ExamSafe se différencie par l'IA (génération, correction assistée) et la surveillance,
  deux domaines où Python est le langage de référence. FastAPI apporte l'async, les WebSockets et
  OpenAPI. Pydantic v2 sert à la fois à valider l'API et **à valider les sorties des modèles de langage**.
  Un seul langage backend évite un second service « IA » à maintenir.
- **Écartés** :
  - *Laravel* : l'argument de la continuité PHP est faible, puisque le code existant n'est pas réutilisable ;
    l'IA imposerait un second service.
  - *Django* : excellent pour le CRUD, mais son ORM synchrone et DRF alourdissent une API fortement
    async avec WebSockets.
  - *NestJS* : très bon, mais l'IA et la vision imposent quand même Python.
- **Compromis assumé** : FastAPI fournit moins de choses « clé en main » que Django. Sessions, CSRF,
  rate limiting et admin sont donc construits explicitement (voir [03-architecture.md](03-architecture.md) §5),
  ce qui permet aussi de les maîtriser et de les tester.

**Bibliothèques retenues** (versions courantes) : FastAPI 0.168, Pydantic 2.14, SQLAlchemy 2.1 (async)
+ psycopg 3.3, Alembic 1.20, argon2-cffi 25.1, redis-py 8.2, Procrastinate 3.12 (file de tâches PostgreSQL),
pytest 9.2 + httpx 0.29.

> FastAPI est encore en 0.x : les versions sont **épinglées** et les mises à jour passent par la CI.

## 3. Frontend

| Critère | **Next.js 16 (React 19)** | React + Vite (SPA) | Nuxt 4 (Vue) |
|---|---|---|---|
| Routage et layouts par espace (admin, enseignant, étudiant) | 5 (App Router, layouts imbriqués) | 3 (à assembler) | 5 |
| Pages publiques (SEO, vitrine, tarifs) | 5 (SSR/SSG) | 2 | 5 |
| Écosystème de composants accessibles | 5 (Radix, shadcn/ui) | 5 | 3 |
| Visualisation | 5 (Recharts, visx) | 5 | 4 |
| Bibliothèques de vision dans le navigateur | 5 | 5 | 5 |
| Complexité d'exploitation | 3 (serveur Node) | 5 (statique) | 3 |
| **Total** | **28** | 25 | 25 |

**Décision : Next.js 16 + TypeScript strict.**

- Tailwind CSS 4 + composants **shadcn/ui** (Radix : accessibles, code possédé et donc personnalisable
  pour une identité propre).
- TanStack Query 5 pour l'état serveur (cache, sauvegarde optimiste, reprise) et Zod 4 pour la
  validation des formulaires.
- Recharts 3 pour les graphiques, Playwright 1.66 pour les tests E2E et Vitest 5 pour les tests unitaires.
- **Next.js n'accède jamais à la base.** C'est une couche de présentation : toutes les règles et
  autorisations sont dans l'API. Les appels `/api/*` passent par une réécriture Next vers FastAPI, ce qui
  garde le cookie de session **same-origin** (pas de CORS, pas de jeton dans `localStorage`).

## 4. Base de données

| Critère | **PostgreSQL 18** | SQLite | MySQL 8 / MariaDB |
|---|---|---|---|
| Transactions, verrous de ligne (`SELECT … FOR UPDATE`) | 5 | 2 (verrou global en écriture) | 4 |
| Contraintes (CHECK, exclusions, FK différées) | 5 | 3 | 3 |
| JSONB indexable (paramètres de surveillance, détails d'événements) | 5 | 2 | 3 |
| Isolation multi-établissements (**Row-Level Security**) | **5** | 0 | 0 |
| Écritures concurrentes (sauvegardes d'examen) | 5 | 1 | 4 |
| Recherche plein texte (banque de questions) | 4 | 2 | 3 |
| Extension vectorielle (pgvector, recherche sémantique de questions) | 5 | 1 | 1 |
| Installation locale | 5 via Docker | 5 | 5 via Docker |

**Décision : PostgreSQL 18, lancé par Docker Compose** : rien à installer sur la machine.

- **SQLite écarté, y compris pour les tests** : les tests tournent sur un vrai PostgreSQL (le conteneur
  de dev, base dédiée `examsafe_test`) afin de tester les mêmes contraintes, verrous et types qu'en
  production.
- **Outils** : Alembic (migrations versionnées, générées puis relues), **Adminer** en interface web
  (profil `tools`, port 8081), sauvegarde et restauration via `pg_dump` / `pg_restore` (scripts fournis).

## 5. Infrastructure

| Besoin | Choix | Justification | Alternative écartée |
|---|---|---|---|
| Environnement local | **Docker Compose** | Une commande, reproductible sous Windows (Docker Desktop déjà installé) | Installation native |
| Cache, rate limiting, pub/sub WebSocket | **Redis 8** | Un seul composant couvre ces besoins (les sessions sont en PostgreSQL, donc révocables et auditables) | Memcached (pas de pub/sub) |
| Tâches asynchrones | **Procrastinate** (file stockée dans PostgreSQL) | Asyncio natif, tâches planifiées intégrées, **mise en file transactionnelle** (une soumission et sa tâche de correction sont validées ensemble ou pas du tout), aucun composant de plus | arq (impose `redis<6`, peu maintenu), Celery (lourd, sync), Kafka (hors d'échelle) |
| Stockage de fichiers | Interface `Storage` : **disque local** en dev, **S3-compatible** en prod | Pas de service supplémentaire en dev | MinIO obligatoire dès le départ |
| E-mails | SMTP (Mailpit en dev pour capturer les mails) | Aucun vrai mail envoyé en dev | — |
| Journalisation | Logs JSON structurés (stdout) + table `audit_log` pour les actions sensibles | Exploitable par tout collecteur | — |
| Monitoring | Endpoints `/health` et `/ready`, OpenTelemetry en option | Prêt pour la prod sans l'imposer | — |
| Déploiement | Images Docker (API, worker, web) ; un VPS + Compose suffit au départ | Coût minimal, montée en charge par réplication de l'API | Kubernetes (prématuré) |

**Pas de microservices** : un monolithe modulaire (API + worker partageant le même code) et un frontend.
Les modules ne communiquent qu'au travers d'interfaces de service, ce qui permettrait d'extraire plus
tard un module très sollicité (ex. la surveillance) sans réécriture.

## 6. Intelligence artificielle

| Option | Qualité (correction, génération) | Confidentialité | Coût | Latence | Décision |
|---|---|---|---|---|---|
| API Claude (Anthropic) | Très élevée, sorties structurées | Données envoyées à un tiers : à encadrer par contrat et paramètre | À l'usage | Faible | **Fournisseur par défaut** |
| Autres API hébergées | Variable | idem | À l'usage | Faible | Possible via l'interface |
| Modèle local (Ollama + modèle ouvert) | Moyenne | **Maximale** (rien ne sort) | Matériel | Plus élevée | **Fournisseur alternatif**, pour les établissements exigeants |

**Architecture** : une interface `LLMProvider` (`generate_structured(prompt, schema) -> objet validé`).
Le fournisseur est choisi par configuration et **par établissement**.

**Règle** : aucune fonction essentielle ne dépend de l'IA. Sans fournisseur configuré, la correction
objective, la correction manuelle et tous les parcours fonctionnent ; les boutons IA sont alors
**masqués**, pas affichés en décor.

## 7. Surveillance (dans le navigateur)

| Besoin | Ancien | **Nouveau** | Pourquoi |
|---|---|---|---|
| Présence, nombre de visages | face-api.js (abandonné) | **MediaPipe Face Landmarker** (`@mediapipe/tasks-vision` 1.4) | Maintenu par Google, WASM et GPU, 478 landmarks, plusieurs visages |
| Orientation tête et regard | WebGazer (non déployé) | Matrice de transformation faciale + landmarks d'iris (même modèle) | Pas de calibration, coût marginal nul (même inférence) |
| Objets | COCO-SSD / TF.js 3 | **MediaPipe Object Detector** (EfficientDet-Lite, Apache 2.0) | Même runtime, licence compatible ; YOLO (Ultralytics) écarté car sous licence **AGPL** |
| Audio | Volume brut | Détection d'activité vocale (énergie + bande vocale + durée minimale) ; MediaPipe Audio Classifier (YAMNet) en option | Distingue la parole du bruit |
| Navigateur | `visibilitychange` | + `blur`, plein écran, copier-coller, perte réseau, rafraîchissement | API standard |
| Identité | Descripteur comparé dans le navigateur | **Photo de référence + revue humaine** par défaut ; comparaison automatique en **option avec consentement** | RGPD art. 9 (données biométriques) |

Tout le traitement vidéo et audio se fait **localement dans le navigateur**. **Seuls des événements
horodatés** remontent, avec une capture optionnelle au moment d'un événement. Aucun flux vidéo continu
n'est envoyé, ce qui réduit coût, bande passante et exposition des données.

## 8. Synthèse de la stack retenue

```
Frontend   Next.js 16 · React 19 · TypeScript · Tailwind 4 · shadcn/ui · TanStack Query · Zod · Recharts
           MediaPipe Tasks (vision/audio) pour la surveillance
Backend    Python 3.14 · FastAPI · Pydantic 2 · SQLAlchemy 2 (async) · Alembic · Procrastinate
Données    PostgreSQL 18 · Redis 8 · stockage fichiers (local → S3)
IA         Interface LLMProvider : Claude (défaut) | Ollama (local) | aucun
Tests      pytest · httpx · Vitest · Playwright
Dev        Docker Compose · Adminer · Mailpit
```

> Le backend tourne dans un conteneur `python:3.14-slim` (même version que celle installée sur la
> machine). Le conteneur rend la version locale indifférente.

## 9. Coûts et perspectives

- **Coût minimal** : un VPS (4 vCPU, 8 Go) suffit pour quelques centaines d'étudiants simultanés, car
  la vision tourne dans le navigateur. Sauvegardes PostgreSQL quotidiennes vers un stockage objet.
- **IA** : coût proportionnel à l'usage (génération, correction des questions ouvertes), plafonnable
  par établissement (quota).
- **Évolutions prévues** : PostgreSQL RLS (défense en profondeur multi-établissements), pgvector
  (recherche sémantique et détection de doublons de questions), SSO (OIDC/SAML) pour les établissements,
  application d'examen verrouillée (navigateur sécurisé) si un client l'exige.
