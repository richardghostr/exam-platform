# 12 — Refonte UX/UI

Audit de l'interface existante, direction artistique, système de design et architecture des écrans. Les captures de l'état initial ont été prises le 13/12/2026 sur la pile Docker en marche, à 1440 × 900 et 390 × 844, pour les trois rôles de démonstration.

## 1. Audit de l'existant

### 1.1 Inventaire

| Espace | Pages | Fonctions |
|---|---|---|
| Public | `/login`, `/forgot-password`, `/reset-password`, `/invitation`, `/no-organization` | Connexion, mot de passe oublié, activation d'un compte invité |
| Administrateur | `/admin`, `/admin/members`, `/admin/classes`, `/admin/exams`, `/admin/exams/[id]`, `/admin/attempts/[id]`, `/admin/settings` | Chiffres de l'établissement ; membres (invitation, rôle, désactivation) ; classes et matières ; tous les examens ; réglages (conservation, IA, consommation) |
| Enseignant | `/teacher`, `/teacher/exams/new`, `/teacher/exams/[id]` (onglets Questions, Paramètres, Attribution, Copies, Statistiques, Surveillance), `/teacher/attempts/[id]`, `/teacher/questions` | Examens, banque de questions (6 types, IA), correction, relevés, incidents, codes de sortie |
| Étudiant | `/student`, `/student/attempts/[id]`, `/student/attempts/[id]/result` | Liste des examens, passage, résultat |
| Plateforme | `/platform` | Établissements (super-administrateur) |
| Commun | `/account` | Mot de passe, sessions |

Composants partagés : `ui.tsx` (bouton, champs, badge, onglets, pagination, notice), `app-shell.tsx`, `exam-*`, `question-editor.tsx`, `attempt-review.tsx`, `answer-view.tsx`.

### 1.2 Ce qui fonctionne et qu'il faut garder

- L'identité « copie double » est ancrée dans le sujet : papier, encre bleue, marge rouge du correcteur. Elle est cohérente et accessible : Atkinson Hyperlegible, focus visible, réduction des animations respectée.
- Chaque chiffre affiché vient de l'API. Aucune entrée de menu n'est décorative.
- Les libellés des formulaires sont justes et les messages d'erreur sont en français clair.

### 1.3 Problèmes constatés

**Transversaux**

1. **Aucune hiérarchie.** Les tableaux de bord sont des colonnes de « chiffre + libellé » de même poids. Rien ne dit ce qui est urgent. Le rouge des réponses à corriger est le seul signal.
2. **Listes non bornées.**
   - La page de l'étudiant affiche tous ses examens en cartes : 15 000 px sur ordinateur et **33 000 px sur mobile** avec les données de démonstration.
   - La liste de l'enseignant compte plus de 100 lignes, sans recherche ni pagination.
   - La liste des classes de l'administrateur n'a ni recherche ni défilement.
3. **Pas de repères.** Les pages de détail (examen, copie) n'ont ni fil d'Ariane ni retour. Le titre de page est le seul contexte.
4. **Composants trop pauvres.**
   - Il n'y a ni panneau, ni chiffre clé, ni graphique, ni squelette de chargement, ni boîte de dialogue réutilisable. Chaque page compose les siennes.
   - L'état vide reprend un quadrillage Seyès sur toute sa largeur, ce qui le rend bruyant.
5. **Même interface pour tous.** L'étudiant, qui n'a qu'une rubrique, garde une barre latérale d'administration.
6. **Aucune visualisation** en dehors de l'onglet Statistiques d'un examen. Le tableau de bord de l'administrateur ne montre aucune tendance.

**Administrateur**

- **Membres.** Un sélecteur de rôle sur chaque ligne alourdit le tableau et expose une action sensible au clic accidentel. Sur mobile, le tableau défile horizontalement.
- **Examens.** Le filtre par état existe, mais aucune recherche par titre.
- **Surveillance.** Rien au niveau de l'établissement : les incidents ouverts ne sont visibles qu'examen par examen.

**Enseignant**

- **Tableau de bord.** Le bloc « À faire » est relégué dans une colonne étroite à droite, alors que c'est la première chose à voir.
- **Création d'examen.**
  - La page « Nouvel examen » est un long formulaire : dates, ordre, publication, mode sécurisé, surveillance. Ensuite, l'enseignant arrive sur une page à six onglets sans savoir ce qui reste à faire avant de publier.
  - Les blocages (« aucune question », « aucune classe ») ne s'affichent qu'au moment de publier.
