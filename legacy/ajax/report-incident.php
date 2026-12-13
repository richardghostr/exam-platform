<?php
/**
 * Signale un événement de surveillance pendant un examen.
 *
 * Un incident est un SIGNALEMENT à examiner par un humain, jamais une preuve de fraude :
 * il est créé au statut « pending » et c'est l'enseignant qui le classe.
 * Seul l'étudiant propriétaire de la tentative en cours peut en créer.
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
if (!is_array($data)) {
    $data = $_POST;
}

$attempt = require_own_attempt($conn, (int) ($data['attempt_id'] ?? 0));
$type = proctoring_normalize_type((string) ($data['incident_type'] ?? ''));
$description = trim((string) ($data['description'] ?? ''));
if ($type === null || $description === '') {
    json_response(['success' => false, 'message' => 'Données invalides'], 422);
}

$imagePath = save_data_url_image($data['image_data'] ?? null, 'proctoring', 'incident_' . $attempt['id']);
$incidentId = proctoring_record_incident($conn, $attempt, $type, $description, $imagePath);

json_response(['success' => true, 'message' => 'Signalement enregistré', 'incident_id' => $incidentId]);
