# 08 — Surveillance des examens (jalon 8)

Ce document décrit la surveillance **telle qu'elle est implémentée**, puis ses écarts avec la cible de
[03 — Architecture §8](03-architecture.md#8-surveillance), et enfin ses limites connues.

## 1. Principes

1. **Un signal n'est jamais une preuve.** Le navigateur émet des signaux. Le serveur les regroupe en
   incidents, et un enseignant les examine. Rien n'est sanctionné automatiquement : seule la décision
   humaine, motivée quand elle confirme, a une valeur.
2. **Rien n'est fait à l'insu de l'étudiant.** Avant de commencer, il lit la liste exacte de ce qui est
   observé et coche son accord. Le serveur refuse de démarrer une copie surveillée sans ce consentement
   (`409 consent_required`). Une fois qu'un étudiant a commencé, la politique de surveillance de l'examen
   ne peut plus être modifiée.
3. **Aucune image ni aucun son ne quitte le poste.** Caméra et micro sont analysés dans le navigateur.
   Seuls partent des signaux horodatés : type, début, fin, confiance et au plus 10 mesures numériques.
   L'étudiant voit sa propre caméra et l'état de chaque capteur pendant l'épreuve.
4. **Minimisation.** Les données sont effacées une fois le délai de conservation écoulé (voir §5).

## 2. Ce que l'enseignant active (paramètres de l'examen)

| Réglage | Signaux | Détection |
|---|---|---|
| Navigateur | `tab_hidden`, `window_blur` (≥ 1 s), `copy`, `paste` (nombre de caractères collés) | Événements du navigateur, fiables |
| Plein écran obligatoire | `fullscreen_exit` | Les questions sont masquées hors plein écran. Réglage désormais indépendant de la surveillance, avec sorties tolérées : voir [11](11-mode-securise.md) |
| Caméra | `face_absent` (≥ 5 s), `multiple_faces` (≥ 3 s), `looking_away` (≥ 5 s) | MediaPipe Face Detector (BlazeFace), 1 image/s |
| Micro | `speech_detected` (≥ 2 s) | Énergie dans la bande vocale 300–3 400 Hz, seuil 4 × le bruit de fond appris |
| Toujours, si l'examen est surveillé | `connection_lost` (≥ 3 s), `sensor_unavailable` (caméra ou micro refusé ou en panne) | — |

Détails de la détection de visage :

- un visage n'est compté que si son score atteint **0,75**. Pendant les tests, la mire de la caméra
  simulée de Chromium a été prise pour un visage avec un score de 0,63 à 0,70 ;
- une condition doit durer le temps minimal indiqué. Elle tolère des interruptions de 2 s, car la
  détection clignote d'une image à l'autre ;
- la tête est considérée comme tournée quand le nez s'écarte du milieu des yeux de plus de 0,55 fois
  l'écart entre les yeux. C'est un **indice faible** : sa gravité reste « information » tant que la
  durée cumulée ne dépasse pas deux minutes.

Le moteur WebAssembly (`public/proctoring/wasm`, copié depuis `node_modules` par
`scripts/copy-mediapipe.mjs`) et le modèle (`public/proctoring/blaze_face_short_range.tflite`, licence
Apache 2.0) sont servis par ExamSafe. Il n'y a aucun CDN tiers, et le moteur n'est téléchargé que pour un
examen avec caméra.

## 3. Côté serveur

- `POST /api/v1/student/attempts/{id}/events` : envoi par lots de 1 à 100 signaux. Il est idempotent,
  car `(attempt_id, client_id)` est unique : un lot renvoyé après une coupure n'est pas compté deux fois.
  - Les horodatages du navigateur sont bornés entre le début de la tentative et l'instant présent.
  - Les signaux qu'aucun réglage de l'examen ne prévoit sont ignorés.
  - Les signaux sont acceptés jusqu'à 90 s après la remise, pour ne pas perdre les derniers.
- **Regroupement** : un signal rejoint l'incident encore ouvert du même type s'il survient moins de
  30 s après le précédent. L'incident cumule la durée, le nombre de signaux et la confiance maximale.
- **Gravité indicative** (`info` < `low` < `medium` < `high`) : elle dépend du type et de la durée
  cumulée. Elle sert à trier les incidents, pas à décider.
- **Revue** : `GET /exams/{id}/incidents`, puis `GET /incidents/{id}`, dont chaque consultation est
  journalisée, puis `POST /incidents/{id}/decisions`.
  - Décisions possibles : *je m'en occupe*, *écarter*, *confirmer (mineur)*, *confirmer (grave)*.
  - Une confirmation sans motivation est refusée (`422 comment_required`).
  - Toutes les décisions sont conservées, avec leur auteur, et auditées.
- **Accès** : l'enseignant propriétaire de l'examen et l'administration de l'établissement. Un autre
  enseignant et les étudiants n'y ont pas accès.

## 4. Sécurité du navigateur

- `Permissions-Policy` interdit la caméra et le micro sur tout le site, **sauf** sur la page de
  passage `/student/attempts/{id}`. Pour que cette exception s'applique, l'entrée dans une copie avec
  caméra ou micro se fait par un chargement complet de la page, et non par une navigation interne.
- La CSP ajoute `'wasm-unsafe-eval'` pour le moteur de détection. `connect-src 'self'` est conservé.
- **Télémétrie de MediaPipe** : la bibliothèque tente d'envoyer des statistiques d'usage à
  `odml.pa.googleapis.com`, et la version 1.4 n'offre aucune option pour l'éviter. La CSP bloque cet
  envoi ; après cet échec, la bibliothèque ne réessaie plus. Le test E2E vérifie ce blocage. Si la CSP
  venait à être assouplie, il faudrait d'abord régler ce point.

## 5. Conservation

Une tâche quotidienne (`purge_proctoring`, 3 h 30) agit une fois les résultats de l'examen publiés.
Passé le délai de conservation de l'établissement (`settings.proctoring_retention_days`, 30 jours par
défaut) :

