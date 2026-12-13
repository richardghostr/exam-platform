# 07 — Application v1 (PHP) : remise en état et articulation avec la v2

L'application d'origine n'est pas abandonnée. Elle reste l'outil en service tant que la v2 n'a pas repris
toutes ses fonctions et ses données. Elle a donc été **sécurisée, réparée et rendue exécutable**. Elle sert aussi de
référence fonctionnelle pour la v2.

## Organisation

| Avant | Après | Pourquoi |
|---|---|---|
| Fichiers PHP à la racine, mêlés à `backend/`, `frontend/`, `.env` et au dump SQL | Tout dans `legacy/` (historique Git conservé) | Servie telle quelle, la racine exposait le dump, les secrets et le code de la v2 |
| `vendor/` (151 Mo, incomplet : PHPMailer vide) et `libs/` (81 Mo, copies de bibliothèques) versionnés | `vendor/` installé par Composer au démarrage du conteneur ; `libs/` supprimé (TCPDF vient de Composer) | Dépendances reproductibles ; aucun e-mail ne partait avec l'ancien `vendor/` |
| Configuration en dur (`root`, mot de passe vide, `localhost`) | Variables d'environnement (`includes/config.php`) | Aucun secret dans le code, même configuration en local et en production |
| PHP et MySQL à installer | `docker compose --profile legacy up -d` (PHP 8.3 + Apache, MySQL 8.4) | Plus rien à installer |

L'image Apache (`infra/legacy/`) refuse de servir `vendor/`, `database/`, `includes/`, `templates/`, les
fichiers `.sql`, `.log`, `.txt`, `.md` et `composer.*`. Elle n'exécute aucun script déposé dans `uploads/`.

## Supprimé (code mort, factice ou dangereux)

| Fichier | Raison |
|---|---|
| `api/*` | Jamais appelé ; doublon non sécurisé de `ajax/` |
| `test/*` | Pages de test accessibles sans authentification, écriture de fichiers sur le serveur |
| `ajax/create-ping-file.php`, `ajax/ping.php` | Écrivait du PHP exécutable sur le serveur, sans authentification |
| `assets/js/face-api.min.js` | Faux : renvoyait des valeurs aléatoires (`Math.random`) |
| `assets/js/proctoring.js` | Doublon de `proctoring-system.js`, chargé en même temps (redéclarations) |
| `assets/js/webgazer.js`, `proctoring-check.js`, `dashboard.js` | Jamais chargés, ou chargés sur la mauvaise page avec des appels vers des fichiers inexistants |
| `student/submit-exam.php` | Orphelin, écrivait dans une table inexistante |

## Failles corrigées