- **Banque de questions.** Deux boutons, « Modifier » et « Supprimer », sur chaque ligne. « Supprimer » est en rouge sur chaque ligne et domine visuellement.

**Étudiant**

- **Règlement.** Il est recopié dans chaque carte ouverte, et la case de consentement est noyée dans la liste.
- **Tri.** Aucun regroupement par situation (en cours, à faire maintenant, à venir, terminé), alors que c'est la seule question de l'étudiant.
- **Passage.**
  - Le contenu est correct, mais l'en-tête de l'application (logo) reste affiché.
  - La carte des questions ne distingue pas « répondue » de « non répondue » autrement que par la couleur.
  - Le chronomètre n'a pas de repère de durée.

**Mobile**

- Le menu est un tiroir correct, mais les tableaux (membres, examens, copies) débordent horizontalement.
- Les pages de liste ne proposent aucune présentation empilée.

**Accessibilité** (base correcte)

- Focus visible, libellés présents.
- Manques : pas de lien d'évitement ; certaines zones cliquables mesurent moins de 24 px (liens de pagination, actions en ligne) ; la carte des questions repose sur la couleur.

### 1.4 Données de démonstration

La base de développement contient plus d'une centaine d'examens, de classes et de questions créés par les tests de bout en bout. Ce n'est pas un défaut de l'interface, mais cela montre ce qu'elle doit supporter : des volumes réels. Toute liste doit être bornée, filtrable et cherchable.

## 2. Direction artistique : « Encre et copie »

L'identité existante est gardée et affirmée, pas remplacée. Elle vient du sujet : la copie d'examen française, l'encre bleue de l'élève, le stylo rouge du correcteur, le surligneur des révisions. Une plateforme d'examen n'a pas à ressembler à un tableau de bord financier ni à un jeu. Elle doit inspirer la rigueur d'une salle d'examen bien tenue.

- **Profondeur.** Une colonne de navigation en **encre profonde**, comme la couverture d'un cahier, encadre des surfaces **papier**. Le contraste des deux matières structure l'écran sans ombre ni dégradé.
- **Rouge.** Il reste réservé à ce qui demande un humain : correction en attente, incident à examiner, erreur. Il n'est jamais décoratif.
- **Surligneur.** C'est l'accent, employé à un seul endroit : marquer ce qu'il y a à faire maintenant.
- **Quadrillage Seyès.** Il quitte les états vides et revient à sa place : la feuille de réponse rédigée et la page de connexion.

### 2.1 Palette

Chaque couleur a une fonction. Les contrastes sont mesurés sur le fond papier `#FBFCFE`.

| Rôle | Jeton | Valeur | Usage | Contraste |
|---|---|---|---|---|
| Principale | `ink` | `#1F3A93` | Actions, liens, sélection | 9,8:1 |
| Principale, survol | `ink-hover` | `#182E78` | — | 12,0:1 |
| Texte | `ink-deep` | `#14204A` | Titres, texte | 15,3:1 |
| Navigation | `night` | `#101936` | Colonne de navigation | — |
| Secondaire | `graphite` | `#4A5068` | Texte secondaire | 7,8:1 |
| Métadonnées | `graphite-soft` | `#5F6580` | Métadonnées, aides | 5,6:1 |
| Fond | `paper` | `#FBFCFE` | Fond de l'application | — |
| Surface | `white` | `#FFFFFF` | Panneaux, tableaux | — |
| Surface en retrait | `paper-deep` | `#F2F5FB` | En-têtes de tableau, zones calmes | — |
| Bordure | `seyes` | `#D5DDF0` | Bordures | — |
| Séparateur | `seyes-soft` | `#E7ECF7` | Séparateurs | — |
| Attention, erreur | `margin` | `#C42F45` | À traiter, erreur, critique | 5,3:1 |
| Succès | `valid` | `#1E7A55` | Terminé, réussi | 5,2:1 |
| Avertissement | `amber` | `#8A5300` | À surveiller, échéance proche | 6,2:1 |
| Accent | `highlight` | `#FFE27A` | Surligneur : « à faire maintenant », toujours sous un texte `ink-deep` | 12,3:1 (texte dessus) |

Chaque couleur sémantique a une version pâle (`*-soft`) pour les fonds de pastille ; le texte coloré y garde au moins 4,6:1. Le texte de la colonne de navigation (`#B9C3E0`) atteint 9,8:1 sur `night`. Une couleur n'est jamais le seul porteur de sens : chaque état a aussi un libellé ou une icône.

