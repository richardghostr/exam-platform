# 05 — Stratégie de migration des données

## Principes

1. **L'ancienne base n'est jamais modifiée.** Le fichier `exam_platform.sql` est chargé dans un conteneur
   MySQL **temporaire** (profil Docker `migration`), en lecture seule pour l'ETL.
2. La migration est un **script idempotent** (`migration/migrate_legacy.py`) : relancé, il ne crée pas
   de doublons, grâce à la table `legacy_id_map`.
3. Elle s'exécute dans **une seule transaction PostgreSQL**. En cas d'erreur, rien n'est écrit.
4. Un **rapport** (`migration/report.json` + affichage console) liste les éléments migrés, ignorés et
   anomaliques, avec leur raison.

## Volumes constatés dans le dump

5 utilisateurs, 5 examens, 7 questions, 8 options, 2 tentatives, 3 sessions, 5 cours, 5 matières.
Les tables de réponses (`user_answers`, `question_answers`) et de résultats (`exam_results`) sont
**vides** dans le dump.

> ⚠️ Le dump contient des e-mails et des hachages réels. Si une base de production plus récente existe,
> il faut l'exporter (`mysqldump`) et l'utiliser comme source à la place du fichier du dépôt.

## Mapping

| Ancien | Nouveau | Règles |
|---|---|---|
| — | `organizations` | Création d'un établissement « ExamSafe (historique) » qui reçoit toutes les données |
| `users` | `users` + `memberships` | `role` → membership (`admin` → `org_admin` + `is_platform_admin` pour l'admin principal) ; `full_name` ou `first_name` / `last_name` : valeurs par défaut (`user_firstname`) remplacées par une partie de l'e-mail ; `status` `suspended` → `disabled` |
| `users.password` (bcrypt `$2y$`) | `users.password_hash` | **Conservé tel quel** : le vérificateur accepte bcrypt et **re-hache en Argon2id** à la première connexion réussie. Les utilisateurs gardent leur mot de passe. |
| `subjects`, `courses` | `subjects` | Fusion par nom ; `course_code` → `code` |
| `classes`, `class_enrollments`, `user_classes` | `classes`, `class_members` | Dédoublonnage (user, class) entre les deux tables d'inscription |
| `exams` | `exams` + `exam_sections` (1 section par défaut) + `exam_assignments` (depuis `exam_classes`, `exam_enrollments`) | `status` : `draft` → `draft`, `published` / `scheduled` → `published`, `completed` → `closed` ; propriétaire = `teacher_id` ou, à défaut, `created_by` ; les 5 drapeaux `enable_*` et `proctoring_settings` → `proctoring_policy` |
| `questions` | `questions` (origin=`legacy`) + `exam_items` | `question_type` (ou `type`) normalisé ; `points` → `exam_items.points` et `default_points` ; ordre : `question_order` ou id |
| `question_options` | `question_options` | position par ordre d'id |
| `exam_attempts` | `attempts` | `completed` → `submitted` (ou `graded` si un score existe) ; `deadline_at` recalculé = start + durée ; un `exam_version` « legacy » est généré à partir des questions actuelles |
| `user_answers`, `question_answers`, `student_answers` | `answers` + `answer_grades` (source=`auto` ou `manual`) | Fusion des 3 sources ; en cas de conflit, la plus récente (`updated_at`) l'emporte et le conflit est consigné dans le rapport |
| `exam_results` | Champs de score de `attempts` | Rattaché par (exam, user, completed_at ≈ end_time) |
| `proctoring_incidents`, `proctoring_images` | `incidents` (+ `proctoring_events` synthétique) | `status` : `pending` → `open`, `reviewed` → `under_review`, `dismissed` → `dismissed` ; images copiées si elles existent sur disque |
| `notifications` | `notifications` | — |
| `activity_logs` | `audit_log` | — |
| `settings` | `organizations.settings` | Clés connues seulement |
| `face_descriptors` | **non migré** | Donnée biométrique collectée sans cadre clair : supprimée (minimisation RGPD), consigné dans le rapport |
| `roles`, `question_types`, `user_preferences` | Constantes du code / `users.locale` | — |

## Contrôles automatiques après migration

- Nombre d'enregistrements source et cible par entité (écarts justifiés dans le rapport).
- Aucune réponse sans question, aucune tentative sans examen ni étudiant (contraintes FK).
- Pour chaque tentative migrée, `score_points` recalculé = somme des notes migrées.
- Connexion de test : un compte migré se connecte avec son ancien mot de passe (test d'intégration
  utilisant une empreinte bcrypt).
- Orphelins (ex. `exam_attempts.exam_id` inexistant) : ignorés et listés.

## Retour arrière

- Avant migration : `pg_dump` automatique de la base cible.
- La migration n'écrit que dans la nouvelle base. **Retour arrière = restauration du dump.**
  L'ancienne application et sa base restent intactes et réutilisables tant que la bascule n'est pas validée.
- Après validation, l'application PHP est déplacée dans `legacy/` (conservée dans le dépôt et l'historique Git).
