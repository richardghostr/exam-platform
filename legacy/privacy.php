<?php
include_once 'includes/config.php';
include_once 'includes/functions.php';
$legalPage = $legalPage ?? 'privacy';
$titles = ['privacy' => 'Confidentialité et données personnelles', 'terms' => "Conditions d'utilisation"];
?>
<!DOCTYPE html>
<html lang="fr">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title><?php echo $titles[$legalPage]; ?> - ExamSafe</title>
    <link rel="stylesheet" href="assets/css/style.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    <style>
        .legal { max-width: 46rem; margin: 8rem auto 4rem; padding: 0 1.25rem; line-height: 1.65; }
        .legal h1 { margin-bottom: 0.5rem; }
        .legal h2 { margin-top: 2.25rem; }
        .legal .note { color: #555; font-size: 0.95rem; }
    </style>
</head>
<body>
<?php include 'includes/header.php'; ?>
<main class="legal">
<?php if ($legalPage === 'terms'): ?>
    <h1>Conditions d'utilisation</h1>
    <p class="note">ExamSafe est mis à disposition par votre établissement, qui reste responsable de l'organisation de ses examens.</p>

    <h2>Accès au service</h2>
    <p>Les comptes enseignants sont validés par un administrateur de l'établissement. Chaque utilisateur est responsable de la confidentialité de son mot de passe et doit signaler sans délai toute utilisation suspecte de son compte.</p>

    <h2>Déroulement des examens</h2>
    <p>Pendant un examen, l'étudiant s'engage à composer seul, avec les seules ressources autorisées par son enseignant. Le temps est décompté par le serveur : une réponse envoyée après la fin de l'épreuve n'est pas enregistrée.</p>

    <h2>Surveillance</h2>
    <p>Lorsque l'enseignant active la surveillance, certains événements (changement d'onglet, absence du visage, objet repéré par la caméra…) sont signalés. <strong>Un signalement n'est jamais une preuve de fraude</strong> : il est examiné par un enseignant, qui seul décide d'une éventuelle suite, après avoir entendu l'étudiant.</p>

    <h2>Notes</h2>
    <p>Les questions à choix sont corrigées automatiquement ; les réponses rédigées le sont par un enseignant. Une note n'est définitive qu'une fois la copie finalisée par l'enseignant.</p>
<?php else: ?>
    <h1>Confidentialité et données personnelles</h1>
    <p class="note">Le responsable du traitement est l'établissement qui organise les examens. Pour exercer vos droits, adressez-vous à lui (ou à son délégué à la protection des données).</p>

    <h2 id="donnees">Données traitées</h2>
    <ul>
        <li>Compte : nom, adresse e-mail, rôle, mot de passe (stocké sous forme de hachage, jamais en clair).</li>
        <li>Examens : réponses, notes, commentaires des enseignants, dates de passage.</li>
        <li>Surveillance, uniquement si l'enseignant l'a activée pour l'examen : photo de référence prise au début de l'épreuve, captures associées aux signalements, type et heure de chaque signalement.</li>
        <li>Journal technique : adresse IP et navigateur lors des connexions, pour la sécurité des comptes.</li>
    </ul>

    <h2 id="finalites">Pourquoi</h2>
    <p>Organiser et corriger les examens, garantir leur équité, sécuriser les comptes. Aucune donnée n'est vendue ni utilisée à des fins publicitaires.</p>

    <h2 id="surveillance">Ce que la surveillance ne fait pas</h2>
    <ul>
        <li>Elle n'analyse pas les émotions ni les expressions du visage.</li>
        <li>Elle ne décide de rien : chaque signalement est revu par un enseignant.</li>
        <li>L'analyse vidéo est faite dans votre navigateur ; seules les captures liées à un signalement sont envoyées.</li>
    </ul>

    <h2 id="conservation">Durée de conservation</h2>
    <p>Les copies et les notes sont conservées selon les règles d'archivage de votre établissement. Les captures de surveillance n'ont vocation à être conservées que le temps nécessaire à l'examen des signalements.</p>

    <h2 id="cookies">Cookies</h2>
    <p>ExamSafe n'utilise que des cookies strictement nécessaires : le cookie de session (connexion) et, si vous cochez « Se souvenir de moi », un cookie de reconnexion valable 30 jours. Aucun cookie publicitaire ni de mesure d'audience.</p>

    <h2 id="droits">Vos droits (RGPD)</h2>
    <p>Vous pouvez demander l'accès à vos données, leur rectification, leur effacement lorsque la loi le permet, ou vous opposer à un traitement. Vous pouvez aussi saisir la CNIL (cnil.fr).</p>
<?php endif; ?>
</main>
<?php include 'includes/footer.php'; ?>
</body>
</html>
