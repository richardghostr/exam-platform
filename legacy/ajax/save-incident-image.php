<?php
/**
 * Joint une capture à un signalement de surveillance (ou crée le signalement s'il n'existe pas).
 */
require_once '../includes/config.php';
require_once '../includes/db.php';
require_once '../includes/auth.php';
require_once '../includes/functions.php';
require_once '../includes/proctoring.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_response(['success' => false, 'message' => 'Méthode non autorisée'], 405);
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data) || !isset($data['attempt_id'], $data['incident_type'], $data['image_data'])) {
    json_response(['success' => false, 'message' => 'Données invalides'], 422);
}

$attempt = require_own_attempt($conn, (int) $data['attempt_id']);
$type = proctoring_normalize_type((string) $data['incident_type']);
if ($type === null) {
    json_response(['success' => false, 'message' => 'Type de signalement inconnu'], 422);
}
$imagePath = save_data_url_image($data['image_data'], 'proctoring', 'incident_' . $attempt['id']);
if (!$imagePath) {
    json_response(['success' => false, 'message' => 'Image invalide (JPEG ou PNG, 2 Mo maximum)'], 422);
}
$description = trim((string) ($data['description'] ?? '')) ?: proctoring_label($type);
$incidentId = proctoring_record_incident($conn, $attempt, $type, $description, $imagePath);

json_response(['success' => true, 'message' => 'Capture enregistrée', 'incident_id' => $incidentId, 'image_path' => $imagePath]);
