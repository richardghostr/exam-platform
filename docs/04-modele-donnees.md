# 04 — Modèle de données (PostgreSQL)

## Conventions

- **Clés** : `id uuid` (v7, triables dans le temps). Un id ne révèle ni le volume de données ni l'ordre
  de création, et il est impossible de deviner l'id d'un autre étudiant.
- **Horodatage** : `created_at` et `updated_at` en `timestamptz` (UTC en base, fuseau de l'établissement
  à l'affichage).
- Toute table métier porte `organization_id uuid NOT NULL REFERENCES organizations` + index.
- **Énumérations** : `text` + `CHECK`. Cela évite les types ENUM PostgreSQL, difficiles à faire évoluer.
- **Suppression** : `ON DELETE RESTRICT` par défaut ; `deleted_at` (suppression logique) pour les
  entités référencées par des résultats ; les données personnelles sont **anonymisées**, pas supprimées
  en cascade.
- **Points** : `numeric(8,2)`, jamais en `float`.

## Schéma relationnel

```
organizations ─┬─< memberships >── users ──< sessions
               │                     │
               ├─< classes ─< class_members >─┘
               ├─< subjects
               ├─< questions ─< question_options
               │      └── (subject, tags, difficulty, origin)
               ├─< exams ─┬─< exam_sections ─< exam_items >── questions
               │          ├─< exam_assignments (class | user)
               │          ├─< exam_versions (instantané JSON figé à la publication)
               │          └─< attempts ─┬─< answers ─< answer_grades
               │                        ├─< proctoring_events
               │                        └─< incidents ─< incident_decisions
               ├─< notifications
               ├─< ai_jobs
               └─< audit_log
```

## Tables

### Identité et établissements

| Table | Colonnes principales | Contraintes et index |
|---|---|---|
| `organizations` | id, name, slug, status (`active`, `suspended`), settings jsonb (sécurité, surveillance par défaut, rétention, IA), created_at | `slug` unique |
| `users` | id, email (citext), password_hash, first_name, last_name, avatar_path, locale, timezone, is_platform_admin, status (`active`, `disabled`), email_verified_at, last_login_at, deleted_at | `email` unique (hors supprimés) |
| `memberships` | id, organization_id, user_id, role (`org_admin`, `teacher`, `student`), status, student_number | unique (organization_id, user_id) |
| `sessions` | id, user_id, token_hash, organization_id (active), csrf_secret, ip, user_agent, created_at, last_seen_at, expires_at, revoked_at | `token_hash` unique ; index (user_id) |
| `auth_tokens` | id, user_id, purpose (`password_reset`, `invitation`, `email_verify`), token_hash, expires_at, used_at | usage unique |

### Organisation pédagogique

| Table | Colonnes principales | Contraintes |
|---|---|---|
| `subjects` | id, organization_id, name, code | unique (org, code) |
| `classes` | id, organization_id, name, academic_year, subject_id?, archived_at | unique (org, name, academic_year) |
| `class_members` | class_id, user_id, role (`student`, `teacher`) | PK (class_id, user_id) |

### Banque de questions

| Table | Colonnes principales | Contraintes |
|---|---|---|
| `questions` | id, organization_id, owner_id, subject_id?, type, stem (texte riche assaini), explanation, default_points, difficulty (1-5), tags text[], competencies text[], settings jsonb (tolérance numérique, réponses acceptées, sensibilité à la casse, rubrique…), origin (`manual`, `ai`, `import`, `legacy`), status (`draft`, `ready`, `archived`), version | `type` ∈ {single_choice, multiple_choice, true_false, short_answer, numeric, essay, matching, ordering} ; index GIN (tags) ; index plein texte sur `stem` |
| `question_options` | id, question_id, position, text, is_correct, feedback | unique (question_id, position) |

### Examens

| Table | Colonnes principales | Contraintes |
|---|---|---|
| `exams` | id, organization_id, owner_id, subject_id?, title, description, instructions, status (`draft`, `scheduled`, `published`, `closed`, `archived`), opens_at, closes_at, duration_minutes, max_attempts, passing_score_pct, shuffle_questions, shuffle_options, results_policy jsonb (quand et quoi montrer), proctoring_policy jsonb, published_at, archived_at | `closes_at > opens_at` ; `duration_minutes` entre 1 et 1 440 |
| `exam_sections` | id, exam_id, position, title, instructions, random_pick_count? | — |
| `exam_items` | id, section_id, question_id, position, points, scoring jsonb (mode QCM, pénalité) | unique (section_id, position) |
| `exam_assignments` | id, exam_id, class_id?, user_id? | CHECK : exactement un des deux est renseigné |
| `exam_versions` | id, exam_id, version, snapshot jsonb (énoncés, options **sans** solutions), answer_key jsonb (solutions, côté serveur seulement), created_at | unique (exam_id, version) |
| `exam_staff` | exam_id, user_id, role (`owner`, `grader`) | co-enseignants et correcteurs |

### Passage et correction

| Table | Colonnes principales | Contraintes |
|---|---|---|
| `attempts` | id, organization_id, exam_id, exam_version_id, user_id, number, status (`in_progress`, `submitted`, `graded`, `published`, `voided`), started_at, deadline_at, submitted_at, submit_reason (`user`, `timeout`, `closed`, `exit_code`, `exit_limit`), question_order jsonb, ip, user_agent, score_points, max_points, score_pct, passed, graded_at, published_at | unique (exam_id, user_id, number) ; **index unique partiel** (exam_id, user_id) WHERE status = 'in_progress' : une seule tentative en cours |
| `answers` | id, attempt_id, question_id, response jsonb (`{selected:[…]}`, `{text}`, `{value}`), client_revision, saved_at, flagged | unique (attempt_id, question_id) |
| `answer_grades` | id, answer_id, source (`auto`, `ai_suggestion`, `manual`), points, max_points, feedback, details jsonb (critères, justification et confiance de l'IA), grader_id?, accepted bool, created_at | ajout seul : l'historique complet est conservé |
| `attempt_comments` | id, attempt_id, author_id, body, created_at | commentaire général sur la copie |

### Surveillance

> Implémentation : `incident_events` est remplacée par `proctoring_events.incident_id`, `proctoring_consents` par `attempts.proctoring_consent_at`, et la source `device` (capteur indisponible) a été ajoutée. Voir [08 — Surveillance](08-surveillance.md#6-écarts-avec-la-cible-et-travail-reporté).

| Table | Colonnes principales | Contraintes |
|---|---|---|
| `proctoring_events` | id, organization_id, attempt_id, type, source (`camera`, `audio`, `browser`, `network`, `server`), started_at, ended_at, confidence numeric(4,3), metrics jsonb, snapshot_path?, received_at | index (attempt_id, started_at) ; immuable |
| `incidents` | id, organization_id, attempt_id, type, severity (`info`, `low`, `medium`, `high`), confidence, first_at, last_at, event_count, status (`open`, `under_review`, `dismissed`, `confirmed_minor`, `confirmed_major`) | index (organization_id, status) |
| `incident_events` | incident_id, event_id | PK composite |
| `incident_decisions` | id, incident_id, decided_by, decision, comment, created_at | ajout seul |
| `proctoring_consents` | id, attempt_id, user_id, modules text[], policy_version, accepted_at, ip | preuve de l'information et du consentement |

### Transverse

| Table | Colonnes principales |
|---|---|
| `attempt_exit_codes` | id, organization_id, attempt_id, salt, code_hash (SHA-256, jamais le code), created_by, created_at, expires_at, failed_attempts, used_at, revoked_at | **index unique partiel** (attempt_id) WHERE used_at IS NULL AND revoked_at IS NULL : un seul code actif par copie ([11](11-mode-securise.md)) |
| `attempt_grants` | id, organization_id, exam_id, user_id, granted_by, reason, created_at | tentative supplémentaire accordée, motif obligatoire ; ajout seul |
| `notifications` | id, organization_id, user_id, type, title, body, link, read_at, created_at |
| `ai_jobs` | id, organization_id, kind (`grading_suggestion`, `question_generation`), status (`succeeded`, `failed`), provider, model, input_tokens, output_tokens, entity_id (copie ou lot de questions), error, created_by, created_at. Journal d'appels : ni prompt ni réponse stockés (la suggestion elle-même est dans `answer_grades.details`) |
| `reports` | id, organization_id, kind, params jsonb, status, file_path, created_by, created_at, expires_at |
| `audit_log` | id, organization_id?, actor_id?, action, entity_type, entity_id, before jsonb, after jsonb, ip, created_at (ajout seul) |
| `legacy_id_map` | legacy_table, legacy_id, new_id : traçabilité de la migration |

## Règles de conservation (par défaut, configurables par établissement)

| Donnée | Durée |
|---|---|
| Copies, notes, résultats | Durée de la scolarité + 1 an, puis anonymisation |
| Captures de surveillance | 30 jours après la publication des résultats, sauf incident confirmé (durée du recours) |
| Événements de surveillance (sans image) | 1 an |
| Journal d'audit | 3 ans |
| Sessions expirées, jetons | Purge quotidienne |

## Correspondance avec l'ancien schéma

Voir [05-migration.md](05-migration.md).
