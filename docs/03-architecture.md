# 03 — Architecture cible

## 1. Vue d'ensemble

```
                    ┌────────────────────────────────────────────┐
 Navigateur ──────► │  web  (Next.js 16)                          │
  • UI admin /      │  • pages publiques (SSR)                    │
    enseignant /    │  • espaces /admin /teacher /student         │
    étudiant        │  • rewrite /api/* ──────────────┐           │
  • moteur de       └─────────────────────────────────┼───────────┘
    surveillance                                      ▼
    (MediaPipe,     ┌────────────────────────────────────────────┐
    local)          │  api  (FastAPI, monolithe modulaire)        │
                    │  REST /api/v1 · WebSocket /api/v1/ws        │
                    └──────┬──────────────┬───────────────┬───────┘
                           │              │               │ enqueue
                     PostgreSQL 18     Redis 8      ┌─────▼──────┐
                     (source de        (rate limit, │ worker     │ Procrastinate : correction IA,
                      vérité)          cache,       │ (même code)│ exports, rapports,
                                       pub/sub)     └─────┬──────┘ e-mails, purge RGPD
                                                           │
                                          Stockage fichiers · Fournisseur LLM
```

- **Une seule source de vérité** : PostgreSQL. Redis ne contient que des données reconstructibles
  (cache, compteurs de rate limit, pub/sub). Sessions et file de tâches sont en PostgreSQL.
- **L'API est l'unique gardien des règles.** Le frontend affiche, l'API décide.

## 2. Organisation du code (monorepo)

```
exam-platform/
├── backend/
│   ├── app/
│   │   ├── core/            config, base de données, sécurité, erreurs, journalisation
│   │   ├── modules/
│   │   │   ├── iam/         authentification, sessions, mots de passe, invitations
│   │   │   ├── organizations/ établissements, membres, paramètres
│   │   │   ├── academics/   classes, matières, inscriptions
│   │   │   ├── questions/   banque de questions, types, import
│   │   │   ├── exams/       examens, sections, publication, attribution
│   │   │   ├── attempts/    tentatives, réponses, chronomètre, soumission
│   │   │   ├── grading/     correction auto, manuelle et IA ; résultats ; publication
│   │   │   ├── proctoring/  événements, incidents, preuves, décisions
│   │   │   ├── ai/          LLMProvider, prompts, schémas de sortie, quotas
│   │   │   ├── analytics/   statistiques calculées
│   │   │   ├── notifications/
│   │   │   ├── reports/     exports PDF/XLSX/CSV
│   │   │   └── audit/       journal d'audit
│   │   ├── worker.py        tâches Procrastinate (file PostgreSQL)
│   │   └── main.py
│   ├── migrations/          Alembic
│   └── tests/
├── frontend/                Next.js (app/, components/ui, features/*, lib/)
├── migration/               ETL de l'ancienne base MySQL → PostgreSQL
├── docs/
├── legacy/                  ancienne application PHP (déplacée après la migration, jamais supprimée)
└── docker-compose.yml
```

Chaque module suit la même découpe :

| Fichier | Rôle |
|---|---|
| `models.py` | Tables SQLAlchemy |
| `schemas.py` | Entrées et sorties Pydantic |
| `service.py` | Règles métier, transactions ; ne connaît pas HTTP |
| `router.py` | HTTP : validation, autorisation, appel du service |
| `policies.py` | « Qui peut faire quoi sur quelle ressource » |

Un module n'importe que le **service** d'un autre module, jamais son routeur ni ses tables directement.

## 3. Multi-établissements (multi-tenant)

- **Modèle** : base partagée, colonne `organization_id` sur toutes les tables de données métier.
- **Isolation côté serveur, en 3 couches** :
  1. **Contexte de requête** : l'organisation active est dérivée de la session (adhésion vérifiée),
     jamais d'un paramètre client librement choisi.
  2. **Services** : toutes les requêtes passent par des helpers qui ajoutent `organization_id = :org`.
     Un test automatique vérifie que chaque table métier possède la colonne et un index.
  3. **PostgreSQL Row-Level Security** (phase de durcissement) : `SET app.org_id` par transaction,
     politiques `USING (organization_id = current_setting('app.org_id')::uuid)`. Une requête oubliée
     ne peut alors physiquement rien voir d'un autre établissement.
