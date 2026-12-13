-- ExamSafe v1 : tables utilisées par le code mais absentes du dump d'origine.
-- Script NON destructif et rejouable (CREATE TABLE IF NOT EXISTS) : il peut être appliqué tel quel
-- sur la base de production de l'ancienne application.

CREATE TABLE IF NOT EXISTS `user_tokens` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id` int NOT NULL,
  `selector` char(32) NOT NULL,
  `hashed_validator` varchar(255) NOT NULL,
  `type` enum('remember','password_reset') NOT NULL,
  `expires` datetime NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_user_tokens_selector` (`selector`),
  KEY `idx_user_tokens_user` (`user_id`, `type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Limitation des tentatives de connexion (mêmes seuils que la v2 : 8 par compte, 40 par IP / 15 min).
CREATE TABLE IF NOT EXISTS `login_attempts` (
  `id` bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `identifier` varchar(190) NOT NULL,
  `ip` varchar(45) NOT NULL,
  `attempted_at` datetime NOT NULL,
  KEY `idx_login_attempts_identifier` (`identifier`, `attempted_at`),
  KEY `idx_login_attempts_ip` (`ip`, `attempted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `generated_reports` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `token` varchar(64) NOT NULL,
  `report_name` varchar(255) NOT NULL,
  `report_type` varchar(50) NOT NULL,
  `start_date` date NOT NULL,
  `end_date` date NOT NULL,
  `format` varchar(10) NOT NULL,
  `generated_at` datetime NOT NULL,
  `generated_by` int NOT NULL,
  KEY `idx_generated_reports_token` (`token`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `question_matches` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `question_id` int NOT NULL,
  `match_text` text NOT NULL,
  `match_order` int NOT NULL DEFAULT 0,
  KEY `idx_question_matches_question` (`question_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `question_associations` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `question_id` int NOT NULL,
  `left_text` text NOT NULL,
  `right_text` text NOT NULL,
  `position` int NOT NULL DEFAULT 0,
  KEY `idx_question_associations_question` (`question_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `proctoring_reference_images` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `attempt_id` int NOT NULL,
  `student_id` int NOT NULL,
  `image_path` varchar(255) NOT NULL,
  `created_at` datetime NOT NULL,
  KEY `idx_reference_attempt` (`attempt_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `detected_objects` (
  `id` int NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `incident_id` int NOT NULL,
  `object_type` varchar(50) NOT NULL,
  `confidence` decimal(4,3) NOT NULL,
  `created_at` datetime NOT NULL,
  KEY `idx_detected_objects_incident` (`incident_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Colonnes nécessaires à la correction manuelle (ajoutées seulement si absentes).
DROP PROCEDURE IF EXISTS examsafe_add_column;
DELIMITER //
CREATE PROCEDURE examsafe_add_column(IN t VARCHAR(64), IN c VARCHAR(64), IN def TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = t AND COLUMN_NAME = c) THEN
    SET @ddl = CONCAT('ALTER TABLE `', t, '` ADD COLUMN `', c, '` ', def);
    PREPARE stmt FROM @ddl;
    EXECUTE stmt;
    DEALLOCATE PREPARE stmt;
  END IF;
END //
DELIMITER ;

-- Lien entre un résultat et la tentative corrigée (auparavant absent : les copies étaient introuvables).
CALL examsafe_add_column('exam_results', 'attempt_id', 'int DEFAULT NULL');
CALL examsafe_add_column('exam_results', 'teacher_notes', 'text');
CALL examsafe_add_column('user_answers', 'feedback', 'text');
CALL examsafe_add_column('user_answers', 'graded_by', 'int DEFAULT NULL');
CALL examsafe_add_column('user_answers', 'graded_at', 'datetime DEFAULT NULL');
CALL examsafe_add_column('activity_logs', 'description', 'text');
DROP PROCEDURE examsafe_add_column;

-- Résultats manquants pour les tentatives déjà terminées (aucune donnée existante n'est modifiée).
INSERT INTO exam_results (exam_id, user_id, attempt_id, score, total_points, points_earned, passing_score, passed,
                          time_spent, completed_at, status, is_graded)
SELECT a.exam_id, a.user_id, a.id, COALESCE(a.score, 0),
       COALESCE((SELECT SUM(q.points) FROM questions q WHERE q.exam_id = a.exam_id), 0),
       COALESCE((SELECT SUM(ua.points_awarded) FROM user_answers ua WHERE ua.attempt_id = a.id), 0),
       e.passing_score, COALESCE(a.score, 0) >= e.passing_score,
       GREATEST(TIMESTAMPDIFF(SECOND, a.start_time, COALESCE(a.end_time, a.start_time)), 0),
       COALESCE(a.end_time, a.updated_at, a.start_time), 'completed',
       IF(a.status = 'graded', '1', '0')
FROM exam_attempts a
JOIN exams e ON e.id = a.exam_id
WHERE a.status IN ('completed', 'graded')
  AND NOT EXISTS (SELECT 1 FROM exam_results r WHERE r.attempt_id = a.id);