- elle supprime les signaux et les incidents **non confirmés** ;
- elle conserve les incidents **confirmés** et leurs signaux, pour la durée du recours ;
- elle journalise chaque purge (`proctoring.purged`).

## 6. Écarts avec la cible et travail reporté

| Cible (doc 03, doc 04) | Réalisé | Raison |
|---|---|---|
| Face Landmarker (478 points, iris) | Face Detector (BlazeFace, 6 points) | Modèle environ 15 fois plus léger (230 Ko) et suffisant pour la présence et le nombre de visages ; le regard reste un indice faible. |
| Object Detector (téléphone, livre) | **Non livré** : le type `phone_detected` existe dans le schéma mais n'est jamais émis | Taux de faux positifs à mesurer avant de l'exposer aux enseignants. |
| Captures d'image sur événement | **Non livré** | Elles imposent un stockage de fichiers chiffré, un floutage et une conservation séparée. Sans elles, aucune donnée biométrique n'est stockée. |
| Supervision en direct (WebSocket) | **Reporté** | Le passage de l'examen n'en dépend pas (doc 03 §9). Les incidents sont consultables pendant l'épreuve en rechargeant l'onglet. |
| Table `proctoring_consents` | `attempts.proctoring_consent_at` et l'audit `attempt.started` (`proctoring_consent: true`) | La politique est figée dès le premier départ, donc l'horodatage suffit à prouver ce qui a été accepté. |
| Table de liaison `incident_events` | `proctoring_events.incident_id` | Un signal n'appartient qu'à un seul incident. |
| File IndexedDB | `localStorage` (par copie) | Volumes faibles (quelques Ko). |
| Événements conservés 1 an | Purge à 30 jours après publication, sauf incident confirmé | Plus protecteur : un signal non confirmé n'a plus d'usage une fois les résultats publiés. |

## 7. Limites connues

- Un étudiant peut couper sa caméra ou son micro. Il compose quand même, mais un signal
  `sensor_unavailable` (gravité moyenne) informe l'enseignant.
- La détection du regard ne voit que l'orientation de la tête, pas celle des yeux.
- Le micro ne distingue pas la voix de l'étudiant d'une autre voix. Il ne repère que de la parole.
- La surveillance ne sait pas qui est devant l'écran : il n'y a pas de vérification d'identité.

## 8. Tests

- **API** (`backend/tests/test_proctoring.py`) :
  - gravité et filtrage par la politique ;
  - consentement obligatoire ;
  - politique figée après le premier départ ;
  - envoi idempotent ;
  - regroupement ;
  - cloisonnement entre étudiants et entre enseignants ;
  - motivation obligatoire pour confirmer ;
  - refus des signaux après la remise ;
  - purge (incident confirmé conservé).
- **E2E** (`frontend/e2e/proctoring.spec.ts`, sur ordinateur et mobile) :
  - consentement, copie pendant l'épreuve, incident vu puis écarté par l'enseignant ;
  - caméra et micro simulés par Chromium : les capteurs démarrent, l'absence de visage est signalée, la
    télémétrie est bloquée.
