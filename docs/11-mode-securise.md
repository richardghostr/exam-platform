# 11 — Mode examen sécurisé et sortie par code

Ce document décrit ce qui a été construit, ce que cela empêche réellement, et ce que cela ne peut pas empêcher.

## 1. Audit de départ

Situation avant ce travail :

- La surveillance ([08](08-surveillance.md)) détectait déjà l'onglet quitté, la perte de focus, la sortie du plein écran, la copie et le collage, mais **ne bloquait rien**. Le plein écran n'existait que si la surveillance « Navigateur » était activée.
- Un étudiant pouvait quitter un examen en fermant l'onglet. La copie restait « en cours », il pouvait la reprendre, et elle était remise d'office à l'échéance. Aucun bouton « Quitter », aucune clôture anticipée.
- Le nombre de tentatives était fixé par l'examen (`max_attempts`). Il n'existait aucun moyen d'accorder une tentative supplémentaire à un étudiant.
- Le serveur gouvernait déjà le temps (`deadline_at`), la remise (`finalize` sous verrou de ligne) et l'unicité de la copie en cours (index unique partiel). Tout ce qui suit s'appuie sur ces garanties existantes.

## 2. Réglages de l'enseignant

Les réglages font partie de `exams.proctoring_policy`. Ils sont figés dès le premier départ, comme le reste de la politique, et validés côté serveur (`ProctoringPolicy`).

| Réglage | Effet | Dépend de la surveillance ? |
|---|---|---|
| `fullscreen_required` | Plein écran demandé et vérifié avant le départ ; questions masquées hors plein écran | Non |
| `block_clipboard` | Copier, couper, coller, glisser-déposer, Ctrl+A hors des champs, Ctrl+P, Ctrl+S, sélection de l'énoncé | Non |
| `block_context_menu` | Clic droit | Non |
| `exit_code_required` | Bouton « Quitter l'examen » ; sortie seulement avec un code remis par l'enseignant | Non |
| `max_exits` (0–50) | Sorties tolérées (onglet quitté ou plein écran quitté) | Oui : surveillance activée, avec « Navigateur » ou le plein écran |
| `exits_action` | `warn` : l'enseignant est informé. `submit` : la copie est remise d'office au-delà de la limite | Exige `max_exits` |

Pour un examen de code ou de formules, l'enseignant laisse `block_clipboard` décoché. La saisie n'est alors gênée en rien.

**Perte de connexion.** Elle n'est jamais comptée comme une sortie. Le chronomètre du serveur continue, les réponses en attente sont renvoyées au retour du réseau, et la copie reste ouverte jusqu'à l'échéance. Une coupure n'est pas une fraude, et le serveur ne peut pas la distinguer d'une panne.

## 3. Restrictions dans la page (`frontend/src/lib/lockdown.ts`)

- Les écouteurs sont posés en phase de capture, seulement pendant une copie en cours d'un examen qui les demande.
- Chaque blocage affiche un bref message (`role=status`). Il ne produit aucun signal : ce n'est pas une suspicion.
- **La saisie n'est jamais bloquée.** Lettres, effacement, flèches, Tab, Entrée et Ctrl+Z restent libres. Dans un champ, Ctrl+A sélectionne le texte du champ. Le collage est refusé aussi dans les champs, puisque c'est l'objet du réglage.
- Pendant la copie, le menu de navigation est masqué (mode focus de `AppShell`). L'arbre React reste le même, ce qui évite de remonter la page et de perdre un brouillon.

**Limites, à dire clairement.** Une page web ne peut pas empêcher :

- Alt+Tab, la touche Windows, Ctrl+Alt+Suppr, Cmd+Tab ;
- une capture d'écran système ;
- un second appareil ;
- une extension du navigateur ;
- les outils de développement.

Ces restrictions sont un frein, pas un verrouillage. Les sorties qu'elles n'empêchent pas sont détectées et comptées par le serveur.

## 4. Plein écran

Le départ se fait dans cet ordre :

1. Présentation du règlement et de la surveillance ; une case à cocher.
2. Demande du plein écran.
3. **Vérification** que le navigateur l'a réellement accordé (`document.fullscreenElement`).
4. Seulement ensuite, création de la copie (`POST /exams/{id}/attempts`).

