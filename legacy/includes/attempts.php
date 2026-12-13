<?php
/**
 * Clôture d'une tentative (remise par l'étudiant ou temps écoulé). Une seule implémentation,
 * utilisée par ajax/finish-exam.php et student/take-exam.php : chaque copie remise produit
 * exactement un résultat visible par l'enseignant.
 */

/** Durée effective : min(début + durée, date de fin de l'examen). */
function attempt_deadline(array $attempt, array $exam): int {
    $deadline = strtotime($attempt['start_time']) + ((int) $exam['duration']) * 60;
    if (!empty($exam['end_date'])) {
        $deadline = min($deadline, strtotime($exam['end_date']));
    }
    return $deadline;
}

/**
 * Remet la copie. Idempotent : un second appel ne crée rien.
 * Retourne ['finalized' => bool, 'score' => ?float, 'passed' => ?bool, 'pending_review' => bool, ...].
 */
function finalize_attempt(mysqli $conn, int $attemptId, int $userId, string $reason = 'user'): ?array {
    $attempt = db_fetch_row("
        SELECT a.*, e.title AS exam_title, e.passing_score
        FROM exam_attempts a JOIN exams e ON e.id = a.exam_id
        WHERE a.id = ? AND a.user_id = ?
    ", [$attemptId, $userId], 'ii');
    if (!$attempt) {
        return null;
    }

    $conn->begin_transaction();
    try {
        $close = $conn->prepare("UPDATE exam_attempts SET status = 'completed', end_time = NOW() WHERE id = ? AND status = 'in_progress'");
        $close->bind_param("i", $attemptId);
        $close->execute();
        if ($close->affected_rows !== 1) {
            $conn->rollback();
            return ['finalized' => false, 'already' => true, 'attempt_id' => $attemptId];
        }
        $examId = (int) $attempt['exam_id'];
        db_update("UPDATE exam_sessions SET status = 'completed', end_time = NOW() WHERE exam_id = ? AND user_id = ? AND status = 'in_progress'",
            [$examId, $userId], 'ii');

        $totals = db_fetch_row("
            SELECT COALESCE(SUM(q.points), 0) AS total,
                   COALESCE(SUM(ua.points_awarded), 0) AS earned,
                   COUNT(ua.id) AS answered,
                   COUNT(q.id) AS questions,
                   SUM(q.question_type IN ('essay', 'short_answer')) AS manual
            FROM questions q
            LEFT JOIN user_answers ua ON ua.question_id = q.id AND ua.attempt_id = ?
            WHERE q.exam_id = ?
        ", [$attemptId, $examId], 'ii');
        $total = (float) $totals['total'];
        $earned = (float) $totals['earned'];
        $manual = ((int) $totals['manual']) > 0;
        $score = $total > 0 ? round($earned / $total * 100, 2) : 0;
        $passing = (int) $attempt['passing_score'];
        $passed = $score >= $passing ? 1 : 0;
        $timeSpent = max(0, time() - strtotime($attempt['start_time']));

        $status = $manual ? 'completed' : 'graded';
        db_update("UPDATE exam_attempts SET score = ?, status = ? WHERE id = ?", [$score, $status, $attemptId], 'dsi');

        $isGraded = $manual ? '0' : '1';
        db_update("
            INSERT INTO exam_results (exam_id, user_id, attempt_id, score, total_points, points_earned, passing_score,
                                      passed, time_spent, completed_at, status, is_graded)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)
        ", [$examId, $userId, $attemptId, $score, (int) $total, $earned, $passing, $passed, $timeSpent, $status, $isGraded],
            'iiididiiiss');

        $message = $reason === 'timeout'
            ? "Le temps de l'examen « {$attempt['exam_title']} » est écoulé : votre copie a été remise automatiquement."
            : "Vous avez remis votre copie de l'examen « {$attempt['exam_title']} ».";
        db_update("INSERT INTO notifications (user_id, title, message, type, is_read, created_at) VALUES (?, 'Copie remise', ?, 'info', 0, NOW())",
            [$userId, $message], 'is');
        $conn->commit();
    } catch (Throwable $e) {
        $conn->rollback();
        error_log('finalize_attempt: ' . $e->getMessage());
        throw $e;
    }

    return [
        'finalized' => true,
        'attempt_id' => $attemptId,
        // Note provisoire tant qu'une réponse rédigée attend l'enseignant : on ne l'annonce pas.
        'score' => $manual ? null : $score,
        'passed' => $manual ? null : (bool) $passed,
        'pending_review' => $manual,
        'questions_total' => (int) $totals['questions'],
        'questions_answered' => (int) $totals['answered'],
    ];
}

/** Un étudiant peut-il passer cet examen ? Inscription directe, classe attribuée, ou examen sans classe. */
function student_can_take_exam(mysqli $conn, int $examId, int $studentId): bool {
    $row = db_fetch_row("
        SELECT
            EXISTS (SELECT 1 FROM exam_enrollments ee WHERE ee.exam_id = ? AND ee.student_id = ?) AS enrolled,
            EXISTS (SELECT 1 FROM exam_classes ec JOIN user_classes uc ON uc.class_id = ec.class_id
                    WHERE ec.exam_id = ? AND uc.user_id = ?) AS in_class,
            NOT EXISTS (SELECT 1 FROM exam_classes ec WHERE ec.exam_id = ?) AS open_exam
    ", [$examId, $studentId, $examId, $studentId, $examId], 'iiiii');
    return $row && ($row['enrolled'] || $row['in_class'] || $row['open_exam']);
}
