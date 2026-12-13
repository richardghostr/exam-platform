# 01 — Audit de l'application ExamSafe historique (PHP)

> Date : 13/12/2026. Périmètre : intégralité du dépôt hors bibliothèques tierces (`vendor/`, `libs/`).
> **Méthode** : lecture du code, traçage des appels (pages → AJAX → SQL), comparaison du schéma SQL
> avec les tables réellement utilisées, recherche des liens et inclusions cassés.
> **Limite** : PHP et MySQL ne sont plus installés sur la machine. L'application n'a donc pas été exécutée.
> Les états « cassé » ci-dessous sont démontrés par le code (fichier, table ou colonne inexistants),
> pas par une exécution.

---

## 1. Synthèse

ExamSafe possède une **base fonctionnelle large** : 3 rôles, création d'examens, passage chronométré,
surveillance multimodale, incidents et rapports. En revanche, une grande partie de cette largeur est
**en façade** :

| Constat | Gravité |
|---|---|
| **La correction manuelle ne fonctionne pas** : les formulaires envoient vers `grade-question.php`, `grade-submission.php`, `save-teacher-notes.php` et `send-feedback.php`, qui n'existent pas. | Bloquant |
| **N'importe qui peut s'inscrire comme administrateur** : `register.php` prend `$_POST['role']` sans validation. | Critique |
| **Un étudiant peut écrire dans la tentative d'un autre** : `ajax/save-answer.php` lit `user_id` depuis le POST. | Critique |
| **Identifiants SMTP Gmail commités** dans `includes/config.php`, ainsi que des e-mails et hachages réels dans `exam_platform.sql`. | Critique |
| **Le schéma SQL ne correspond plus au code** : 9 tables utilisées n'existent pas dans le dump. | Bloquant |
| **Statistiques fictives** : `student/exam-result.php` génère compétences, temps par question et moyenne de classe avec `rand()`. Graphiques admin codés en dur. | Élevée |
| **`assets/js/face-api.min.js` est un simulateur** qui produit des détections aléatoires (`Math.random()`). | Élevée |
| La page d'examen charge deux scripts de surveillance concurrents qui redéclarent les mêmes `const` : le second plante au chargement. | Élevée |
| Le suivi du regard (WebGazer) n'est utilisé que dans `test/` : **il n'est pas en production**. | Moyenne |

**Conclusion** : on ne peut pas faire évoluer l'existant de façon incrémentale à coût raisonnable. Les
concepts métier sont bons et doivent être conservés, mais le code, le schéma et la surveillance
doivent être reconstruits.

---

## 2. Audit fonctionnel — cartographie

Légende de l'état : ✅ fonctionne d'après le code · ⚠️ partiel ou fragile · ❌ cassé ou absent · 🎭 factice.
Légende de la décision : **C** conserver · **A** améliorer · **R** remplacer · **S** supprimer.

### 2.1 Comptes et accès

| Fonctionnalité | Fonctionnement actuel | Rôles | Fichiers | État | Limites | Décision |
|---|---|---|---|---|---|---|
| Connexion | Session PHP, `password_verify`, connexion par username ou email | Tous | `login.php`, `admin/login.php`, `includes/auth.php` | ✅ | Pas de `session_regenerate_id` (fixation de session), pas de limitation de tentatives | **R** |
| « Se souvenir de moi » | Jeton selector/validator | Tous | `includes/auth.php` | ❌ | Table `user_tokens` absente du schéma | **R** (session longue sécurisée) |
| Inscription | Formulaire public, choix du rôle | Public | `register.php` | ⚠️ | **Rôle non validé** : inscription admin possible ; enseignants auto-inscrits sans validation | **R** (invitation par établissement) |
| Mot de passe oublié | 2 implémentations concurrentes | Tous | `forgot-password.php`, `reset-password.php`, `includes/auth.php` | ❌ | Colonnes `reset_token*` et table `user_tokens` absentes ; injection SQL sur l'email | **R** |
| Profil | Nom, bio, photo, mot de passe | Tous | `*/profile.php` | ✅ | Upload sans contrôle de type MIME fiable | **A** |
| Préférences | Thème, langue, accessibilité… | Étudiant | `student/settings.php`, `user_preferences` | ⚠️ | Liens vers `change-password.php` et `account-activity.php` inexistants | **A** |

### 2.2 Administration

