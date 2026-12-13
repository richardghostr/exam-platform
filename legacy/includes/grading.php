<?php
/**
 * Correction des copies (ancienne application), partagée entre l'espace enseignant et l'espace admin.
 *
 * - Les questions fermées (choix, vrai/faux) sont corrigées automatiquement à l'enregistrement.
 * - Les réponses courtes et les rédactions sont corrigées par un humain ; tant qu'elles ne le sont pas,
 *   la copie reste « à corriger » et la note n'est pas définitive.
 * - Un enseignant n'accède qu'aux copies de ses examens ; un administrateur à toutes.
 */

const MANUAL_QUESTION_TYPES = ['essay', 'short_answer'];

/** Charge le résultat et vérifie le droit d'y accéder ; null sinon. */
function grading_load_result(mysqli $conn, int $resultId): ?array {
    $userId = (int) ($_SESSION['user_id'] ?? 0);
    $isAdmin = (($_SESSION['role'] ?? '') === 'admin') ? 1 : 0;
    $stmt = $conn->prepare("
        SELECT er.*, e.title AS exam_title, e.teacher_id, e.passing_score AS exam_passing_score,
               u.email, u.full_name, u.first_name
        FROM exam_results er
        JOIN exams e ON e.id = er.exam_id
        JOIN users u ON u.id = er.user_id
        WHERE er.id = ? AND (e.teacher_id = ? OR ? = 1)
    ");
    $stmt->bind_param("iii", $resultId, $userId, $isAdmin);
    $stmt->execute();
    return $stmt->get_result()->fetch_assoc() ?: null;
}

/** Recalcule points et pourcentage du résultat (et de la tentative) à partir des réponses. */
function grading_recompute(mysqli $conn, array $result): array {
    $examId = (int) $result['exam_id'];
    $attemptId = (int) $result['attempt_id'];
    $totals = db_fetch_row("
        SELECT COALESCE(SUM(q.points), 0) AS total,
               COALESCE(SUM(ua.points_awarded), 0) AS earned,
               SUM(q.question_type IN ('essay', 'short_answer') AND ua.id IS NOT NULL AND ua.graded_at IS NULL
                   AND COALESCE(TRIM(ua.answer_text), '') <> '') AS pending
        FROM questions q
        LEFT JOIN user_answers ua ON ua.question_id = q.id AND ua.attempt_id = ?
        WHERE q.exam_id = ?
    ", [$attemptId, $examId], 'ii');
    $total = (float) $totals['total'];
    $earned = (float) $totals['earned'];
    $score = $total > 0 ? round($earned / $total * 100, 2) : 0;
    $passing = (int) ($result['passing_score'] ?: $result['exam_passing_score']);
    $passed = $score >= $passing ? 1 : 0;
    db_update("UPDATE exam_results SET total_points = ?, points_earned = ?, score = ?, passed = ? WHERE id = ?",
        [(int) $total, $earned, $score, $passed, (int) $result['id']], 'iddii');
    db_update("UPDATE exam_attempts SET score = ? WHERE id = ?", [$score, $attemptId], 'di');
    return ['total' => $total, 'earned' => $earned, 'score' => $score, 'passed' => $passed,
            'pending' => (int) $totals['pending']];
}

/** Note une question. Retourne un message d'erreur, ou null si tout s'est bien passé. */
function grading_grade_question(mysqli $conn, array $result, int $questionId, float $points, string $feedback): ?string {
    if (($result['is_graded'] ?? '0') === '1') {
        return "Cette copie est déjà finalisée.";
    }
    $question = db_fetch_row("SELECT id, points FROM questions WHERE id = ? AND exam_id = ?",
        [$questionId, (int) $result['exam_id']], 'ii');
    if (!$question) {
        return "Question introuvable dans cet examen.";
    }
    $max = (float) $question['points'];
    if ($points < 0 || $points > $max) {
        return "La note doit être comprise entre 0 et $max.";
    }
    $attemptId = (int) $result['attempt_id'];
    $graderId = (int) $_SESSION['user_id'];
    $isCorrect = $points >= $max ? 1 : 0;
    $feedback = mb_substr(trim(mb_scrub($feedback, 'UTF-8')), 0, 5000);
    $existing = db_fetch_row("SELECT id FROM user_answers WHERE attempt_id = ? AND question_id = ?", [$attemptId, $questionId], 'ii');
    if ($existing) {
        db_update("UPDATE user_answers SET points_awarded = ?, is_correct = ?, feedback = ?, graded_by = ?, graded_at = NOW() WHERE id = ?",
            [$points, $isCorrect, $feedback, $graderId, (int) $existing['id']], 'disii');
    } else {
        // Question laissée sans réponse : la note (généralement 0) et le commentaire sont tout de même enregistrés.
        db_update("INSERT INTO user_answers (attempt_id, question_id, user_id, answer_text, points_awarded, is_correct, feedback, graded_by, graded_at, created_at)
                   VALUES (?, ?, ?, '', ?, ?, ?, ?, NOW(), NOW())",
            [$attemptId, $questionId, (int) $result['user_id'], $points, $isCorrect, $feedback, $graderId], 'iiidisi');
    }
    grading_recompute($conn, $result);
    logActivity($graderId, 'grade_question', 'exam_result', (int) $result['id'], "Question $questionId notée $points/$max");
    return null;
}

/** Finalise la copie : toutes les réponses à correction manuelle doivent avoir été notées. */
function grading_finalize(mysqli $conn, array $result): ?string {
    if (($result['is_graded'] ?? '0') === '1') {
        return null;
    }
    $totals = grading_recompute($conn, $result);
    if ($totals['pending'] > 0) {
        return "Il reste {$totals['pending']} réponse(s) à corriger avant de finaliser.";
    }
    $graderId = (int) $_SESSION['user_id'];
    db_update("UPDATE exam_results SET is_graded = '1', status = 'graded', graded_by = ?, graded_at = NOW() WHERE id = ?",
        [$graderId, (int) $result['id']], 'ii');
    db_update("UPDATE exam_attempts SET status = 'graded' WHERE id = ?", [(int) $result['attempt_id']], 'i');
    $title = "Copie corrigée";
    $message = "Votre copie de l'examen « {$result['exam_title']} » a été corrigée : {$totals['score']} %.";
    db_update("INSERT INTO notifications (user_id, title, message, type, is_read, created_at) VALUES (?, ?, ?, 'info', 0, NOW())",
        [(int) $result['user_id'], $title, $message], 'iss');
    logActivity($graderId, 'finalize_grading', 'exam_result', (int) $result['id'], "Note finale {$totals['score']} %");
    return null;
}

function grading_save_notes(array $result, string $notes): void {
    db_update("UPDATE exam_results SET teacher_notes = ? WHERE id = ?", [mb_substr(trim(mb_scrub($notes, 'UTF-8')), 0, 10000), (int) $result['id']], 'si');
}

/** Envoie à l'étudiant sa note et les commentaires (une fois la copie finalisée). */
function grading_send_feedback(array $result): ?string {
    if (($result['is_graded'] ?? '0') !== '1') {
        return "Finalisez la correction avant d'envoyer le retour à l'étudiant.";
    }
    require_once __DIR__ . '/mailer.php';
    $name = $result['full_name'] ?: $result['first_name'];
    $notes = trim((string) ($result['teacher_notes'] ?? ''));
    $link = SITE_URL . 'student/exam-result.php?attempt_id=' . (int) $result['attempt_id'];
    $html = '<p>Bonjour ' . htmlspecialchars($name) . ',</p>'
        . '<p>Votre copie de l\'examen <strong>' . htmlspecialchars($result['exam_title']) . '</strong> a été corrigée : '
        . '<strong>' . htmlspecialchars((string) round((float) $result['score'], 1)) . ' %</strong>.</p>'
        . ($notes !== '' ? '<p>Commentaire de l\'enseignant :</p><blockquote>' . nl2br(htmlspecialchars($notes)) . '</blockquote>' : '')
        . '<p><a href="' . htmlspecialchars($link) . '">Consulter ma copie</a></p>';
    $text = "Bonjour $name,\n\nVotre copie de l'examen « {$result['exam_title']} » a été corrigée : "
        . round((float) $result['score'], 1) . " %.\n" . ($notes !== '' ? "\nCommentaire de l'enseignant :\n$notes\n" : '')
        . "\nConsulter ma copie : $link";
    if (!send_app_mail($result['email'], $name, 'Votre copie corrigée - ' . $result['exam_title'], $html, $text)) {
        return "L'e-mail n'a pas pu être envoyé. Réessayez plus tard.";
    }
    logActivity((int) $_SESSION['user_id'], 'send_feedback', 'exam_result', (int) $result['id'], 'Retour envoyé à l\'étudiant');
    return null;
}

/** Point d'entrée commun des pages grade-question / grade-submission / save-teacher-notes / send-feedback. */
function grading_handle(mysqli $conn, string $action): never {
    $resultId = (int) ($_POST['result_id'] ?? $_GET['result_id'] ?? 0);
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        require_csrf_for_action(); // liens GET : jeton obligatoire
    }
    $result = grading_load_result($conn, $resultId);
    if (!$result) {
        setFlashMessage('danger', "Copie introuvable ou accès refusé.");
        header('Location: index.php');
        exit();
    }
    $error = match ($action) {
        'question' => grading_grade_question($conn, $result, (int) ($_POST['question_id'] ?? 0),
            (float) str_replace(',', '.', (string) ($_POST['points_awarded'] ?? '0')), (string) ($_POST['feedback'] ?? '')),
        'notes' => (function () use ($result) { grading_save_notes($result, (string) ($_POST['teacher_notes'] ?? '')); return null; })(),
        'finalize' => grading_finalize($conn, $result),
        'feedback' => grading_send_feedback($result),
    };
    $done = ['question' => 'Note enregistrée.', 'notes' => 'Notes enregistrées.',
             'finalize' => 'Correction finalisée : l\'étudiant a été notifié.', 'feedback' => 'Retour envoyé à l\'étudiant.'];
    setFlashMessage($error ? 'danger' : 'success', $error ?? $done[$action]);
    header('Location: view-submission.php?result_id=' . $resultId);
    exit();
}