- **Rôles** :
  - `platform_admin` : opérateur ExamSafe. Il gère les établissements, sans accès par défaut aux copies.
  - Par établissement : `org_admin`, `teacher`, `student`.
  - Un utilisateur peut appartenir à plusieurs établissements (table `memberships`).

## 4. Autorisations

Modèle **RBAC + vérification de ressource** :

| Action | Règle |
|---|---|
| Créer, modifier un examen | `teacher` propriétaire ou co-enseignant, ou `org_admin` ; examen non verrouillé (aucune tentative démarrée pour les champs critiques) |
| Voir une copie | Enseignant de l'examen, `org_admin` |
| Démarrer une tentative | Étudiant **attribué** (directement ou via une classe), examen publié, fenêtre ouverte, nombre de tentatives restant |
| Enregistrer une réponse | Propriétaire de la tentative, tentative `in_progress`, **avant l'échéance serveur + tolérance réseau**, question appartenant à la version d'examen de la tentative |
| Noter | Enseignant de l'examen, tentative soumise, résultat non publié (ou ré-ouverture explicite tracée) |
| Voir son résultat | Étudiant propriétaire **et** résultat publié, avec un niveau de détail défini par l'examen |
| Décider d'un incident | Enseignant de l'examen ou `org_admin` |

Les politiques sont des fonctions pures, testées unitairement, appelées par les routeurs.

## 5. Sécurité (conception)

| Sujet | Mesure |
|---|---|
| Mots de passe | **Argon2id** ; longueur ≥ 10 ; vérification contre une liste de mots de passe courants |
| Sessions | Identifiant opaque aléatoire (256 bits) en cookie `HttpOnly`, `Secure` (prod), `SameSite=Lax`. Stocké **haché** en base (révocable : « déconnecter tous les appareils »). Rotation à la connexion. Expiration glissante et absolue. |
| CSRF | Double soumission : cookie `csrf_token` lisible + en-tête `X-CSRF-Token` obligatoire sur toute méthode non sûre ; `SameSite` en plus |
| Injections SQL | ORM et requêtes paramétrées uniquement ; aucune concaténation (règle de lint) |
| XSS | React échappe par défaut ; le texte riche (énoncés) est stocké en format structuré ou en Markdown assaini côté serveur (`nh3`) ; CSP stricte |
| Brute force | Rate limit Redis par IP et par compte sur la connexion et la réinitialisation ; temps de réponse constant (« identifiants invalides ») |
| Uploads | Taille max, type vérifié par signature (magic bytes), ré-encodage des images, noms aléatoires, stockage hors de la racine web, URL signées à durée courte |
| Secrets | Variables d'environnement (`.env` non versionné, `.env.example` versionné) ; aucun secret dans le code |
| En-têtes | HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (caméra et micro limités aux pages d'examen) |
| Audit | Table `audit_log` en ajout seul : connexions, changements de rôle, notes, publications, décisions d'incident, exports |
| Erreurs | Format RFC 9457 (`application/problem+json`), jamais de trace ni de SQL côté client |

**Intégrité des examens** :

- **Horloge serveur** : `attempt.deadline_at = min(started_at + durée, fenêtre de fin)`, figée au démarrage.
  Le client reçoit `deadline_at` et `server_now` et corrige son décalage. Le serveur refuse toute
  écriture après `deadline_at + 30 s` de tolérance réseau.
- **Soumission idempotente** : `UPDATE … WHERE status='in_progress'` dans une transaction avec verrou
  de ligne. Une seconde soumission renvoie le même résultat.
- **Sauvegarde idempotente** : chaque réponse porte un `client_revision` croissant. Le serveur ignore une
  révision plus ancienne (réseau désordonné) et un renvoi n'a pas d'effet.
- **Clôture automatique** : une tâche planifiée soumet les tentatives dont l'échéance est dépassée.
- **Version figée** : au démarrage, la tentative référence un **instantané** du contenu de l'examen
  (`exam_versions`). Modifier l'examen ensuite ne change pas ce que l'étudiant a vu. Toute recorrection
  est explicite et tracée.
- **Aucune bonne réponse** n'est envoyée au client avant la publication des résultats.

## 6. Correction

```
 soumission ─► GradingService.auto_grade(attempt)
                 ├─ QCM, V/F, choix unique, numérique (tolérance), réponse courte exacte
                 │     → règles déterministes, score final, source = "auto"
                 └─ réponse ouverte, réponse courte non exacte
                       → statut "needs_review"
                       → si IA activée : tâche Procrastinate → proposition IA (note, justification,
                         critères trouvés et manquants, incertitude) ; source = "ai_suggestion"
 enseignant ─► valide ou modifie chaque note (source = "manual"), commentaires, annotations
            ─► « Finaliser » la copie → total figé
            ─► « Publier les résultats » de l'examen → visibles par les étudiants + notification
```

- **Barème par question** : points, mode QCM (tout ou rien, ou partiel), pénalité optionnelle, critères
  (rubrique) pour les questions ouvertes.
- **Historique** : chaque note est une ligne `answer_grades` versionnée (qui, quand, source, valeur,
  commentaire). La note effective est la dernière validée par un humain, ou la note automatique pour les
  questions déterministes.
- **Une proposition IA n'est jamais effective** tant qu'un humain ne l'a pas acceptée (contrainte métier
  et test).