| Faille | Correction |
|---|---|
| Inscription avec `role=admin` | Seuls `student` et `teacher` ; un compte enseignant reste inactif jusqu'à validation par un administrateur |
| Injections SQL (`admin/users.php`, `teacher/manage-exams.php`, `forgot-password.php`, rapports, envoi d'image de question) | Requêtes paramétrées, filtres sur liste blanche |
| `ajax/save-answer.php` acceptait `user_id` du formulaire (écriture dans la copie d'un autre) | Identité prise dans la session ; question vérifiée dans l'examen de la tentative ; temps contrôlé côté serveur ; la correction n'est plus renvoyée pendant l'épreuve |
| Signalements de surveillance et images acceptés pour n'importe quelle tentative | `require_own_attempt()` : seule la tentative en cours de l'étudiant connecté |
| Pas de protection CSRF | Contrôle de l'origine sur toute requête non-GET (`includes/security.php`) ; jeton obligatoire sur les liens d'action (activer, supprimer, finaliser…) ; cookie de session `SameSite=Lax` |
| Pages lisant la session avant de vérifier le rôle | Garde `require_area()` en tête des 42 pages des trois espaces |
| Connexion : comptes inactifs acceptés, fixation de session, pas de limite d'essais | `authenticate_user()` unique : statut vérifié, `session_regenerate_id`, 8 échecs par compte et 40 par IP en 15 min (mêmes seuils que la v2) |
| Mot de passe oublié : colonnes inexistantes, révélait si un compte existait | Jeton sélecteur/validateur haché (`user_tokens`), réponse identique dans tous les cas, lien à usage unique, sessions « se souvenir de moi » révoquées |
| Envois d'images : extension seule vérifiée, nom de fichier du client, chemins hors du dossier | Contenu vérifié (`getimagesize`), nom aléatoire, taille limitée, dossier `uploads/` |
| `take-exam.php` écrivait tout `$_POST` dans un fichier texte public | Supprimé |
| Erreurs SQL et traces renvoyées au navigateur | Journalisées côté serveur uniquement |
| Partage des résultats par e-mail sans limite | 5 destinataires au maximum |

## Fonctions réparées

- **Correction manuelle**. Avant, `finish-exam.php` ne créait jamais de résultat, donc l'enseignant ne voyait
  aucune copie. Les pages `grade-question`, `grade-submission`, `save-teacher-notes` et `send-feedback`
  n'existaient pas. Désormais :
  - une remise, ou l'expiration du temps, produit exactement un résultat, grâce à `finalize_attempt()`, qui est idempotente ;
  - l'enseignant note les réponses rédigées dans la limite du barème ;
  - la note est recalculée ;
  - la copie ne peut être finalisée qu'une fois toutes les réponses rédigées notées ;
  - l'étudiant est notifié et peut recevoir son retour par e-mail.

  Le code commun aux espaces administrateur et enseignant est dans `includes/grading.php`.
- **Résultat étudiant** :
  - le réglage « afficher les résultats » de l'examen est respecté ;
  - une copie en attente de correction n'affiche ni note définitive ni corrigé ;
  - les graphiques aléatoires (`rand()`) sont remplacés par la comparaison réelle avec les autres participants.
- **Accès aux examens**. Avant, tout étudiant pouvait passer tout examen publié. Désormais, il faut une inscription,
  une classe attribuée, ou un examen sans classe. Le nombre de tentatives suit le réglage de l'examen.
- **Gestion des examens** :
  - les statuts sont alignés sur le schéma (`published`/`draft` au lieu de `active`/`inactive`, qui n'existent pas) ;
  - la duplication copie aussi les propositions de réponse ;
  - un examen déjà passé n'est jamais supprimé ;
  - un utilisateur qui a un historique est désactivé au lieu d'être supprimé.
- **Base de données**. Le dump d'origine n'était pas importable : ses 25 `CREATE TABLE` n'avaient pas de
  point-virgule final. Seule cette syntaxe a été corrigée ; les données sont inchangées.
  `database/02-schema-completion.sql` ajoute les tables utilisées par le code mais absentes. Il est rejouable
  et non destructif, donc applicable tel quel en production.
- **Liens morts** :
  - les boutons qui menaient à des pages inexistantes sont reliés à la bonne page, ou retirés quand la fonction n'existe pas ;
  - l'enseignant ne voit plus une fausse fenêtre d'incident (« Jean Dupont, Physique quantique ») : elle affiche maintenant le vrai incident ;
  - les pages légales (confidentialité, conditions, cookies, RGPD) existent maintenant.

## Surveillance : mêmes principes que la v2

- Un signalement est créé « à examiner » et n'est jamais présenté comme une preuve.
- L'analyse des expressions du visage (« surprise », « colère ») est supprimée, conformément à l'AI Act, art. 5.
- Seuls le téléphone et le livre sont signalés comme objets. Ordinateur, clavier et souris sont normaux, et
  COCO-SSD ne connaît pas les tablettes.
- La détection d'objets envoyait ses signalements à une adresse inexistante. Elle les envoie désormais à
  `ajax/report-object-detection.php`, avec une limite d'un signalement toutes les 30 secondes.
- Les signalements identiques rapprochés sont regroupés.
- Le suivi du regard (WebGazer) n'était en réalité jamais chargé. Il est explicitement désactivé, car
  il est trop imprécis pour fonder un signalement. La page de présentation le dit.

## Articulation avec la v2

| Sujet | v1 | v2 |
|---|---|---|
| Comptes | Hachages bcrypt `$2y$` | Accepte ces hachages à la connexion, puis les convertit en Argon2id : les utilisateurs migrés gardent leur mot de passe |
| Limitation des connexions | 8 par compte, 40 par IP, 15 min | Identique |
| Correction | Automatique pour les QCM ; humaine pour les réponses rédigées, finalisation explicite | Même principe, avec historique des notes et suggestions d'IA jamais définitives |
| Surveillance | Signalements « à examiner », sans analyse d'émotions | Même règle, plus la conservation limitée et le journal des décisions |
| Données | MySQL (`exam_platform`) | PostgreSQL ; reprise par le script de migration (jalon 11, voir [05-migration.md](05-migration.md)) |

## Vérification

`bash infra/legacy/smoke-test.sh` (pile `legacy` démarrée) : **45 vérifications réussies** au 13/12/2026.
Le test couvre :

- les fichiers protégés ;
- l'inscription, la connexion et sa limitation ;
- le CSRF, l'injection SQL et l'IDOR ;
- la réinitialisation par e-mail ;
- le parcours complet : passage, remise, double remise, correction, finalisation, notification, retour par
  e-mail, cloisonnement entre enseignants.

L'exploration de toutes les pages des trois espaces, connectés, ne relève plus aucune erreur ni aucun
avertissement PHP.

Limites connues :

- l'interface v1 n'a pas été redessinée : la nouvelle interface est celle de la v2 ;
- les questions « association » (matching) restent partielles ;
- la v1 n'a pas de multi-établissements.

## Couplage avec la v2 (suite)

- **Horloge unique** : `includes/db.php` règle le fuseau de la session MySQL sur celui de PHP. Avant, `NOW()`
  (UTC) et `date()` (Paris) différaient, ce qui datait certaines remises de copie avant leur début.
  La connexion à la base n'affiche plus le détail technique d'une erreur (journalisé à la place).
- **Migration des données** : `python -m app.cli migrate-legacy` reprend comptes, classes, examens, questions,
  copies et notes dans la v2, sans modifier la base de la v1 (voir [05 — Migration](05-migration.md)).
- **Bandeau « nouvelle version »** (`includes/v2-banner.php`) dans les trois espaces : désactivé par défaut,
  activé par `V2_ANNOUNCE=1` (`EXAMSAFE_V2_ANNOUNCE=1` avec Docker Compose) une fois la migration faite.