| Fonctionnalité | Fonctionnement actuel | Fichiers | État | Limites | Décision |
|---|---|---|---|---|---|
| Tableau de bord | Compteurs + graphiques Chart.js | `admin/index.php` | ⚠️🎭 | Un graphique codé en dur (`[28, 40, 32]`) | **R** |
| Gestion des utilisateurs | Liste, ajout, édition, (dés)activation, suppression | `admin/users.php`, `add-user.php`, `edit-user.php` | ⚠️ | **Injection SQL** (`$_GET['id']` non converti), actions destructives en GET sans CSRF ; pas d'import en masse | **R** |
| Gestion des examens (admin) | Copie des pages enseignant | `admin/*-exam.php`, `*-question*.php` | ⚠️ | Code dupliqué avec `teacher/` | **R** (une seule implémentation, autorisations par rôle) |
| Paramètres globaux | Table clé/valeur `settings` | `admin/settings.php` | ✅ | Paramètres de surveillance globaux mais pas par établissement | **A** |
| Incidents de surveillance | Liste filtrée, changement de statut + notes | `admin/proctoring-incidents.php` | ✅ | Pas de preuve structurée, pas de niveau de confiance, pas d'historique de décision | **R** |
| Rapports | PDF (TCPDF), Excel (PhpSpreadsheet), CSV | `admin/reports.php`, `generate_report.php`, `download_report.php`, `save_report.php` | ⚠️ | Table `generated_reports` absente ; graphique mensuel codé en dur | **A** |
| Statistiques d'inscription | JSON | `ajax/daily-registrations.php` | ⚠️ | **Accessible sans authentification** | **R** |
| Classes, matières, cours | Tables présentes | — | ❌ | **Aucune interface de gestion** : les classes doivent être créées en SQL | **R** |
| Établissements | — | — | ❌ | Inexistant | **Nouveau** |

### 2.3 Enseignant

| Fonctionnalité | Fonctionnement actuel | Fichiers | État | Limites | Décision |
|---|---|---|---|---|---|
| Tableau de bord | Compteurs, examens récents | `teacher/index.php` | ⚠️ | Lien vers `grade-exam.php` inexistant | **R** |
| Créer un examen | Formulaire : titre, durée, dates, seuil de réussite, options de surveillance, classes | `teacher/create-exam.php` | ✅ | Pas de sections, pas de prévisualisation, pas de programmation de publication | **A** |
| Modifier un examen | Formulaire | `teacher/edit-exam.php` | ✅ | — | **A** |
| Activer, désactiver, supprimer | Actions GET | `teacher/manage-exams.php` | ⚠️ | **Injection SQL contournant le contrôle de propriété** (§3.3) ; écrit `status='inactive'`, valeur hors de l'enum de la colonne | **R** |
| Ajouter ou modifier des questions | QCM, choix unique, vrai/faux, réponse courte, essai ; image | `teacher/add-questions.php`, `edit-question.php` | ⚠️ | **Aucun contrôle de propriété de l'examen** (IDOR) ; 9 types déclarés en base, 5 gérés | **R** |
| Banque de questions | — | — | ❌ | Les questions sont liées à un seul examen (`questions.exam_id`), sans réutilisation possible | **Nouveau** |
| Voir les résultats d'un examen | Liste des tentatives | `teacher/view-results.php` | ✅ | — | **A** |
| Voir une copie | Réponses, points | `teacher/view-submission.php` | ✅ | Affichage seul | **A** |
| **Correction manuelle** | Formulaire de points + feedback | `view-submission.php`, `grade-exams.php` | ❌ | **Les 5 cibles de formulaire n'existent pas** ; `grade-exams.php` contient un barème fictif et une « sauvegarde simulée » | **R (priorité)** |
| Export des résultats | Excel | `teacher/export-results.php` | ⚠️ | Aucun contrôle de propriété : n'importe quel enseignant exporte n'importe quel examen | **A** |
| Incidents | Liste des incidents de ses examens | `teacher/proctoring-incidents.php` | ✅ | idem admin | **R** |
| Rapports | Statistiques et graphiques | `teacher/reports.php` | ⚠️ | 1 338 lignes mêlant SQL et HTML | **R** |

### 2.4 Étudiant

