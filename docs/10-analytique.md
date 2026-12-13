# 10 — Statistiques et relevés de notes (jalon 10)

Ce document décrit ce qui est **implémenté**, puis ce qui reste à faire.

## 1. Règles de calcul

- **Copie retenue** : pour chaque étudiant, la dernière copie remise. Les copies en cours ou annulées
  ne comptent pas.
- **Base des statistiques** : les copies retenues **entièrement corrigées**. Une copie qui contient
  encore des réponses à corriger n'entre dans aucune moyenne. Elle est comptée à part, car une note
  partielle fausserait tout.
- **Pas de chiffre inventé** : une statistique sans donnée s'affiche « — » et vaut `null` dans l'API,
  jamais 0. La discrimination n'est calculée qu'à partir de 5 copies corrigées.

| Indicateur | Définition |
|---|---|
| Moyenne, médiane, écart-type (de population), minimum, maximum | Sur les notes des copies corrigées |
| Taux de réussite | Part des copies corrigées dont la note atteint le seuil de réussite de l'examen |
| Répartition | Effectif par tranche de 10 % de la note maximale ; la dernière tranche inclut 100 % |
| Réussite d'une question | Moyenne de (points obtenus ÷ points de la question) |
| Discrimination | Corrélation de Pearson entre la question et le reste de l'épreuve (note totale moins la question). En dessous de 0,2, la question est signalée « À revoir » |
| Choix des étudiants | Pour les questions à choix, nombre d'étudiants ayant coché chaque proposition : un distracteur jamais choisi, ou plus choisi que la bonne réponse, se voit tout de suite |
| Fiabilité de l'IA | Pour chaque réponse, la dernière suggestion IA suivie d'une note de l'enseignant : écart moyen absolu, écart moyen signé (biais), part des suggestions à moins de 10 % du barème |

Tous ces chiffres sont vérifiés par `tests/test_analytics.py`, sur un jeu de données dont chaque valeur
est calculée à la main.

## 2. Relevé de notes

`GET /exams/{id}/gradebook?format=csv|xlsx`, réservé à l'enseignant de l'examen et à l'administration.

- Un étudiant par ligne, **absents compris**, triés par nom. Colonnes : nom, prénom, numéro
  d'étudiant, e-mail, statut, tentative, date de remise (UTC), note, barème, pourcentage, puis les
  points de chaque question.
- Une copie encore à corriger n'a **pas de note** dans le relevé : la note partielle n'est jamais
  exportée comme une note.
- CSV prévu pour Excel en français : séparateur `;`, virgule décimale, BOM UTF-8.
- **Injection de formules** : un texte qui commence par `=`, `+`, `-` ou `@` (un nom saisi par un
  utilisateur, par exemple) est préfixé d'une apostrophe, en CSV comme en XLSX.
- Chaque téléchargement est tracé dans le journal d'audit (`exam.gradebook_exported`), car le fichier
  contient des données personnelles.

## 3. Reste à faire

| Cible (plan, jalon 10) | État |
|---|---|
| Statistiques de l'établissement par classe, matière et période | Reporté. Le tableau de bord admin affiche déjà les effectifs et l'activité réels. |
| Analyse par compétence | Reporté : les questions n'ont pas encore de compétences rattachées. |
| Export PDF (relevé, copie corrigée) | Reporté. |
| Synthèse pédagogique rédigée par l'IA à partir de ces chiffres | Reporté. |
