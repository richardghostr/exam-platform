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

## Implémentation (13/12/2026)

Commande : `python -m app.cli migrate-legacy [--dry-run] [--org-name …] [--org-slug …] [--timezone Europe/Paris]`.
Code : `backend/app/modules/legacy/` (`source.py` lit MySQL, `migrate.py` transforme, `models.py` porte
`legacy_id_map`). Tests : `backend/tests/test_legacy_migration.py` (jeu de données reproduisant les cas réels
de la v1, connexion avec l'ancien mot de passe, idempotence).

### Écarts assumés par rapport au plan ci-dessus

| Plan | Réalisé | Raison |
|---|---|---|
| L'admin principal devient administrateur de la plateforme | **Non** : les admins v1 deviennent administrateurs de l'établissement | Ne jamais élever un privilège automatiquement ; `create-platform-admin` reste l'unique voie |
| `pg_dump` automatique avant migration | Commande documentée dans le README, à lancer avant | Le conteneur de l'API n'embarque pas les outils clients PostgreSQL ; `--dry-run` permet de tout vérifier sans écrire |
| Conteneur MySQL dédié (profil `migration`) | Lecture du conteneur `legacy-mysql` dans une transaction `READ ONLY` | Même garantie (MySQL refuse toute écriture), sans copie supplémentaire |
| Incidents de surveillance migrés, images copiées | Depuis le jalon 8 : incidents repris **à revoir**, sans image. Leur description et leurs notes v1 vont dans `incidents.summary`. Un incident `reviewed` devient `under_review`, car la v1 ne dit pas ce qui a été décidé. Types `face_mismatch`, `inactivity` et `shortcut_blocked` : sans équivalent, laissés dans la v1. Incidents d'examens dont les résultats sont publiés depuis plus longtemps que le délai de conservation : laissés dans la v1 | La v2 ne stocke aucune image (doc 08). Un incident hors délai serait effacé par la purge suivante. Rien n'est perdu, puisque la base v1 n'est jamais modifiée |

### Règles de conversion ajoutées en cours de route

- **Dates** : MySQL stocke des dates sans fuseau ; elles sont lues en heure de Paris (fuseau de PHP dans
  la v1). La v1 mélangeait l'heure de PHP (`date()`) et l'UTC de MySQL (`NOW()`), d'où des fins de copie
  « avant » leur début : elles sont ramenées au début et signalées. Le défaut est corrigé dans la v1
  (`legacy/includes/db.php` aligne le fuseau de la session MySQL sur celui de PHP).
- **Examen sans classe ni inscription** : ouvert à tous les étudiants en v1 ; attribué individuellement à
  chaque étudiant migré pour garder le même comportement.
- **Fin d'examen antérieure à son début** : fermeture fixée à l'ouverture + durée, signalée.
- **Réponse courte sans réponse attendue** (la v1 n'en stockait pas) : question migrée en brouillon ; les
  réponses des étudiants vont à l'enseignant au lieu de recevoir un 0 automatique.
- **Copie jamais remise** : remise d'office à son échéance et corrigée par le moteur de la v2 (rédactions et
  réponses courtes soumises à l'enseignant) ; si l'examen est encore ouvert, elle reste reprenable.
- **Copie corrigée en v1** : notes conservées telles quelles et historisées (`answer_grades`, source
  `manual` si un correcteur est connu) ; publiée, car l'étudiant voyait déjà sa note en v1. Le score est
  recalculé comme somme des notes ; tout écart de plus de 0,5 point de pourcentage avec le score v1 est signalé.
- **Mot de passe** : empreinte bcrypt conservée ; re-hachée en Argon2id à la première connexion. Une
  empreinte non reconnue est signalée (l'utilisateur passera par « mot de passe oublié »).

### Exécution sur la base de développement

Simulation puis migration réelle : 23 comptes, 5 matières (+ 5 cours fusionnés), 8 examens, 13 questions,
14 options, 5 copies, 5 réponses, 6 notifications et 8 entrées de journal repris ; 21 écarts, tous
expliqués ci-dessus. Contrôles : connexion à la v2 avec un mot de passe de la v1, note identique à la v1
(90 %, commentaire de l'enseignant conservé) ; seconde exécution sans aucune création.