### 2.2 Typographie

| Rôle | Police | Taille / graisse |
|---|---|---|
| Titre de page | Literata | 1,75 rem (28 px), 600 |
| Titre de section | Literata | 1,25 rem, 600 |
| Sous-titre de panneau | Atkinson Hyperlegible Next | 0,9375 rem, 700 |
| Texte courant | Atkinson Hyperlegible Next | 1 rem, interligne 1,55 |
| Libellé, métadonnée | Atkinson Hyperlegible Next | 0,875 rem, 600 / 400 |
| Chiffre clé | Atkinson Hyperlegible Mono | 2 rem, chiffres tabulaires |
| Chiffre de tableau | Atkinson Hyperlegible Mono | 0,9375 rem, chiffres tabulaires |

Atkinson Hyperlegible a été dessinée pour les lecteurs malvoyants. Sous le stress d'un examen, c'est un choix fonctionnel. Literata, police de lecture longue, donne aux titres la voix d'un document plutôt que d'un logiciel. Les chiffres sont toujours en chasse fixe : ils s'alignent en colonnes et ne sautent pas quand un chronomètre défile.

### 2.3 Fondations

- **Espacement :** base 4 px ; pas de 4, 8, 12, 16, 24, 32, 48, 64.
- **Rayons :** 4 px pour les contrôles, 8 px pour les panneaux, 999 px pour les pastilles. Les rayons sont différents selon la hiérarchie, jamais un rayon unique partout.
- **Bordures :** 1 px `seyes`. Pas d'ombre sur les panneaux posés. Une ombre douce seulement sur ce qui flotte : menus, boîtes de dialogue, notifications.
- **Mouvement :** 120 ms pour les survols, 180 ms pour l'ouverture des panneaux et des menus, courbe `cubic-bezier(.2,.7,.3,1)`. Aucune animation d'entrée de page ni d'animation en boucle, hors indicateurs de chargement. Tout mouvement est désactivé sous `prefers-reduced-motion`.
- **Points de rupture :**
  - `sm` 640 : formulaires sur deux colonnes ;
  - `md` 768 : tableaux complets au lieu des listes empilées ;
  - `lg` 1024 : colonne de navigation fixe ;
  - `xl` 1280 : tableau de bord sur deux colonnes.
- **Zones interactives :** 40 px minimum (44 px sur les contrôles de formulaire), jamais moins de 24 px (WCAG 2.2, 2.5.8).

## 3. Architecture des écrans

### 3.1 Trois mises en page, une plateforme