- **Qualité de l'IA** : l'écart entre la proposition IA et la note humaine est conservé. Le tableau de
  bord « fiabilité de la correction IA » affiche l'écart moyen et la corrélation par examen, à partir de
  données réelles uniquement.

## 7. IA

> Ce qui a été réellement livré, et ses écarts avec cette cible : [09 — Assistance IA](09-ia.md).

```
ai/
  provider.py      interface LLMProvider { generate_structured(system, user, schema: type[BaseModel]) }
  providers/       anthropic.py · ollama.py · disabled.py
  tasks/           question_generation.py · grading_assist.py · answer_key.py · pedagogy_report.py
  guardrails.py    validation Pydantic, nouvelle tentative bornée, détection d'injection dans les réponses
                   d'élèves, plafonds de tokens et de coût
```

- **Génération de questions** : sujet, texte ou PDF (texte extrait côté serveur) → questions en
  **brouillon** dans la banque, marquées `origin=ai`, **jamais publiées sans validation**.
- **Correction assistée** : prompt = énoncé + corrigé + rubrique + réponse. La réponse de l'élève est
  traitée comme **donnée non fiable** (délimitée, avec instruction explicite d'ignorer toute consigne
  qu'elle contient). Sortie structurée : `{score, max, criteria:[{id, met, evidence}], justification, confidence}`.
- **Analyse pédagogique** : calculée en SQL (taux de réussite par question et par compétence, indices de
  difficulté et de discrimination). Le LLM ne fait que **rédiger** une synthèse à partir de ces chiffres
  réels, sans jamais les inventer.
- **Données envoyées** : ni nom ni e-mail d'étudiant, uniquement le contenu pédagogique. Option
  « IA locale uniquement » par établissement.

## 8. Surveillance

> Ce qui a été réellement livré, et ses écarts avec cette cible : [08 — Surveillance](08-surveillance.md).

### 8.1 Dans le navigateur

```
ProctoringEngine
 ├─ CameraSensor   MediaPipe FaceLandmarker (≈ 2-5 fps, Web Worker)
 │                   → face_count, head_yaw/pitch, iris_offset
 ├─ ObjectSensor   MediaPipe ObjectDetector (≈ 0,5 fps) → cell phone, book (+ person count)
 ├─ AudioSensor    VAD (énergie dans 300-3 400 Hz + durée minimale)
 ├─ BrowserSensor  visibilitychange, blur, fullscreenchange, copy/paste, online/offline
 └─ SignalAggregator
      règles temporelles : « condition vraie pendant ≥ N s sur une fenêtre glissante »
      → émet des ÉVÉNEMENTS {type, started_at, ended_at, confidence, metrics, snapshot?}
      → regroupe, applique un anti-rebond, met en file avec reprise réseau (IndexedDB)
```

Les seuils viennent de la **politique de surveillance de l'examen**, renvoyée par le serveur.

### 8.2 Côté serveur

- `proctoring_events` : stockage brut et immuable.
- `IncidentEngine` regroupe les événements proches (même type, même tentative, écart < 30 s) en
  **incidents** avec gravité indicative, confiance agrégée et preuves.
- **Workflow** : `open → under_review → dismissed | confirmed_minor | confirmed_major`.
  Chaque décision est nominative, commentée et auditée.
- **Aucune sanction automatique.** L'interface affiche en permanence : « Signal automatique, à vérifier ».

### 8.3 Types d'événements et réglages par défaut

| Événement | Condition par défaut | Confiance |
|---|---|---|
| `face_absent` | aucun visage ≥ 5 s | moyenne de détection |
| `multiple_faces` | ≥ 2 visages ≥ 3 s | min des scores |
| `looking_away` | lacet de la tête > 35° ou iris hors axe ≥ 8 s | **faible** (indice seulement) |
| `phone_detected` | `cell phone` ≥ 0,5 sur ≥ 2 images consécutives | score modèle |
| `speech_detected` | parole ≥ 4 s | heuristique |
| `tab_hidden`, `window_blur` | dès 2 s | certaine (événement navigateur) |
| `fullscreen_exit`, `copy`, `paste` | immédiat | certaine |
| `connection_lost` | absence de heartbeat > 20 s | certaine |
| `identity_mismatch` | **option** : uniquement si la vérification biométrique est activée avec consentement | score |

### 8.4 Confidentialité

- **Consentement** et information **avant** l'examen : modules actifs, données collectées, durée de
  conservation, contact DPO.
- Pas de vidéo continue. Captures uniquement sur événement, floutées en miniature dans les listes.
- **Rétention par défaut** : 30 jours après la publication des résultats. Elle est configurable par
  établissement ; la purge est faite par une tâche planifiée et tracée.
- Accès aux preuves : enseignant de l'examen et `org_admin` uniquement. Chaque consultation est journalisée.
- Pas de reconnaissance d'émotions (interdite en éducation par l'AI Act, art. 5).

