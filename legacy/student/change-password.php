<?php
require_once __DIR__ . '/../includes/guard.php';
require_area('student');
require_once '../includes/db.php';
require_once '../includes/auth.php';
require_once '../includes/functions.php';

$error = null;
$success = false;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $current = (string) ($_POST['current_password'] ?? '');
    $new = (string) ($_POST['new_password'] ?? '');
    $confirm = (string) ($_POST['confirm_password'] ?? '');

    if (strlen($new) < 10) {
        $error = "Le nouveau mot de passe doit contenir au moins 10 caractères.";
    } elseif ($new !== $confirm) {
        $error = "Les deux saisies du nouveau mot de passe ne correspondent pas.";
    } elseif ($new === $current) {
        $error = "Le nouveau mot de passe doit être différent de l'actuel.";
    } elseif (!change_password((int) $_SESSION['user_id'], $current, $new)) {
        $error = "Mot de passe actuel incorrect.";
    } else {
        // Les connexions « se souvenir de moi » ouvertes ailleurs sont révoquées.
        db_update("DELETE FROM user_tokens WHERE user_id = ? AND type = 'remember'", [(int) $_SESSION['user_id']], 'i');
        session_regenerate_id(true);
        logActivity((int) $_SESSION['user_id'], 'change_password', 'user', (int) $_SESSION['user_id'], 'Mot de passe modifié');
        $success = true;
    }
}

$pageTitle = "Changer de mot de passe";
include 'includes/header.php';
?>

<div class="container">
    <div class="page-header">
        <h1 class="page-title">Changer de mot de passe</h1>
        <p class="page-subtitle"><a href="settings.php">Retour aux paramètres</a></p>
    </div>

    <div class="card" style="max-width: 32rem;">
        <div class="card-body">
            <?php if ($success): ?>
                <div class="alert alert-success" role="status">Votre mot de passe a été modifié.</div>
            <?php elseif ($error): ?>
                <div class="alert alert-danger" role="alert"><?php echo htmlspecialchars($error); ?></div>
            <?php endif; ?>

            <form method="POST" autocomplete="off">
                <div class="form-group">
                    <label for="current_password">Mot de passe actuel</label>
                    <input type="password" id="current_password" name="current_password" class="form-control" required autocomplete="current-password">
                </div>
                <div class="form-group">
                    <label for="new_password">Nouveau mot de passe (10 caractères minimum)</label>
                    <input type="password" id="new_password" name="new_password" class="form-control" required minlength="10" autocomplete="new-password">
                </div>
                <div class="form-group">
                    <label for="confirm_password">Confirmer le nouveau mot de passe</label>
                    <input type="password" id="confirm_password" name="confirm_password" class="form-control" required minlength="10" autocomplete="new-password">
                </div>
                <button type="submit" class="btn btn-primary">Changer de mot de passe</button>
            </form>
        </div>
    </div>
</div>
</body>
</html>