| Fonctionnalité | Fonctionnement actuel | Fichiers | État | Limites | Décision |
|---|---|---|---|---|---|
| Tableau de bord | Examens à venir, résultats, notifications | `student/index.php` | ✅ | — | **R** (UX) |
| Liste des examens | Examens des classes de l'étudiant | `student/exams.php` | ✅ | — | **A** |
| **Passage d'examen** | Création de la tentative, chronomètre calculé à partir de `start_time` (bien), sauvegarde AJAX par question | `student/take-exam.php`, `ajax/save-answer.php` | ⚠️ | IDOR sur `user_id` ; pas de contrôle de temps à la sauvegarde ; question non rattachée à l'examen vérifiée ; pas de mode hors ligne | **R** |
| Soumission | 2 voies concurrentes | `ajax/finish-exam.php`, `student/submit-exam.php` | ⚠️ | `submit-exam.php` écrit dans `student_answers` (table absente) ; `finish-exam.php` non transactionnel (double soumission possible) | **R** |
| Correction automatique | Exact match QCM (tout ou rien), à la sauvegarde | `ajax/save-answer.php` | ✅ | Pas de points partiels ; questions ouvertes comptées 0 et tentative « terminée » quand même : le score affiché est faux | **R** |
| Résultat détaillé | Score, réponses, recommandations, graphiques | `student/exam-result.php` | 🎭 | Compétences, temps et moyenne de classe **générés aléatoirement** ; partage par e-mail ou PDF (`includes/share_results.php`) dépend d'un TCPDF absent de `vendor/` | **R** |
| Historique des résultats | Liste | `student/results.php` | ✅ | Visibilité non conditionnée à une publication par l'enseignant | **A** |
| Notifications | Table `notifications` | header étudiant | ⚠️ | `dashboard.js` appelle 7 endpoints inexistants | **R** |

### 2.5 Surveillance (proctoring)

| Module | Technologie | En production ? | État | Décision |
|---|---|---|---|---|
| Visage : présence et identité | face-api.js 0.22.2 (TinyFaceDetector + descripteur 128-D, seuil euclidien 0,6) | Oui | ⚠️ conflit avec le faux `face-api.min.js` local | **R** |
| Expressions « suspectes » | face-api `withFaceExpressions`, « surprised » ou « angry » > 0,7 → incident | Oui | 🎭 sans fondement | **S** |
| Regard | WebGazer, calibration | **Non** (`test/` uniquement) | ❌ | **R** |
| Objets | COCO-SSD 2.2.2 + TF.js 3.18 | Oui | ⚠️ (§4.3) | **R** |
| Audio | Volume moyen FFT > 0,2, 3 fois de suite | Oui | ⚠️ | **R** |
| Écran et onglet | `visibilitychange`, inactivité > 30 s | Oui | ✅ simple | **A** |
| Image de référence | Capture au démarrage | Oui | ✅ | **A** (opt-in) |
| Captures d'incident | Image base64 → disque | Oui | ❌ `ajax/save-incident-image.php` inclut un fichier inexistant | **R** |
| Partage d'écran | `getDisplayMedia` | Non | ❌ | à évaluer (§4.6) |

### 2.6 Divers

| Élément | État | Décision |
|---|---|---|
| Site vitrine (`index`, `features`, `pricing`, `about`, `contact`) | ✅ ; liens vers `privacy`, `terms`, `cookies` et `gdpr` inexistants | **A** (refaire, ajouter les pages légales) |
| `api/` (auth, exams, proctoring, results, save-answers) | **Code mort** : appelé par aucune page ; `save-answers.php` inclut un fichier inexistant | **S** (remplacé par la nouvelle API) |
| `test/` | Prototypes, endpoints d'écriture de fichiers **sans authentification** | **S** |
| `ajax/create-ping-file.php` | Écrit un fichier PHP sur le serveur | **S** |
| Exports Word et PowerPoint (`libs/PHPWord`, `libs/PHPPresentation`) | Non utilisés par les pages | **S** |

---

## 3. Audit technique et sécurité

### 3.1 Architecture et qualité

- **Pas d'architecture** : chaque page PHP mélange contrôle d'accès, SQL, logique métier, HTML, CSS et JS.
  7 fichiers dépassent 1 000 lignes.
- **Duplication** : `admin/` et `teacher/` contiennent 12 paires de fichiers presque identiques ;
  `assets/js/proctoring.js` et `proctoring-system.js` sont identiques à 6 lignes près et **chargés ensemble**.
- **Trois sources de vérité pour les réponses** (`user_answers`, `question_answers`, `student_answers`)
  et **trois pour le score** (`exam_attempts.score`, `exam_results.score`, `exam_sessions.total_score`).
