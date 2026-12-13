<?php
/**
 * Garde d'accès par espace, placée en tête de chaque page de admin/, teacher/ et student/.
 * Le rôle vient de la session serveur ; un visiteur non connecté ou d'un autre rôle est renvoyé
 * vers la page de connexion avant toute lecture de données.
 */
require_once __DIR__ . '/config.php';

function require_area(string $role): void {
    $current = $_SESSION['role'] ?? null;
    if (!empty($_SESSION['user_id']) && $current === $role) {
        return;
    }
    $login = $role === 'admin' ? '/admin/login.php' : '/login.php';
    $isAjax = str_contains($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json')
        || ($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') === 'XMLHttpRequest';
    if ($isAjax) {
        http_response_code(401);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['success' => false, 'message' => 'Session expirée. Veuillez vous reconnecter.']);
    } else {
        header('Location: ' . $login);
    }
    exit();
}
