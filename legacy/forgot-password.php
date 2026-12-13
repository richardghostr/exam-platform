<?php
require_once 'includes/config.php';
require_once 'includes/functions.php';
require_once 'includes/db.php';
require_once 'includes/auth.php';
require_once 'includes/mailer.php';

if (isLoggedIn()) {
    header('Location: index.php');
    exit();
}

$pageTitle = "Réinitialisation de mot de passe";
$success = false;
$error = null;

if (isset($_GET['error'])) {
    $error = "Ce lien de réinitialisation est invalide ou a expiré. Faites une nouvelle demande.";
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $email = trim((string) ($_POST['email'] ?? ''));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $error = "Veuillez entrer une adresse email valide.";
    } else {
        // Jeton « sélecteur:validateur » : seul le hachage du validateur est stocké (user_tokens).
        $token = generate_password_reset_token($email);
        if ($token) {
            $user = db_fetch_row("SELECT first_name, full_name, email FROM users WHERE email = ? LIMIT 1", [$email], 's');
            $user['first_name'] = $user['full_name'] ?: $user['first_name'];
            $resetLink = SITE_URL . 'reset-password.php?token=' . urlencode($token);
            $expires = date('Y-m-d H:i:s', time() + 24 * 3600);
            ob_start();
            include 'templates/email-reset-password.php';
            $html = ob_get_clean();
            $text = "Bonjour {$user['first_name']},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien :\n"
                . "$resetLink\n\nLien valable 24 heures. Si vous n'avez rien demandé, ignorez cet e-mail.";
            send_app_mail($user['email'], $user['first_name'], SITE_NAME . ' - Réinitialisation de mot de passe', $html, $text);
        }
        // Même réponse que le compte existe ou non : on ne révèle pas qui est inscrit.
        $success = true;
        $error = null;
    }
}
?>
<!DOCTYPE html>
<html lang="fr">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Connexion - ExamSafe</title>
    <link rel="stylesheet" href="assets/css/style.css">
    <script src="https://kit.fontawesome.com/a076d05399.js" crossorigin="anonymous"></script>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
</head>

<body>
    <?php // 6. Affichage
    include 'includes/header.php'; ?>


    <div class="container mt-5" style="margin-top: 160px;margin-bottom: 80px;">
        <div class="row justify-content-center">
            <div class="col-md-6">
                <div class="card shadow">
                    <div class="card-header bg-primary text-white">
                        <h4 class="mb-0"><?= htmlspecialchars($pageTitle) ?></h4>
                    </div>

                    <div class="card-body">
                        <?php if (isset($error)): ?>
                            <div class="alert alert-danger"><?= htmlspecialchars($error) ?></div>
                        <?php endif; ?>

                        <?php if ($success): ?>
                            <div class="alert alert-success" style="text-align:center">
                                <i class="fas fa-check-circle"></i>
                                Si un compte actif correspond à <strong><?= htmlspecialchars($email) ?></strong>, un lien de réinitialisation vient de lui être envoyé. Il est valable 24 heures.
                                Vérifiez vos spams si vous ne voyez pas l'email
                            </div>
                        <?php else: ?>
                            <form method="POST">
                                <div class="form-group">
                                    <label for="email">Votre adresse email</label>
                                    <input type="email" class="form-control" id="email" name="email" required
                                        placeholder="exemple@domaine.com">
                                </div>

                                <button type="submit" class="btn btn-primary btn-block" style="padding: 20px;">
                                    <i class="fas fa-paper-plane"></i> Envoyer les instructions
                                </button>
                            </form>
                        <?php endif; ?>
                    </div>
<br>
                    <div class="card-footer text-center" >
                        <a href="login.php" class="btn btn-outline btn-social">
                            <i class="fas fa-arrow-left"></i> Retour à la connexion
                        </a>
                    </div>
                </div>
            </div>
        </div>
    </div>

    <?php
    include 'includes/footer.php';
    ?>

</body>
</html>