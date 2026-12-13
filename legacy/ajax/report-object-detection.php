<?php
/**
 * Reçoit les objets repérés par la détection côté navigateur (COCO-SSD).
 * Seuls les objets pertinents pour un examen sont retenus (téléphone, livre) ;
 * le signalement est à vérifier par un humain.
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
if (!is_array($data) || !isset($data['attempt_id']) || !is_array($data['objects'] ?? null)) {
    json_response(['success' => false, 'message' => 'Données invalides'], 422);
}

$attempt = require_own_attempt($conn, (int) $data['attempt_id']);

$kept = [];
foreach (array_slice($data['objects'], 0, 10) as $object) {
    $class = (string) ($object['class'] ?? '');
    $score = (float) ($object['score'] ?? 0);
    if (in_array($class, PROCTORING_RELEVANT_OBJECTS, true) && $score >= 0.6 && $score <= 1) {
        $kept[] = ['class' => $class, 'score' => $score];
    }
}
if (!$kept) {
    json_response(['success' => true, 'message' => 'Aucun objet pertinent', 'incident_id' => null]);
}

$labels = array_map(fn ($o) => proctoring_object_label($o['class']) . ' (' . round($o['score'] * 100) . ' %)', $kept);
$description = 'Objet repéré par la caméra : ' . implode(', ', $labels) . '. À vérifier sur la capture.';
$imagePath = save_data_url_image($data['image_data'] ?? null, 'proctoring', 'object_' . $attempt['id']);

$conn->begin_transaction();
try {
    $incidentId = proctoring_record_incident($conn, $attempt, 'object_detected', $description, $imagePath);
    $stmt = $conn->prepare("INSERT INTO detected_objects (incident_id, object_type, confidence, created_at) VALUES (?, ?, ?, NOW())");
    foreach ($kept as $o) {
        $stmt->bind_param("isd", $incidentId, $o['class'], $o['score']);
        $stmt->execute();
    }
    $conn->commit();
} catch (Throwable $e) {
    $conn->rollback();
    error_log('report-object-detection: ' . $e->getMessage());
    json_response(['success' => false, 'message' => 'Erreur lors de l\'enregistrement'], 500);
}

json_response(['success' => true, 'message' => 'Signalement enregistré', 'incident_id' => $incidentId]);