Si le navigateur refuse ou ne connaît pas l'API, la copie n'est pas créée et un message explique pourquoi. C'est le cas de Safari sur iPhone, qui n'offre pas le plein écran aux pages web. Un examen à plein écran obligatoire ne peut donc pas être passé sur iPhone, et l'étudiant en est averti avant de commencer.

Pendant la copie, les événements `fullscreenchange`, `visibilitychange` et `blur` sont suivis. Hors plein écran, les questions sont masquées derrière un bouton « Passer en plein écran ». Les réponses déjà saisies sont conservées.

## 5. Sorties comptées

- Le navigateur envoie les signaux `tab_hidden` et `fullscreen_exit`. Un signal de sortie déclenche un envoi immédiat, sans attendre le lot suivant.
- Le serveur compte les sorties (`lockdown.service.count_exits`). Deux signaux qui se recouvrent ou se suivent à moins de 2 s sont une seule sortie : quitter le plein écran **pour** changer d'onglet est un seul geste.
- La réponse à l'envoi des signaux contient `exits`, `max_exits` et `attempt_closed`. L'étudiant voit « Sortie de l'examen détectée (n sur m tolérée(s)) ».
- Au-delà de la limite, avec `exits_action = submit`, le serveur remet la copie (`submit_reason = exit_limit`) sous verrou, avec les réponses enregistrées. Il journalise `attempt.exit_limit_reached`. C'est une règle choisie par l'enseignant et annoncée à l'étudiant avant le départ. Ce n'est pas une décision de fraude : aucun incident n'est confirmé automatiquement.

## 6. Sortie par code d'autorisation

### Côté enseignant

Dans la liste des copies, l'enseignant clique « Code de sortie » (`POST /attempts/{id}/exit-code`, enseignant ou administrateur de l'examen).

- Le code fait 8 caractères dans un alphabet sans caractères ambigus, et il est généré par `secrets`.
- Il est affiché une seule fois, avec `Cache-Control: no-store`.
- Il vaut pour **une seule copie** et pendant **15 minutes**.
- Générer un nouveau code révoque le précédent. Un index unique partiel garantit un seul code actif par copie.
- En base, seuls un sel aléatoire et le condensat SHA-256 sont stockés (`attempt_exit_codes`), jamais le code.

### Côté étudiant

1. « Quitter l'examen » ouvre une boîte de confirmation.
2. Les réponses en attente sont envoyées.
3. L'étudiant saisit le code, puis la page appelle `POST /student/attempts/{id}/exit`.
4. Le serveur verrouille la copie et vérifie qu'elle est en cours et que l'examen exige un code. Il compare le code en temps constant (`hmac.compare_digest`) avec les codes de **cette** copie.
5. Si le code est bon, il est marqué utilisé, la copie est remise (`submit_reason = exit_code`) avec toutes les réponses enregistrées, et `attempt.exit_authorized` est journalisé.

### Refus

| Cas | Réponse | Pénalité |
|---|---|---|
| Code erroné | 422 « Code incorrect », essais restants | Un échec sur le code actif ; désactivé après 5 |
| Code déjà utilisé, remplacé, expiré, désactivé | 422 avec la raison exacte | Aucune |
| Plus de 10 essais en 15 min sur la copie | 429 | — |
| Copie déjà remise (double clic, deux onglets) | 409 `attempt_closed` | — |

Le compteur d'échecs est enregistré dans une transaction séparée, si bien qu'un refus ne l'annule pas. Chaque échec est journalisé (`attempt.exit_code_failed`) et apparaît à l'enseignant dans la liste des copies.

### Après la sortie

La copie est définitivement remise : elle n'accepte plus de réponse, et la page n'offre ni reprise ni nouveau départ. Une nouvelle tentative n'est possible que de deux façons :

- les règles de l'examen la permettent (`max_attempts`) ;
- l'enseignant l'accorde explicitement, motif obligatoire, via « Autoriser une nouvelle tentative » (`POST /exams/{id}/students/{user_id}/attempt-grants`, table `attempt_grants`, audit `attempt.extra_granted`).