- **Schéma** : 0 contrainte référentielle déclarée dans les CREATE ; colonnes mal typées
  (`exam_sessions.attempt_id` en `timestamp`, `users.phone` en `double`, booléens en `text`) ;
  doublons (`exams.teacher_id` / `created_by`, `is_proctored` / `proctoring_enabled`,
  `questions.question_type` / `type` / `question_type_id`, `users.role` / `role_id`).
- **Dépendances** : `vendor/` (≈ 2 800 fichiers) et `libs/` (≈ 1 500 fichiers) commités ; triple source
  pour PhpSpreadsheet et TCPDF ; `phpoffice/phpexcel` abandonné ; nombreux CDN sans SRI
  (TinyMCE avec une clé exposée, jQuery, Font Awesome kit, TF.js 3.18 de 2022).
- **Gestion des erreurs** : `display_errors=1`, messages SQL renvoyés au client (`'Erreur: ' . $e->getMessage()`).
- **Tests** : aucun. **CI** : aucune. **`.gitignore`** : absent (uploads, logs et photos de profil commités).

### 3.2 Tables utilisées par le code mais absentes du schéma

`student_answers`, `answer_options`, `user_tokens`, `proctoring_settings`, `proctoring_reference_images`,
`detected_objects`, `generated_reports`, `question_matches`, `question_associations`.
**Une installation neuve à partir du dump est donc non fonctionnelle.**

### 3.3 Vulnérabilités