## 9. Temps réel

- WebSocket `/api/v1/ws` authentifié par cookie de session.
- Canaux : `exam:{id}:monitor` (enseignant : présence, progression, incidents en direct) et
  `user:{id}` (notifications).
- Diffusion multi-instance via Redis pub/sub.
- **Le WebSocket n'est pas indispensable au passage de l'examen** : les sauvegardes passent en HTTP
  (plus simple à rendre idempotent et à reprendre).

## 10. Performance et montée en charge

| Charge | Stratégie |
|---|---|
| Sauvegardes d'examen (pic : 500 étudiants × 1 requête / 10 s ≈ 50 req/s) | Endpoint léger : 1 UPSERT indexé `(attempt_id, question_id)` ; anti-rebond côté client (2 s) |
| Démarrage simultané d'un examen | Instantané d'examen précalculé à la publication et mis en cache Redis |
| Statistiques | Requêtes agrégées indexées ; vues matérialisées rafraîchies par le worker si nécessaire |
| IA, exports, rapports | Toujours asynchrones (job + notification) |
| Vision | 100 % dans le navigateur : le serveur ne reçoit que des événements |

Mise à l'échelle : plusieurs réplicas de l'API derrière un reverse proxy (sans état ; sessions en base
avec cache Redis), worker séparé, PostgreSQL managé avec réplica de lecture si nécessaire.

## 11. Contrat d'API (extrait)

```
POST   /api/v1/auth/login | logout | password/forgot | password/reset
GET    /api/v1/auth/me
GET    /api/v1/organizations/current/stats
CRUD   /api/v1/users · /classes · /subjects · /questions · /exams
POST   /api/v1/exams/{id}/publish | archive | duplicate
GET    /api/v1/student/exams                     (examens attribués, par état)
POST   /api/v1/exams/{id}/attempts               (démarrer → attempt + snapshot + deadline)
PUT    /api/v1/attempts/{id}/answers/{qid}       (idempotent, client_revision)
POST   /api/v1/attempts/{id}/submit
POST   /api/v1/attempts/{id}/proctoring/events   (lot)
GET    /api/v1/exams/{id}/submissions            · PUT /api/v1/answers/{id}/grade
POST   /api/v1/exams/{id}/results/publish
GET    /api/v1/incidents · POST /api/v1/incidents/{id}/decision
POST   /api/v1/ai/questions/generate · POST /api/v1/ai/grading/{attempt_id}
```

La documentation OpenAPI complète est générée automatiquement sur `/api/docs` en développement.
