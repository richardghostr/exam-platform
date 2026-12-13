<?php
/**
 * Configuration de l'ancienne application ExamSafe (v1, PHP).
 *
 * Tout ce qui dépend de l'environnement est lu dans les variables d'environnement
 * (voir docker-compose.yml, service « legacy-web ») : aucun secret n'est écrit dans le code.
 */

function env_value(string $name, string $default = ''): string {
    $value = getenv($name);
    return ($value === false || $value === '') ? $default : $value;
}

define('APP_ENV', env_value('APP_ENV', 'development'));
define('IS_PRODUCTION', APP_ENV === 'production');

// Configuration de base
define('SITE_NAME', 'ExamSafe');
define('SITE_URL', rtrim(env_value('SITE_URL', 'http://localhost:8080'), '/') . '/');
// Nouvelle plateforme (v2). Les liens « Nouvelle version » y renvoient.
define('V2_URL', rtrim(env_value('V2_URL', 'http://localhost:3000'), '/'));

// SMTP — les identifiants ne doivent JAMAIS être écrits dans le code.
define('SMTP_HOST', env_value('SMTP_HOST', 'localhost'));
define('SMTP_USER', env_value('SMTP_USER'));
define('SMTP_PASS', env_value('SMTP_PASS'));
define('SMTP_SECURE', env_value('SMTP_SECURE', ''));   // '', 'ssl' ou 'tls'
define('SMTP_PORT', (int) env_value('SMTP_PORT', '1025'));
define('FROM_EMAIL', env_value('FROM_EMAIL', 'noreply@examsafe.example'));
define('FROM_NAME', SITE_NAME);
define('EMAIL_FROM', FROM_EMAIL);
define('EMAIL_NAME', SITE_NAME);

// Base de données
define('DB_HOST', env_value('DB_HOST', 'localhost'));
define('DB_PORT', (int) env_value('DB_PORT', '3306'));
define('DB_USER', env_value('DB_USER', 'root'));
define('DB_PASS', env_value('DB_PASS'));
define('DB_NAME', env_value('DB_NAME', 'exam_platform'));

// Fuseau horaire
date_default_timezone_set('Europe/Paris');

// Erreurs : jamais affichées en production (elles révèlent la structure de la base).
error_reporting(E_ALL);
ini_set('display_errors', IS_PRODUCTION ? '0' : '1');
ini_set('log_errors', '1');

// Session : cookie inaccessible au JavaScript, jamais envoyé par un site tiers.
if (session_status() === PHP_SESSION_NONE) {
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    ini_set('session.use_only_cookies', '1');
    ini_set('session.use_strict_mode', '1');
    session_start();
}

// Types d'utilisateurs
define('USER_ADMIN', 'admin');
define('USER_TEACHER', 'teacher');
define('USER_STUDENT', 'student');

// Chemins de l'application
define('ROOT_PATH', dirname(__DIR__));
define('INCLUDES_PATH', ROOT_PATH . '/includes');
define('UPLOADS_PATH', ROOT_PATH . '/uploads');
define('ASSETS_PATH', ROOT_PATH . '/assets');

// Types d'incidents
define('INCIDENT_WARNING', 'warning');
define('INCIDENT_MODERATE', 'moderate');
define('INCIDENT_SEVERE', 'severe');

// Statuts d'examen
define('EXAM_DRAFT', 'draft');
define('EXAM_ACTIVE', 'active');
define('EXAM_COMPLETED', 'completed');
define('EXAM_ARCHIVED', 'archived');

// Types de questions
define('QUESTION_MCQ', 'mcq');
define('QUESTION_TRUE_FALSE', 'true_false');
define('QUESTION_SHORT_ANSWER', 'short_answer');
define('QUESTION_ESSAY', 'essay');
define('QUESTION_MATCHING', 'matching');

// Dossiers d'envoi
foreach (['', '/screenshots', '/certificates', '/profile_images', '/profiles', '/proctoring', '/questions', '/reference'] as $dir) {
    if (!is_dir(UPLOADS_PATH . $dir)) {
        @mkdir(UPLOADS_PATH . $dir, 0755, true);
    }
}

require_once __DIR__ . '/security.php';
legacy_security_bootstrap();
