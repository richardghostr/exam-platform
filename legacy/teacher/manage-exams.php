<?php
require_once __DIR__ . '/../includes/guard.php';
require_area('teacher');
if (session_status() === PHP_SESSION_NONE) { session_start(); }
require_once '../includes/config.php';
require_once '../includes/db.php';
require_once '../includes/functions.php';

// Définir le titre de la page
$pageTitle = "Gérer les examens";

// Récupérer l'ID de l'enseignant
$teacherId = $_SESSION['user_id'];

// Traitement des actions (liens GET protégés par un jeton CSRF)
if (isset($_GET['action']) && isset($_GET['id'])) {
    require_csrf_for_action();
    $examId = (int) $_GET['id'];
    $action = $_GET['action'];

    // Vérifier que l'examen appartient à l'enseignant
    $exam = db_fetch_row("SELECT * FROM exams WHERE id = ? AND teacher_id = ?", [$examId, (int) $teacherId], 'ii');

    if ($exam) {
        switch ($action) {
            case 'activate':
                db_update("UPDATE exams SET status = 'published' WHERE id = ?", [$examId], 'i');
                $successMessage = "L'examen a été publié avec succès.";
                break;

            case 'deactivate':
                db_update("UPDATE exams SET status = 'draft' WHERE id = ?", [$examId], 'i');
                $successMessage = "L'examen a été repassé en brouillon.";
                break;

            case 'delete':
                // Un examen déjà passé n'est jamais supprimé : les copies et les notes sont conservées.
                $history = db_fetch_row(
                    "SELECT (SELECT COUNT(*) FROM exam_results WHERE exam_id = ?)
                          + (SELECT COUNT(*) FROM exam_attempts WHERE exam_id = ?) AS n",
                    [$examId, $examId], 'ii');
                if ((int) ($history['n'] ?? 0) > 0) {
                    $errorMessage = "Impossible de supprimer cet examen : des étudiants l'ont déjà passé.";
                } else {
                    $conn->begin_transaction();
                    db_update("DELETE qo FROM question_options qo JOIN questions q ON q.id = qo.question_id WHERE q.exam_id = ?", [$examId], 'i');
                    db_update("DELETE FROM questions WHERE exam_id = ?", [$examId], 'i');
                    db_update("DELETE FROM exam_classes WHERE exam_id = ?", [$examId], 'i');
                    db_update("DELETE FROM exams WHERE id = ?", [$examId], 'i');
                    $conn->commit();
                    $successMessage = "L'examen a été supprimé avec succès.";
                }
                break;

            case 'duplicate':
                $conn->begin_transaction();
                try {
                    $stmt = $conn->prepare("
                        INSERT INTO exams (
                            teacher_id, created_by, title, subject, description, duration, passing_score,
                            start_date, end_date, status, is_proctored, has_essay, randomize_questions,
                            show_results, allow_retake, max_retakes, enable_face_recognition,
                            enable_eye_tracking, enable_audio_monitoring, enable_screen_monitoring, proctoring_enabled
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ");
                    $title = $exam['title'] . ' (copie)';
                    $stmt->bind_param(
                        "iisisiissiiiiiiiiiii",
                        $teacherId, $teacherId, $title, $exam['subject'], $exam['description'], $exam['duration'],
                        $exam['passing_score'], $exam['start_date'], $exam['end_date'], $exam['is_proctored'],
                        $exam['has_essay'], $exam['randomize_questions'], $exam['show_results'], $exam['allow_retake'],
                        $exam['max_retakes'], $exam['enable_face_recognition'], $exam['enable_eye_tracking'],
                        $exam['enable_audio_monitoring'], $exam['enable_screen_monitoring'], $exam['proctoring_enabled']
                    );
                    $stmt->execute();
                    $newExamId = $conn->insert_id;

                    // Copier les questions ET leurs propositions
                    foreach (db_fetch_all("SELECT * FROM questions WHERE exam_id = ? ORDER BY id", [$examId], 'i') as $question) {
                        $q = $conn->prepare("
                            INSERT INTO questions (exam_id, question_text, question_type, points, difficulty, explanation, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, NOW())
                        ");
                        $q->bind_param("ississ", $newExamId, $question['question_text'], $question['question_type'],
                            $question['points'], $question['difficulty'], $question['explanation']);
                        $q->execute();
                        $newQuestionId = $conn->insert_id;
                        foreach (db_fetch_all("SELECT * FROM question_options WHERE question_id = ? ORDER BY id", [(int) $question['id']], 'i') as $option) {
                            $o = $conn->prepare("INSERT INTO question_options (question_id, option_text, is_correct) VALUES (?, ?, ?)");
                            $o->bind_param("isi", $newQuestionId, $option['option_text'], $option['is_correct']);
                            $o->execute();
                        }
                    }
                    $conn->commit();
                    $successMessage = "L'examen a été dupliqué (brouillon).";
                } catch (Throwable $e) {
                    $conn->rollback();
                    error_log('duplicate exam: ' . $e->getMessage());
                    $errorMessage = "Une erreur s'est produite lors de la duplication de l'examen.";
                }
                break;
        }
    } else {
        $errorMessage = "Vous n'avez pas l'autorisation de modifier cet examen.";
    }
}

// Filtres et recherche (valeurs contrôlées, requête paramétrée)
$statusFilter = isset($_GET['status']) && in_array($_GET['status'], ['draft', 'published', 'scheduled', 'completed'], true) ? $_GET['status'] : 'all';
$searchTerm = isset($_GET['search']) ? trim((string) $_GET['search']) : '';

// Construction de la requête SQL
$sql = "
    SELECT 
        e.id,
        e.title,
        e.subject,
        e.duration,
        e.status,
        e.start_date,
        e.end_date,
        e.created_at,
        COUNT(DISTINCT er.user_id) as participants,
        AVG(er.score) as avg_score,
        COUNT(DISTINCT eq.id) as question_count
    FROM exams e
    LEFT JOIN exam_results er ON e.id = er.exam_id
    LEFT JOIN questions eq ON e.id = eq.exam_id
    WHERE e.teacher_id = ?
";

$params = [(int) $teacherId];
$types = 'i';
if ($statusFilter !== 'all') {
    $sql .= " AND e.status = ?";
    $params[] = $statusFilter;
    $types .= 's';
}
if ($searchTerm !== '') {
    $like = '%' . $searchTerm . '%';
    $sql .= " AND (e.title LIKE ? OR e.description LIKE ?)";
    array_push($params, $like, $like);
    $types .= 'ss';
}

$sql .= " GROUP BY e.id ORDER BY e.created_at DESC";

// Exécuter la requête
$exams = db_query($sql, $params, $types);

// Inclure le header
include 'includes/header.php';
?>

<!-- Manage Exams Content -->
<div class="dashboard">
    <style>
        /* Style de base pour toutes les alertes */
.alert {
    position: relative;
    padding: 16px 20px;
    margin: 0 0 20px 0;
    border-radius: 8px;
    font-size: 0.95rem;
    line-height: 1.5;
    display: flex;
    align-items: center;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
    border-left: 4px solid;
    animation: fadeInSlide 0.4s ease-out;
    transition: all 0.3s ease;
}

/* Animation d'apparition */
@keyframes fadeInSlide {
    from {
        opacity: 0;
        transform: translateY(-10px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

/* Alerte succès */
.alert-success {
    background-color: #f0fdf4;
    color: #166534;
    border-color: #22c55e;
}

/* Alerte erreur */
.alert-danger {
    background-color: #fef2f2;
    color: #991b1b;
    border-color: #ef4444;
}

/* Icônes des alertes */
.alert i {
    margin-right: 12px;
    font-size: 1.2rem;
    flex-shrink: 0;
}

.alert-success i {
    color: #22c55e;
}

.alert-danger i {
    color: #ef4444;
}

/* Bouton de fermeture (optionnel) */
.alert .close-alert {
    margin-left: auto;
    background: none;
    border: none;
    font-size: 1.3rem;
    line-height: 1;
    color: inherit;
    opacity: 0.7;
    cursor: pointer;
    transition: opacity 0.2s;
    padding: 0 0 0 15px;
}

.alert .close-alert:hover {
    opacity: 1;
}

/* Effet au survol */
.alert:hover {
    transform: translateY(-2px);
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.1);
}

/* Version avec icône automatique */
.alert-success:not(.no-icon)::before,
.alert-danger:not(.no-icon)::before {
    font-family: "Font Awesome 6 Free";
    font-weight: 900;
    margin-right: 12px;
    font-size: 1.2rem;
}

.alert-success:not(.no-icon)::before {
    content: "\f058"; /* icône check-circle */
    color: #22c55e;
}

.alert-danger:not(.no-icon)::before {
    content: "\f06a"; /* icône exclamation-circle */
    color: #ef4444;
}

/* Responsive */
@media (max-width: 768px) {
    .alert {
        padding: 14px 16px;
        font-size: 0.9rem;
    }
    
    .alert i,
    .alert:not(.no-icon)::before {
        font-size: 1.1rem;
        margin-right: 10px;
    }
}
    </style>
    <?php if (isset($successMessage)): ?>
        <div class="alert alert-success">
            <?php echo $successMessage; ?>
        </div>
    <?php endif; ?>
    
    <?php if (isset($errorMessage)): ?>
        <div class="alert alert-danger">
            <?php echo $errorMessage; ?>
        </div>
    <?php endif; ?>
    
    <div class="filters-bar">
        <div class="search-box">
            <form action="" method="get">
                <div class="search-input">
                    <input style="border-radius: 5px;height: 40px;width: 400px;"type="text" name="search" placeholder="Rechercher un examen..." value="<?php echo htmlspecialchars($searchTerm); ?>">
                    <button type="submit"><i class="fas fa-search" style="margin-left: -390px;"></i></button>
                </div>
            </form>
        </div>
        
        <div class="status-filter">
            <a href="?status=all" class="filter-btn <?php echo $statusFilter === 'all' ? 'active' : ''; ?>">Tous</a>
            <a href="?status=published" class="filter-btn <?php echo $statusFilter === 'published' ? 'active' : ''; ?>">Publiés</a>
            <a href="?status=draft" class="filter-btn <?php echo $statusFilter === 'draft' ? 'active' : ''; ?>">Brouillons</a>
            <a href="?status=scheduled" class="filter-btn <?php echo $statusFilter === 'scheduled' ? 'active' : ''; ?>">Planifiés</a>
            <a href="?status=completed" class="filter-btn <?php echo $statusFilter === 'completed' ? 'active' : ''; ?>">Terminés</a>
        </div>
        
        <div class="create-btn">
            <a href="create-exam.php" class="btn btn-primary" style="text-decoration: none;">
                <i class="fas fa-plus"></i> Créer un examen
            </a>
        </div>
    </div>
    
    <div class="exams-grid" >
        <?php if ($exams->num_rows > 0): ?>
            <?php while ($exam = $exams->fetch_assoc()): ?>
                <div class="card exam-card" >
                    <div class="card-header">
                        <h3 class="exam-title"><?php echo htmlspecialchars($exam['title']); ?></h3>
                        <span class="status-badge <?php echo htmlspecialchars($exam['status']); ?>">
                            <?php echo ['draft' => 'Brouillon', 'published' => 'Publié', 'scheduled' => 'Planifié', 'completed' => 'Terminé'][$exam['status']] ?? htmlspecialchars($exam['status']); ?>
                        </span>
                    </div>
                    
                    <div class="card-body" >
                        <div class="exam-details">
                            <div class="detail-item">
                                <i class="fas fa-book"></i>
                                <span><?php echo htmlspecialchars($exam['subject']); ?></span>
                            </div>
                            <div class="detail-item">
                                <i class="fas fa-clock"></i>
                                <span><?php echo $exam['duration']; ?> minutes</span>
                            </div>
                            <div class="detail-item">
                                <i class="fas fa-question-circle"></i>
                                <span><?php echo $exam['question_count']; ?> questions</span>
                            </div>
                            <div class="detail-item">
                                <i class="fas fa-user-graduate"></i>
                                <span><?php echo $exam['participants']; ?> participants</span>
                            </div>
                            <div class="detail-item">
                                <i class="fas fa-chart-line"></i>
                                <span><?php echo $exam['avg_score'] ? round($exam['avg_score'], 1) . '%' : 'N/A'; ?></span>
                            </div>
                        </div>
                        
                        <div class="exam-dates">
                            <div class="date-item">
                                <i class="fas fa-calendar-alt"></i>
                                <span>Début: <?php echo date('d/m/Y H:i', strtotime($exam['start_date'])); ?></span>
                            </div>
                            <div class="date-item">
                                <i class="fas fa-calendar-check"></i>
                                <span>Fin: <?php echo date('d/m/Y H:i', strtotime($exam['end_date'])); ?></span>
                            </div>
                        </div>
                    </div>
                    
                    <div class="card-footer">
                        <div class="exam-actions" style="margin-left: -15px;text-decoration: none;">
                        
                            <a href="edit-exam.php?id=<?php echo $exam['id']; ?>" class="btn btn-primary btn-sm" style="text-decoration: none;">
                                <i class="fas fa-edit"></i> Modifier
                            </a>
                            <a style="text-decoration: none;" href="view-exam.php?id=<?php echo $exam['id']; ?>" class="btn btn-info btn-sm">
                                <i class="fas fa-eye"></i> Aperçu
                            </a>
                            <a style="text-decoration: none;background-color:purple ;border:none"href="view-results.php?exam_id=<?php echo $exam['id']; ?>" class="btn btn-success btn-sm" >
                                <i class="fas fa-chart-bar"></i> Résultats
                            </a>
                            <a style="text-decoration: none;"href="add-questions.php?exam_id=<?php echo $exam['id']; ?>" class="btn btn-success btn-sm" >
                                <i class="fas fa-plus"></i> Questions
                            </a>
                            <a href="?action=delete&id=<?php echo (int) $exam['id']; ?>&<?php echo csrf_query(); ?>"class="btn btn-success btn-sm" style="background-color: red;border:none">
                                <i class="fas fa-trash"></i> 
                            </a>
                            <div class="dropdown" >
                                <!-- <button class="btn btn-secondary btn-sm dropdown-toggle">
                                    <i class="fas fa-ellipsis-v"></i>
                                </button> -->
                                <!-- <div class="dropdown-menu" >
                                    <?php if ($exam['status'] !== 'published'): ?>
                                        <a href="?action=activate&id=<?php echo (int) $exam['id']; ?>&<?php echo csrf_query(); ?>" class="dropdown-item">
                                            <i class="fas fa-play"></i> Activer
                                        </a>
                                    <?php else: ?>
                                        <a href="?action=deactivate&id=<?php echo (int) $exam['id']; ?>&<?php echo csrf_query(); ?>" class="dropdown-item">
                                            <i class="fas fa-pause"></i> Désactiver
                                        </a>
                                    <?php endif; ?>
                                    <a href="?action=duplicate&id=<?php echo (int) $exam['id']; ?>&<?php echo csrf_query(); ?>" class="dropdown-item">
                                        <i class="fas fa-copy"></i> Dupliquer
                                    </a>
                                    <?php if ($exam['participants'] == 0): ?>
                                        <a href="?action=delete&id=<?php echo (int) $exam['id']; ?>&<?php echo csrf_query(); ?>" class="dropdown-item text-danger" onclick="return confirm('Êtes-vous sûr de vouloir supprimer cet examen ?');">
                                            <i class="fas fa-trash"></i> Supprimer
                                        </a>
                                    <?php endif; ?>
                                </div> -->
                            </div>
                        </div>
                    </div>
                </div>
            <?php endwhile; ?>
        <?php else: ?>
            <div class="empty-state" style="text-align: center;width:100%">
                <div class="empty-icon">
                    <i class="fas fa-file-alt"></i>
                </div>
                <h3>Aucun examen trouvé</h3>
                <p>Vous n'avez pas encore créé d'examen ou aucun examen ne correspond à vos critères de recherche.</p>
                <a href="create-exam.php" class="btn btn-primary">Créer un examen</a>
            </div>
        <?php endif; ?>
    </div>
</div>

<script>
document.addEventListener('DOMContentLoaded', function() {
    // Gestion des dropdowns
    const dropdownToggles = document.querySelectorAll('.dropdown-toggle');
    
    dropdownToggles.forEach(function(toggle) {
        toggle.addEventListener('click', function(e) {
            e.stopPropagation();
            const dropdownMenu = this.nextElementSibling;
            
            // Fermer tous les autres dropdowns
            document.querySelectorAll('.dropdown-menu.show').forEach(function(menu) {
                if (menu !== dropdownMenu) {
                    menu.classList.remove('show');
                }
            });
            
            dropdownMenu.classList.toggle('show');
        });
    });
    
    // Fermer les dropdowns quand on clique ailleurs
    window.addEventListener('click', function() {
        document.querySelectorAll('.dropdown-menu.show').forEach(function(menu) {
            menu.classList.remove('show');
        });
    });
});
</script>

