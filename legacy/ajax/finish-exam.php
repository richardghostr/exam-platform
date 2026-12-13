<?php
/**
 * Remise de la copie par l'étudiant (ou par le minuteur de la page quand le temps est écoulé).
 */
require_once '../includes/config.php';
require_once '../includes/db.php';
require_once '../includes/auth.php';
require_once '../includes/functions.php';
require_once '../includes/attempts.php';

if (!isLoggedIn() || ($_SESSION['role'] ?? '') !== 'student') {
    json_response(['success' => false, 'message' => 'Vous devez être connecté pour effectuer cette action'], 401);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['success' => false, 'message' => 'Méthode non autorisée'], 405);
}

$attemptId = (int) ($_POST['attempt_id'] ?? 0);
$reason = !empty($_POST['time_expired']) ? 'timeout' : 'user';

try {
    $result = finalize_attempt($conn, $attemptId, (int) $_SESSION['user_id'], $reason);
} catch (Throwable $e) {
    json_response(['success' => false, 'message' => 'Erreur lors de la remise de la copie. Réessayez.'], 500);
}
if ($result === null) {
    json_response(['success' => false, 'message' => 'Tentative non trouvée ou non autorisée'], 404);
}
if (!$result['finalized']) {
    json_response(['success' => true, 'message' => 'Copie déjà remise', 'attempt_id' => $attemptId]);
}
json_response(['success' => true, 'message' => 'Examen terminé avec succès'] + $result);
