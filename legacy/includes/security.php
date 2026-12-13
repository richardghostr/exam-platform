<?php
/**
 * Socle de sécurité commun à toutes les pages de l'ancienne application.
 * Chargé automatiquement par config.php.
 *
 * - En-têtes de sécurité HTTP.
 * - Protection CSRF :
 *   1. toute requête qui n'est pas GET/HEAD doit venir du même site (en-tête Origin, ou Referer) ;
 *   2. les actions déclenchées par un lien GET (activer, supprimer…) exigent un jeton (`csrf_query()`).
 * - Utilitaires : réponses JSON, contrôle de propriété d'une tentative, enregistrement d'image sûr.
 */

function legacy_security_bootstrap(): void {
    if (!headers_sent()) {
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        header('Referrer-Policy: strict-origin-when-cross-origin');
        header_remove('X-Powered-By');
    }
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true) && !request_is_same_origin()) {
        http_response_code(403);
        if (wants_json()) {
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['success' => false, 'message' => 'Requête refusée (origine inconnue).']);
        } else {
            echo 'Requête refusée : elle ne provient pas de ce site.';
        }
        exit();
    }
}

function request_is_same_origin(): bool {
    $host = $_SERVER['HTTP_HOST'] ?? '';
    $source = $_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '');
    if ($source === '' || $source === 'null') {
        // Navigateurs récents : Origin est toujours envoyé sur un POST. Son absence signale un client
        // non navigateur (curl…), qui ne porte pas le cookie d'un tiers : pas de risque CSRF.
        return empty($_COOKIE[session_name()]);
    }
    $parts = parse_url($source);
    if (!$parts || empty($parts['host'])) {
        return false;
    }
    $origin_host = $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    return strcasecmp($origin_host, $host) === 0;
}

function wants_json(): bool {
    $accept = $_SERVER['HTTP_ACCEPT'] ?? '';
    $type = $_SERVER['CONTENT_TYPE'] ?? '';
    return str_contains($accept, 'application/json') || str_contains($type, 'application/json')
        || str_contains($_SERVER['SCRIPT_NAME'] ?? '', '/ajax/');
}

/** Jeton CSRF de la session (créé à la demande). */
function csrf_token(): string {
    if (empty($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf_token'];
}

/** Paramètre à ajouter aux liens qui déclenchent une action : `?action=delete&id=3&<?= csrf_query() ?>`. */
function csrf_query(): string {
    return 'csrf=' . urlencode(csrf_token());
}

function csrf_field(): string {
    return '<input type="hidden" name="csrf" value="' . htmlspecialchars(csrf_token(), ENT_QUOTES, 'UTF-8') . '">';
}

function csrf_valid(?string $token): bool {
    return is_string($token) && !empty($_SESSION['csrf_token']) && hash_equals($_SESSION['csrf_token'], $token);
}

/** À appeler avant toute action déclenchée par GET. */
function require_csrf_for_action(): void {
    if (!csrf_valid($_GET['csrf'] ?? ($_POST['csrf'] ?? null))) {
        http_response_code(403);
        exit('Lien d\'action expiré ou invalide. Revenez à la page précédente et réessayez.');
    }
}

function json_response(array $payload, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload);
    exit();
}

/**
 * Retourne la tentative si elle appartient à l'étudiant connecté et est en cours ; sinon répond 403.
 * L'identité vient TOUJOURS de la session, jamais de la requête.
 */
function require_own_attempt(mysqli $conn, int $attempt_id, bool $must_be_in_progress = true): array {
    if (empty($_SESSION['user_id']) || ($_SESSION['role'] ?? '') !== 'student') {
        json_response(['success' => false, 'message' => 'Non autorisé'], 403);
    }
    $sql = 'SELECT * FROM exam_attempts WHERE id = ? AND user_id = ?' . ($must_be_in_progress ? " AND status = 'in_progress'" : '');
    $stmt = $conn->prepare($sql);
    $user_id = (int) $_SESSION['user_id'];
    $stmt->bind_param('ii', $attempt_id, $user_id);
    $stmt->execute();
    $attempt = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$attempt) {
        json_response(['success' => false, 'message' => 'Tentative introuvable ou terminée'], 403);
    }
    return $attempt;
}

/**
 * Enregistre une image envoyée en data URL (JPEG ou PNG, 2 Mo max) dans uploads/<sous-dossier>.
 * Le contenu est vérifié (pas seulement l'extension annoncée). Retourne le chemin relatif ou null.
 */
function save_data_url_image(?string $data_url, string $subdir, string $prefix): ?string {
    if (!$data_url || !preg_match('#^data:image/(jpeg|jpg|png);base64,(.+)$#', $data_url, $m)) {
        return null;
    }
    $binary = base64_decode($m[2], true);
    if ($binary === false || strlen($binary) > 2 * 1024 * 1024) {
        return null;
    }
    $info = @getimagesizefromstring($binary);
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG], true)) {
        return null;
    }
    $subdir = preg_replace('/[^a-z_]/', '', $subdir);
    $ext = $info[2] === IMAGETYPE_PNG ? 'png' : 'jpg';
    $name = preg_replace('/[^A-Za-z0-9_]/', '', $prefix) . '_' . bin2hex(random_bytes(8)) . '.' . $ext;
    $dir = UPLOADS_PATH . '/' . $subdir;
    if (!is_dir($dir)) {
        mkdir($dir, 0755, true);
    }
    if (file_put_contents($dir . '/' . $name, $binary) === false) {
        return null;
    }
    return 'uploads/' . $subdir . '/' . $name;
}

/**
 * Déplace une image envoyée par formulaire après vérification de son contenu réel.
 * Retourne le chemin relatif (uploads/...) ou null.
 */
function store_uploaded_image(array $file, string $subdir, string $prefix): ?string {
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || ($file['size'] ?? 0) > 5 * 1024 * 1024) {
        return null;
    }
    $info = @getimagesize($file['tmp_name']);
    $allowed = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_GIF => 'gif', IMAGETYPE_WEBP => 'webp'];
    if (!$info || !isset($allowed[$info[2]])) {
        return null;
    }
    $subdir = preg_replace('/[^a-z_]/', '', $subdir);
    $dir = UPLOADS_PATH . '/' . $subdir;
    if (!is_dir($dir)) {
        mkdir($dir, 0755, true);
    }
    $name = preg_replace('/[^A-Za-z0-9_]/', '', $prefix) . '_' . bin2hex(random_bytes(8)) . '.' . $allowed[$info[2]];
    if (!move_uploaded_file($file['tmp_name'], $dir . '/' . $name)) {
        return null;
    }
    return 'uploads/' . $subdir . '/' . $name;
}
