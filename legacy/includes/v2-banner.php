<?php
/**
 * Bandeau d'annonce de la nouvelle version (v2).
 * Affiché seulement si V2_ANNOUNCE=1 : à activer une fois la migration des données faite
 * (python -m app.cli migrate-legacy), pour ne jamais annoncer des données qui n'y seraient pas.
 */
if (env_value('V2_ANNOUNCE', '0') !== '1') {
    return;
}
?>
<div role="note" style="background:#1f3a93;color:#fff;padding:8px 16px;font-size:14px;text-align:center;position:relative;z-index:2000;">
    ExamSafe évolue : vos examens, copies et notes sont repris dans la nouvelle version, avec le même mot de passe.
    <a href="<?= htmlspecialchars(V2_URL . '/login', ENT_QUOTES) ?>" style="color:#fff;font-weight:600;text-decoration:underline;margin-left:8px;">Ouvrir la nouvelle version</a>
</div>
