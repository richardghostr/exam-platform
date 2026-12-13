<?php
/**
 * Envoi d'e-mails centralisé. La configuration vient de l'environnement (config.php) :
 * en développement, les messages arrivent dans Mailpit (http://localhost:8025).
 */
require_once __DIR__ . '/../vendor/autoload.php';

use PHPMailer\PHPMailer\PHPMailer;

function app_mailer(): PHPMailer {
    $mail = new PHPMailer(true);
    $mail->isSMTP();
    $mail->Host = SMTP_HOST;
    $mail->Port = SMTP_PORT;
    $mail->CharSet = 'UTF-8';
    if (SMTP_USER !== '') {
        $mail->SMTPAuth = true;
        $mail->Username = SMTP_USER;
        $mail->Password = SMTP_PASS;
    }
    if (SMTP_SECURE !== '') {
        $mail->SMTPSecure = SMTP_SECURE;
    } else {
        $mail->SMTPAutoTLS = false;
    }
    $mail->setFrom(FROM_EMAIL, FROM_NAME);
    return $mail;
}

/** Envoie un message ; retourne false (et journalise) en cas d'échec, sans exposer l'erreur. */
function send_app_mail(string $to, string $name, string $subject, string $html, string $text): bool {
    try {
        $mail = app_mailer();
        $mail->addAddress($to, $name);
        $mail->isHTML(true);
        $mail->Subject = $subject;
        $mail->Body = $html;
        $mail->AltBody = $text;
        return $mail->send();
    } catch (Throwable $e) {
        error_log('mail: ' . $e->getMessage());
        return false;
    }
}
