<?php
/**
 * Enregistre la photo de référence prise au début d'un examen surveillé.
 * Seul l'étudiant propriétaire de la tentative en cours peut l'envoyer.
 */
require_once '../includes/config.php';
require_once '../includes/db.php';
require_once '../includes/auth.php';
require_once '../includes/functions.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['success' => false, 'message' => 'Méthode non autorisée'], 405);
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data) || !isset($data['attempt_id'], $data['image_data'])) {
    json_response(['success' => false, 'message' => 'Données invalides'], 422);
}

$attempt = require_own_attempt($conn, (int) $data['attempt_id']);
$path = save_data_url_image($data['image_data'], 'reference', 'reference_' . $attempt['id']);
if (!$path) {
    json_response(['success' => false, 'message' => 'Image invalide (JPEG ou PNG, 2 Mo maximum)'], 422);
}

$student_id = (int) $_SESSION['user_id'];
$attempt_id = (int) $attempt['id'];
$stmt = $conn->prepare("INSERT INTO proctoring_reference_images (attempt_id, student_id, image_path, created_at) VALUES (?, ?, ?, NOW())");
$stmt->bind_param("iis", $attempt_id, $student_id, $path);
if (!$stmt->execute()) {
    error_log('save-reference-image: ' . $stmt->error);
    json_response(['success' => false, 'message' => 'Erreur lors de l\'enregistrement'], 500);
}

json_response(['success' => true, 'message' => 'Image de référence enregistrée', 'image_path' => $path]);