| # | Vulnérabilité | Emplacement | Impact |
|---|---|---|---|
| V1 | Secrets commités (mot de passe d'application Gmail) | `includes/config.php:8-9` | Prise de contrôle du compte d'envoi. **À révoquer immédiatement.** |
| V2 | Élévation de privilège à l'inscription | `register.php:27` | N'importe qui devient administrateur |
| V3 | IDOR écriture de réponses | `ajax/save-answer.php` (`user_id` depuis le POST) | Modifier la copie d'un autre étudiant |
| V4 | Injection SQL | `admin/users.php:15`, `teacher/manage-exams.php:15` (contrôle `bind_param("ii")` contournable par `"5 OR 1=1"`), `forgot-password.php:28`, `*/edit-question.php:156` | Lecture et modification de la base |
| V5 | Absence de CSRF | partout (`generate_csrf_token` jamais utilisé) ; suppressions en GET | Suppression d'utilisateurs ou d'examens via un lien piégé |
| V6 | IDOR enseignant | `teacher/add-questions.php`, `edit-question.php`, `export-results.php` | Modifier ou exporter les examens d'autres enseignants |
| V7 | XSS stocké probable | ≈ 160 `echo $row['…']` non échappés | Exécution de script chez l'enseignant ou l'admin (noms, réponses) |
| V8 | Endpoints sans authentification | `ajax/daily-registrations.php`, `ajax/create-ping-file.php`, `test/*.php` | Fuite de données, écriture de fichiers |
| V9 | Session | pas de régénération d'ID, cookie non `secure`, pas de limitation de tentatives | Fixation de session, force brute |
| V10 | Données personnelles dans Git | `exam_platform.sql` (e-mails réels, hachages), `uploads/profiles/*.png`, `student/incident_log.txt` | Non-conformité RGPD |
| V11 | Uploads | répertoire `0777`, type déduit de l'extension | Dépôt de fichiers arbitraires |

### 3.4 Risques propres aux examens

| Risque | Situation actuelle |
|---|---|
| Modification des réponses après soumission | Bloquée par `status='in_progress'` ✅ |
| Réponses après la fin du temps | **Possible** : aucune vérification de temps à la sauvegarde |
| Falsification de la durée | Temps restant calculé côté serveur à l'ouverture ✅, mais jamais vérifié ensuite |
| Soumissions multiples | Vérification puis mise à jour non atomiques : course possible |
| Accès aux bonnes réponses | `is_correct` des options n'est pas envoyé au client ✅ (à conserver) |
| Résultats d'autres étudiants | Partiellement protégé ; pas de notion de publication |
| Modification non autorisée des notes | Pas de journal d'audit |

---

## 4. Audit scientifique des algorithmes

### 4.1 Présence et identité du visage (face-api.js)

- **Projet abandonné** depuis 2020, fondé sur TF.js 1.x. TinyFaceDetector est rapide mais peu robuste
  (faible luminosité, angle, peaux foncées sous-représentées dans les jeux d'entraînement de l'époque).
- **Vérification d'identité** : distance euclidienne < 0,6 sur des descripteurs 128-D. C'est le seuil
  par défaut, sans calibration. Il n'y a aucune agrégation temporelle : **une seule image ratée
  déclenche un incident**.
- La comparaison est faite **dans le navigateur** : un étudiant peut la neutraliser. La reconnaissance
  faciale relève des **données biométriques (RGPD art. 9)** : elle exige une base légale explicite,
  une analyse d'impact (AIPD) et une alternative.
- **Fréquence** : un incident et une capture toutes les 3 s tant que la condition dure. Cela inonde la
  base et l'enseignant, sans regroupement.

### 4.2 Expressions faciales

Classer « surprise » ou « colère » comme suspect **n'a aucune validité scientifique** pour détecter une
fraude. Les modèles de reconnaissance d'émotions sont contestés et présentent des biais démographiques
documentés. L'AI Act européen interdit même la reconnaissance d'émotions en contexte éducatif (art. 5).
**→ Suppression.**

### 4.3 Détection d'objets (COCO-SSD)

- Liste interdite : `cell phone, laptop, book, remote, keyboard, mouse, tablet`.
  - `tablet` **n'existe pas** dans COCO : règle morte.
  - `laptop`, `keyboard` et `mouse` sont **l'équipement normal de l'étudiant** : faux positifs systématiques.
- `lite_mobilenet_v2` : précision faible sur les petits objets. Un téléphone tenu en main sous la
  webcam est souvent manqué (faux négatifs).
- Seuil fixe à 0,6, sans persistance sur plusieurs images.
- Les rapports partent vers `/api/report-violations`, **qui n'existe pas** : les détections ne sont
  jamais enregistrées.

### 4.4 Audio

Volume moyen > 0,2 sur 3 s consécutives. Ce n'est **pas une détection de parole** : un ventilateur, la
rue ou une toux déclenchent l'alerte, et un chuchotement passe inaperçu. Il faut au minimum une
détection d'activité vocale (VAD) ou une classification d'événements sonores, avec durée minimale.

### 4.5 Regard (WebGazer)

Non déployé. Pour mémoire : WebGazer exige une calibration, dérive avec les mouvements de tête et
atteint typiquement une erreur de l'ordre de 100 à 200 px. Il est inutilisable comme preuve et coûteux
en CPU. **→ Remplacer** par une estimation de **pose de la tête** et de l'**orientation de l'iris**
(landmarks), agrégée dans le temps, présentée comme un « indice » et non comme une preuve.

### 4.6 Navigateur

`visibilitychange` est fiable pour détecter un changement d'onglet. **L'inactivité de 30 s est un
mauvais signal** : lire une question longue ou réfléchir est normal. Le partage d'écran via
`getDisplayMedia` ne permet pas de forcer le partage de l'écran entier ni d'empêcher un second
écran : à limiter à un mode « examen strict » explicite.

### 4.7 Correction et score

- QCM multiple : tout ou rien (acceptable, mais doit être un **choix de barème** configurable).
- Le calcul se fait à la **sauvegarde** de chaque réponse : si l'enseignant corrige le corrigé ensuite,
  les copies ne sont pas recalculées.
- Les questions ouvertes comptent 0 et la tentative passe en `completed` avec un **score faux** jusqu'à
  une correction manuelle… qui ne fonctionne pas.
- `score` est stocké en pourcentage, sans total de points figé : le résultat devient faux si le barème
  change.

**Principe retenu pour la refonte** : une détection est un **signal**, jamais une preuve. Chaque signal
porte une source, un niveau de confiance, une durée et une capture éventuelle. L'humain décide.

---

## 5. Ce qu'il faut garder de l'existant

- Le **modèle métier** : 3 rôles, examen → questions → options, tentative, incidents, classes.
- Le calcul **serveur** du temps restant et du score.
- La **non-transmission** des bonnes réponses au client.
- Le principe d'une **surveillance multimodale configurable par examen**.
- Les **types de questions** prévus (9) comme feuille de route.
- Les exports PDF et Excel des résultats.
- Les **données historiques** (5 utilisateurs, 5 examens, 7 questions, 2 tentatives dans le dump) :
  à migrer (voir [05-migration.md](05-migration.md)).
