<?php
/**
 * Règles communes de la surveillance (ancienne application).
 *
 * Principes, alignés sur la nouvelle plateforme :
 * - un signalement n'est jamais une preuve : il est créé « pending » et classé par un humain ;
 * - aucune analyse des émotions ou expressions du visage (interdit par l'AI Act, art. 5) ;
 * - seuls des objets pertinents (téléphone, livre) sont signalés : un ordinateur, un clavier
 *   ou une souris sont normaux puisque l'examen se passe… sur un ordinateur.
 */

const PROCTORING_TYPES = [
    'face_missing' => ['Visage absent du champ de la caméra', 'low'],
    'multiple_faces' => ['Plusieurs visages dans le champ', 'medium'],
    'face_mismatch' => ['Visage différent de la photo de référence', 'medium'],
    'tab_change' => ['Changement d\'onglet ou de fenêtre', 'medium'],
    'fullscreen_exit' => ['Sortie du plein écran', 'low'],
    'copy_paste' => ['Copier-coller', 'low'],
    'audio_detected' => ['Bruit ou voix détectés', 'low'],
    'gaze_away' => ['Regard hors de l\'écran prolongé', 'low'],
    'object_detected' => ['Objet repéré par la caméra', 'medium'],
    'inactivity' => ['Inactivité prolongée', 'low'],
    'shortcut_blocked' => ['Raccourci clavier bloqué (capture, outils de développement)', 'low'],
];

const PROCTORING_TYPE_ALIASES = [
    'face' => 'face_missing', 'no_face' => 'face_missing', 'face_not_detected' => 'face_missing',
    'multiple_face' => 'multiple_faces', 'different_face' => 'face_mismatch', 'face_recognition' => 'face_mismatch',
    'tab_switch' => 'tab_change', 'visibility' => 'tab_change', 'window_blur' => 'tab_change', 'screen' => 'tab_change',
    'fullscreen' => 'fullscreen_exit', 'copy' => 'copy_paste', 'paste' => 'copy_paste',
    'audio' => 'audio_detected', 'noise' => 'audio_detected', 'voice' => 'audio_detected',
    'gaze' => 'gaze_away', 'eye' => 'gaze_away', 'eye_tracking' => 'gaze_away',
    'object' => 'object_detected', 'object_detection' => 'object_detected', 'phone_detected' => 'object_detected',
];

const PROCTORING_RELEVANT_OBJECTS = ['cell phone', 'book'];

function proctoring_normalize_type(string $type): ?string {
    $type = strtolower(trim($type));
    if (isset(PROCTORING_TYPES[$type])) {
        return $type;
    }
    return PROCTORING_TYPE_ALIASES[$type] ?? null;
}

function proctoring_label(string $type): string {
    return PROCTORING_TYPES[$type][0] ?? $type;
}

function proctoring_object_label(string $class): string {
    return ['cell phone' => 'téléphone', 'book' => 'livre'][$class] ?? $class;
}

/**
 * Enregistre un signalement. Les signalements identiques rapprochés (moins de 30 s) sont regroupés
 * pour ne pas noyer l'enseignant sous des doublons.
 */
function proctoring_record_incident(mysqli $conn, array $attempt, string $type, string $description, ?string $imagePath): int {
    $attemptId = (int) $attempt['id'];
    $examId = (int) $attempt['exam_id'];
    $userId = (int) $attempt['user_id'];
    $description = mb_substr($description, 0, 1000);

    $stmt = $conn->prepare("SELECT id FROM proctoring_incidents WHERE attempt_id = ? AND incident_type = ? AND timestamp >= NOW() - INTERVAL 30 SECOND ORDER BY id DESC LIMIT 1");
    $stmt->bind_param("is", $attemptId, $type);
    $stmt->execute();
    $recent = $stmt->get_result()->fetch_assoc();
    if ($recent) {
        if ($imagePath) {
            $up = $conn->prepare("UPDATE proctoring_incidents SET image_path = COALESCE(image_path, ?), updated_at = NOW() WHERE id = ?");
            $up->bind_param("si", $imagePath, $recent['id']);
            $up->execute();
        }
        return (int) $recent['id'];
    }

    $severity = PROCTORING_TYPES[$type][1] ?? 'low';
    $details = json_encode(['browser' => mb_substr($_SERVER['HTTP_USER_AGENT'] ?? '', 0, 300)]);
    $stmt = $conn->prepare("INSERT INTO proctoring_incidents (attempt_id, exam_id, user_id, incident_type, severity, description, status, timestamp, created_at, image_path, details) VALUES (?, ?, ?, ?, ?, ?, 'pending', NOW(), NOW(), ?, ?)");
    $stmt->bind_param("iiisssss", $attemptId, $examId, $userId, $type, $severity, $description, $imagePath, $details);
    if (!$stmt->execute()) {
        error_log('proctoring_record_incident: ' . $stmt->error);
        json_response(['success' => false, 'message' => 'Erreur lors de l\'enregistrement'], 500);
    }
    return (int) $conn->insert_id;
}