## 7. Cas limites

| Situation | Comportement |
|---|---|
| Rafraîchissement, fermeture accidentelle | Avertissement du navigateur ; la copie reste ouverte et reprend là où elle était, avec le temps du serveur |
| Perte de réseau | Réponses gardées en file, renvoyées au retour ; pas de sortie comptée |
| Sortie du plein écran | Questions masquées, sortie comptée, bouton pour revenir |
| Double remise, double sortie simultanée | Verrou de ligne : une seule réussit, l'autre reçoit 409 |
| Fin du temps pendant la saisie du code | La copie est remise à l'échéance (`timeout`) ; le code reçoit 409 |
| Réponse en cours d'enregistrement au moment de sortir | La page envoie les réponses en attente avant d'appeler `/exit` |

## 8. Journal

Toutes les actions sont tracées :

- dans `audit_log` : `attempt.exit_code_issued` (sans le code), `attempt.exit_code_failed`, `attempt.exit_authorized`, `attempt.exit_limit_reached`, `attempt.extra_granted` ;
- dans `proctoring_events` : sorties d'onglet et de plein écran, pertes de focus.

Le départ et la remise étaient déjà journalisés. Aucun de ces événements ne vaut accusation : la revue reste humaine ([08](08-surveillance.md)).

## 9. Safe Exam Browser : évalué, non implémenté

[Safe Exam Browser](https://safeexambrowser.org) (SEB) est un navigateur verrouillé, libre, qui bloque réellement le système pendant l'examen : changement d'application, captures d'écran, autres programmes. Une application web peut vérifier qu'elle est ouverte dans SEB grâce aux en-têtes `X-SafeExamBrowser-RequestHash` et `X-SafeExamBrowser-ConfigKeyHash` : le SHA-256 de l'URL demandée concaténée à la clé du navigateur ou de la configuration.

Pour l'intégrer, il faudrait :

1. produire un fichier de configuration `.seb` par examen ;
2. enregistrer la clé de configuration attendue ;
3. vérifier ces en-têtes à chaque requête de passage.

Ce n'est pas fait, pour trois raisons :

- SEB fonctionne sous Windows, macOS et iPadOS, mais pas sous Linux, Android ni ChromeOS. Il faut l'installer sur chaque poste, ce qui suppose des postes gérés par l'établissement.
- Il exclurait une partie des étudiants qui composent aujourd'hui depuis leur appareil personnel, mobile compris.
- La vérification ne vaut que si la clé reste secrète et la configuration maîtrisée par l'établissement.

C'est la bonne réponse pour un examen à fort enjeu en salle équipée. L'intégration est possible sans rien changer au reste : un réglage `seb_required` de plus et une vérification d'en-têtes dans le module `attempts`.

## 10. Tests

- **API** (`backend/tests/test_lockdown.py`, 7 tests) :
  - validation des réglages ;
  - sortie par code : copie remise définitivement, reprise refusée, tentative accordée ;
  - codes expiré, remplacé, désactivé après 5 échecs, et limitation 429 ;
  - deux sorties simultanées (une 200, une 409) ;
  - code refusé quand l'examen n'en exige pas, isolement entre établissements ;
  - remise d'office au-delà des sorties tolérées, et avertissement seul.
- **E2E** (`frontend/e2e/secure-mode.spec.ts`, ordinateur et mobile) :
  - clic droit, Ctrl+A, Ctrl+C, Ctrl+V et sélection bloqués ;
  - saisie intacte ;
  - plein écran exigé avant le départ ;
  - sortie du plein écran comptée ;
  - changement d'onglet compté ;
  - code erroné, code valide, code réutilisé ;
  - copie close sans reprise ; réponse conservée.
- **Limite du test E2E.** Chromium sans affichage ne change pas réellement la visibilité de l'onglet. Le changement d'onglet y est donc **simulé** : `document.hidden` est forcé et `visibilitychange` est déclenché. Le reste du parcours (plein écran, envoi des signaux, comptage serveur) est réel. Le blocage n'a été testé que sur Chromium (ordinateur et émulation Pixel 7), pas sur Firefox ni sur Safari.