| Rôle | Mise en page | Raison |
|---|---|---|
| Administrateur, enseignant | Colonne de navigation en encre ; contenu sur papier ; fil d'Ariane sur les pages de détail | Outils de travail avec plusieurs rubriques |
| Étudiant | Barre supérieure claire, contenu centré et étroit | Une seule rubrique : une barre latérale serait du bruit |
| Passage d'examen | Salle d'examen plein cadre : barre fine (titre, état d'enregistrement, chronomètre), feuille, carte des questions ; aucune navigation de l'application | Concentration |

### 3.2 Composants (`src/components/ui/`)

- **Actions :** `Button`, `ButtonLink`, `IconButton`, `Menu` (actions d'une ligne).
- **Formulaires :** `Field`, `Select`, `Textarea`, `Checkbox`, `SearchField`, `Fieldset`.
- **Retours :** `Notice` (info, erreur, succès, avertissement), `Loading`, `Skeleton`, `EmptyState`.
- **Données :** `Badge` (pastille facultative), `Stat`, `FigureRow`, `Tabs` (avec compteurs), `Pager`, `Segmented` (filtre exclusif), `Meter`.
- **Structure :** `PageHeader` (avec fil d'Ariane), `Panel`, `Breadcrumbs`, `Dialog` (natif, modal), `Stepper`, `useConfirm` (confirmation qui remplace `window.confirm`).
- **Graphiques :** `BarChart` (série temporelle ou catégorielle, une seule teinte, infobulle, tableau équivalent pour les lecteurs d'écran), `SplitBar` (répartition avec légende écrite).

`ui.tsx` réexporte tout : les pages existantes n'ont pas à changer leurs imports. Une page de référence `/design-system` montrant chaque composant dans ses états reste à faire (voir 4.3).

### 3.3 Parcours prioritaires

1. **Enseignant, créer un examen.**
   - « Nouvel examen » ne demande que l'essentiel : titre, matière, durée, fenêtre. L'examen est alors enregistré comme brouillon.
   - La page de l'examen affiche ensuite une **feuille de route** : informations, questions, classes, déroulement, surveillance, publication. Chaque étape a son état (fait ou à faire) et ouvre l'onglet correspondant.
   - La publication montre le récapitulatif et les blocages restants. Le brouillon est enregistré à chaque étape, l'enseignant peut revenir à tout moment.
2. **Étudiant, passer un examen.**
   - Le tableau de bord est regroupé : en cours, à faire maintenant, à venir, terminés.
   - « Commencer » ouvre une **préparation** : durée, règlement, surveillance, exigences d'appareil (plein écran indisponible sur iPhone, caméra), consentement.
   - Viennent ensuite la salle d'examen et le résultat.
3. **Administrateur, piloter.**
   - En tête, l'essentiel : à traiter (réponses à corriger, signaux à examiner), puis activité réelle sur 30 jours (copies commencées et remises par jour), puis effectifs et examens par état.

### 3.4 Règles de données

- Pas de chiffre inventé. Un graphique sans données affiche un état vide qui explique pourquoi.
- Les nouveaux agrégats viennent du serveur :
  - `org/stats.activity` : copies commencées et remises par jour ;
  - `org/stats.open_incidents` ;
  - `ExamSummary.open_incidents` ;
  - `StudentExamOut.teacher_name`.

## 4. État de la mise en œuvre (13/12/2026)

### 4.1 Refait

| Écran | Changements |
|---|---|
| Coquille | Colonne de navigation en encre (admin, enseignant), barre claire (étudiant), menu mobile, lien d'évitement, mode concentration pendant un examen |
| Admin, vue d'ensemble | « À traiter », copies remises par jour sur 30 jours (données serveur), effectifs, examens par état, prochaines échéances |
| Admin, membres | Filtre de rôle, recherche, statut ; actions de ligne dans un menu (changer de rôle, désactiver avec confirmation, réactiver) ; ajout dans une fenêtre ; vue mobile en liste |
| Admin, classes | Liste bornée et filtrable, création en panneau, archivage confirmé |
| Admin, réglages | Rubriques : ce qu'elles règlent à gauche, commandes à droite |
| Examens (admin et enseignant) | Navigateur commun : filtres par état avec compteurs, recherche, pagination, suivis (à corriger, signaux, résultats à publier) |
| Page d'un examen | Fil d'Ariane, état, résumé ; **feuille de route** des brouillons (informations, questions, étudiants, déroulement, surveillance) ; bilan pour les examens publiés ; actions rares dans un menu ; fermeture, suppression et archivage confirmés |
| Surveillance (admin et enseignant) | Tableau de bord : copies en cours, signaux à examiner ; rappel qu'un signal n'est pas une preuve |
| Enseignant, tableau de bord | À faire, agenda, corrections et résultats à publier, raccourcis, brouillons |
| Banque de questions | Provenance, recherche, type ; aperçu dépliable tel que l'étudiant le verra ; éditeur avec **aperçu en direct** |
| Étudiant, mes examens | Groupes : en cours, à passer maintenant, à venir, terminés ; conditions affichées (surveillé, plein écran…) ; **préparation** avant de commencer |
| Salle d'examen | Barre fine (progression, état d'enregistrement, chronomètre), feuille, carte des questions répondues ou non, marque « à revoir », confirmation avant remise avec récapitulatif |

### 4.2 Conservé tel quel

Logique métier et appels serveur, analytique (couleur alignée sur la palette), relevés, correction d'une copie, incidents, connexion et pages d'accès (logotype seulement), paramètres d'examen.

### 4.3 Reste à faire

- Page `/design-system`.
- « Nouvel examen » en étape courte (la feuille de route existe, la page de création n'a pas changé).
- Correction d'une copie, page de résultat étudiant, incidents, paramètres d'examen en `Fieldset` : non retouchés.
- Contrôle d'accessibilité outillé (axe, lecteur d'écran réel) et parcours complet au clavier : non faits. Les noms accessibles sont exercés par les tests E2E (sélection par rôle et nom) ; les contrastes ont été vérifiés par calcul.
- `next build` de production : non exécuté dans cette passe (le développement tourne en `next dev`).

### 4.4 Vérifications

- 60 tests API, ruff ;
- 26 tests E2E (ordinateur et mobile) ;
- TypeScript et ESLint (sources et tests) ;
- captures d'écran ordinateur et mobile des pages refaites, relues une à une.
