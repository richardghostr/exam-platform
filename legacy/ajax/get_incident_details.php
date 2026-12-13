<?php

require_once '../includes/config.php';
require_once '../includes/db.php';
require_once '../includes/auth.php';

header('Content-Type: application/json');

if (!isLoggedIn() || !in_array($_SESSION['role'] ?? '', ['teacher', 'admin'], true)) {
    echo json_encode(['success' => false, 'message' => 'Non autorisé']);
    exit();
}

$incidentId = isset($_GET['id']) ? intval($_GET['id']) : 0;

if ($incidentId <= 0) {
    echo json_encode(['success' => false, 'message' => 'ID d\'incident invalide']);
    exit();
}

try {
    $query = "
        SELECT pi.*, ea.exam_id, e.title as exam_title, 
               u.username, u.first_name, u.last_name
        FROM proctoring_incidents pi
        JOIN exam_attempts ea ON pi.attempt_id = ea.id
        JOIN exams e ON ea.exam_id = e.id
        JOIN users u ON ea.user_id = u.id
        WHERE pi.id = ? AND (e.teacher_id = ? OR ? = 1)
    ";

    $stmt = $conn->prepare($query);
    $teacherId = (int) $_SESSION['user_id'];
    $isAdmin = ($_SESSION['role'] === 'admin') ? 1 : 0;
    $stmt->bind_param("iii", $incidentId, $teacherId, $isAdmin);
    $stmt->execute();
    $result = $stmt->get_result();
    
    if ($result->num_rows === 0) {
        echo json_encode([
            'success' => false, 
            'message' => 'Incident non trouvé ou accès refusé'
        ]);
        exit();
    }
    
    $incident = $result->fetch_assoc();
    
    echo json_encode([
        'success' => true,
        'incident' => $incident
    ]);

} catch (Exception $e) {
    error_log("Erreur dans get_incident_details.php: " . $e->getMessage());
    echo json_encode([
        'success' => false,
        'message' => 'Erreur serveur'
    ]);
}