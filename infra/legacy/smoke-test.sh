#!/usr/bin/env bash
# Test de fumée de l'ancienne application (v1) : vérifie que les failles corrigées le restent.
#   docker compose --profile legacy up -d && bash infra/legacy/smoke-test.sh
# Crée des comptes de test (préfixe smoke_) dans la base MySQL de DÉVELOPPEMENT uniquement.
set -u
BASE="${LEGACY_URL:-http://localhost:8080}"
MAILPIT="${MAILPIT_URL:-http://localhost:8025}"
DC="docker compose --profile legacy"
PASS=0
FAIL=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok()   { PASS=$((PASS + 1)); echo "  ok    $1"; }
ko()   { FAIL=$((FAIL + 1)); echo "  ÉCHEC $1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else ko "$1 (attendu $3, obtenu $2)"; fi; }
sql()  { $DC exec -T legacy-mysql mysql -uroot -plegacy exam_platform -N -e "$1" 2>/dev/null; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
# POST de formulaire « navigateur » (même origine)
post() { local jar="$1"; shift; local url="$1"; shift
         curl -s -o "$TMP/body" -w '%{http_code}' -b "$jar" -c "$jar" -H "Origin: $BASE" "$@" "$BASE$url"; }

STAMP=$(date +%s)
PW="Smoke-Test-2026!"

echo "Nettoyage des comptes de test précédents"
sql "DELETE FROM login_attempts; DELETE ut FROM user_tokens ut JOIN users u ON u.id = ut.user_id WHERE u.username LIKE 'smoke\_%'; DELETE FROM users WHERE username LIKE 'smoke\_%';"

echo "1. Fichiers sensibles non servis"
check "dump SQL refusé"            "$(code "$BASE/database/exam_platform.sql")" 403
check "vendor/ refusé"             "$(code "$BASE/vendor/autoload.php")" 403
check "includes/config.php refusé" "$(code "$BASE/includes/config.php")" 403
check "composer.json refusé"       "$(code "$BASE/composer.json")" 403
check "ancien dossier test/ supprimé" "$(code "$BASE/test/save_data.php")" 404
check "ancienne api/ supprimée"    "$(code "$BASE/api/auth.php")" 404
check "create-ping-file supprimé"  "$(code -X POST "$BASE/ajax/create-ping-file.php")" 404

echo "2. Inscription : impossible de devenir administrateur"
J="$TMP/anon"
post "$J" /register.php --data-urlencode "username=smoke_admin_$STAMP" --data-urlencode "email=smoke_admin_$STAMP@example.com" \
  --data-urlencode "full_name=Smoke Admin" --data-urlencode "role=admin" --data-urlencode "password=$PW" --data-urlencode "confirm_password=$PW" >/dev/null
check "rôle forcé à student" "$(sql "SELECT role FROM users WHERE username='smoke_admin_$STAMP'")" student
post "$J" /register.php --data-urlencode "username=smoke_teacher_$STAMP" --data-urlencode "email=smoke_teacher_$STAMP@example.com" \
  --data-urlencode "full_name=Smoke Prof" --data-urlencode "role=teacher" --data-urlencode "password=$PW" --data-urlencode "confirm_password=$PW" >/dev/null
check "enseignant inscrit inactif" "$(sql "SELECT status FROM users WHERE username='smoke_teacher_$STAMP'")" inactive

echo "3. Connexion"
S="$TMP/student"
st=$(post "$S" /login.php --data-urlencode "username=smoke_admin_$STAMP" --data-urlencode "password=$PW")
check "étudiant connecté (redirection)" "$st" 302
T="$TMP/teacher"
post "$T" /login.php --data-urlencode "username=smoke_teacher_$STAMP" --data-urlencode "password=$PW" >/dev/null
grep -q "non encore activé" "$TMP/body" && ok "enseignant non validé refusé" || ko "enseignant non validé refusé"

echo "4. Protection CSRF (origine)"
check "POST depuis un autre site refusé" \
  "$(code -b "$S" -H 'Origin: https://evil.example' --data 'attempt_id=1&question_id=1' "$BASE/ajax/save-answer.php")" 403

echo "5. Injection SQL (admin/users.php)"
sql "INSERT INTO users (username, email, password, full_name, role, status) VALUES ('smoke_root_$STAMP', 'smoke_root_$STAMP@example.com', '$($DC exec -T legacy-web php -r "echo password_hash('$PW', PASSWORD_DEFAULT);")', 'Smoke Root', 'admin', 'active');"
A="$TMP/admin"
post "$A" /admin/login.php --data-urlencode "username=smoke_root_$STAMP" --data-urlencode "password=$PW" >/dev/null
n_users=$(sql "SELECT COUNT(*) FROM users")
curl -s -b "$A" "$BASE/admin/users.php?search=%27%20OR%201%3D1%20--%20" -o "$TMP/users.html"
grep -qi "sql syntax\|mysqli_sql_exception\|Fatal error" "$TMP/users.html" && ko "recherche avec apostrophe" || ok "recherche avec apostrophe sans erreur SQL"
check "action sans jeton CSRF refusée" "$(code -b "$A" "$BASE/admin/users.php?action=deactivate&id=1")" 403
check "aucun utilisateur modifié" "$(sql "SELECT COUNT(*) FROM users")" "$n_users"

echo "6. Copie d'un autre étudiant (IDOR save-answer)"
OTHER=$(sql "SELECT id FROM exam_attempts WHERE user_id <> (SELECT id FROM users WHERE username='smoke_admin_$STAMP') LIMIT 1")
if [ -n "$OTHER" ]; then
  curl -s -b "$S" -H "Origin: $BASE" --data "attempt_id=$OTHER&question_id=1&answer_text=pirate&user_id=5" "$BASE/ajax/save-answer.php" > "$TMP/idor.json"
  grep -q '"success":false' "$TMP/idor.json" && ok "écriture refusée dans la tentative d'un autre" || ko "IDOR save-answer: $(cat "$TMP/idor.json")"
  check "signalement sur la tentative d'un autre refusé" \
    "$(code -b "$S" -H "Origin: $BASE" -H 'Content-Type: application/json' -d "{\"attempt_id\":$OTHER,\"incident_type\":\"tab_change\",\"description\":\"x\"}" "$BASE/ajax/report-incident.php")" 403
else
  echo "  (aucune tentative existante : test ignoré)"
fi
check "statistiques admin refusées sans session" "$(code "$BASE/ajax/daily-registrations.php")" 403

echo "7. Mot de passe oublié"
curl -s -X DELETE "$MAILPIT/api/v1/messages" >/dev/null
post "$J" /forgot-password.php --data-urlencode "email=smoke_admin_$STAMP@example.com" >/dev/null
grep -q "Si un compte actif" "$TMP/body" && ok "réponse neutre" || ko "réponse neutre"
post "$J" /forgot-password.php --data-urlencode "email=inconnu_$STAMP@example.com" >/dev/null
grep -q "Si un compte actif" "$TMP/body" && ok "même réponse pour un compte inconnu" || ko "même réponse pour un compte inconnu"
sleep 1
MSG=$(curl -s "$MAILPIT/api/v1/search?query=to:smoke_admin_$STAMP@example.com" | python -c "import sys,json; m=json.load(sys.stdin)['messages']; print(m[0]['ID'] if m else '')")
if [ -n "$MSG" ]; then
  ok "e-mail de réinitialisation reçu"
  LINK=$(curl -s "$MAILPIT/api/v1/message/$MSG" | python -c "import sys,json,re; t=json.load(sys.stdin)['Text']; print(re.search(r'reset-password\.php\?token=\S+', t).group(0))")
  NEW="Nouveau-Secret-2026!"
  R="$TMP/reset"
  post "$R" "/$LINK" --data-urlencode "password=$NEW" --data-urlencode "confirm_password=$NEW" >/dev/null
  st=$(post "$TMP/s2" /login.php --data-urlencode "username=smoke_admin_$STAMP" --data-urlencode "password=$NEW")
  check "connexion avec le nouveau mot de passe" "$st" 302
  check "lien à usage unique" "$(code "$BASE/$LINK")" 302
else
  ko "e-mail de réinitialisation reçu"
fi

echo "8. Limitation des tentatives de connexion"
for i in $(seq 1 8); do post "$TMP/bf" /login.php --data-urlencode "username=smoke_teacher_$STAMP" --data-urlencode "password=mauvais$i" >/dev/null; done
post "$TMP/bf" /login.php --data-urlencode "username=smoke_teacher_$STAMP" --data-urlencode "password=mauvais" >/dev/null
grep -q "Trop de tentatives" "$TMP/body" && ok "compte bloqué après 8 échecs" || ko "compte bloqué après 8 échecs"

echo "9. Examen complet : passage, remise, correction manuelle, retour"
sql "DELETE FROM login_attempts;"
HT=$($DC exec -T legacy-web php -r "echo password_hash('$PW', PASSWORD_DEFAULT);")
sql "INSERT INTO users (username, email, password, full_name, role, status) VALUES
     ('smoke_prof_$STAMP', 'smoke_prof_$STAMP@example.com', '$HT', 'Smoke Prof', 'teacher', 'active'),
     ('smoke_eleve_$STAMP', 'smoke_eleve_$STAMP@example.com', '$HT', 'Smoke Eleve', 'student', 'active');"
PROF=$(sql "SELECT id FROM users WHERE username='smoke_prof_$STAMP'")
ELEVE=$(sql "SELECT id FROM users WHERE username='smoke_eleve_$STAMP'")
SUBJECT=$(sql "SELECT id FROM subjects ORDER BY id LIMIT 1")
sql "INSERT INTO exams (title, description, subject, duration, passing_score, start_date, end_date, status, teacher_id, created_by,
                        show_results, allow_retake, max_retakes, is_proctored, created_at)
     VALUES ('Smoke $STAMP', 'test', $SUBJECT, 30, 50, NOW() - INTERVAL 1 HOUR, NOW() + INTERVAL 1 DAY, 'published', $PROF, $PROF, 1, 0, 1, 0, NOW());"
EXAM=$(sql "SELECT id FROM exams WHERE title='Smoke $STAMP'")
sql "INSERT INTO questions (exam_id, question_text, question_type, points, difficulty) VALUES
     ($EXAM, 'Capitale de la France ?', 'single_choice', 2, 'easy'),
     ($EXAM, 'Expliquez la photosynthese.', 'essay', 3, 'medium');"
Q1=$(sql "SELECT id FROM questions WHERE exam_id=$EXAM AND question_type='single_choice'")
Q2=$(sql "SELECT id FROM questions WHERE exam_id=$EXAM AND question_type='essay'")
sql "INSERT INTO question_options (question_id, option_text, is_correct) VALUES ($Q1, 'Paris', 1), ($Q1, 'Lyon', 0);"
GOOD=$(sql "SELECT id FROM question_options WHERE question_id=$Q1 AND is_correct=1")

E="$TMP/eleve"
post "$E" /login.php --data-urlencode "username=smoke_eleve_$STAMP" --data-urlencode "password=$PW" >/dev/null
curl -s -b "$E" -c "$E" "$BASE/student/take-exam.php?id=$EXAM" -o "$TMP/take.html"
ATT=$(sql "SELECT id FROM exam_attempts WHERE exam_id=$EXAM AND user_id=$ELEVE AND status='in_progress'")
[ -n "$ATT" ] && ok "tentative ouverte" || ko "tentative ouverte"
grep -q "Fatal error" "$TMP/take.html" && ko "page d'examen sans erreur PHP" || ok "page d'examen sans erreur PHP"
r1=$(curl -s -b "$E" -H "Origin: $BASE" --data "attempt_id=$ATT&question_id=$Q1&selected_options=$GOOD" "$BASE/ajax/save-answer.php")
r2=$(curl -s -b "$E" -H "Origin: $BASE" --data-urlencode "attempt_id=$ATT" --data-urlencode "question_id=$Q2" --data-urlencode "answer_text=La plante transforme la lumiere en energie." "$BASE/ajax/save-answer.php")
if echo "$r1" | grep -q '"success":true' && echo "$r2" | grep -q '"success":true'; then ok "réponses enregistrées"; else ko "réponses enregistrées ($r1 $r2)"; fi
echo "$r1" | grep -q "is_correct" && ko "la correction n'est pas révélée pendant l'épreuve" || ok "la correction n'est pas révélée pendant l'épreuve"
r3=$(curl -s -b "$E" -H "Origin: $BASE" --data "attempt_id=$ATT&question_id=$Q2&answer_text=La%20plante%20produit%20de%20l%27%E9nergie" "$BASE/ajax/save-answer.php")
echo "$r3" | grep -q '"success":true' && ok "texte mal encodé accepté sans perte" || ko "texte mal encodé ($r3)"
fin=$(curl -s -b "$E" -H "Origin: $BASE" --data "attempt_id=$ATT&time_expired=0" "$BASE/ajax/finish-exam.php")
echo "$fin" | grep -q '"pending_review":true' && ok "copie remise, en attente de correction" || ko "copie remise ($fin)"
curl -s -b "$E" -H "Origin: $BASE" --data "attempt_id=$ATT" "$BASE/ajax/finish-exam.php" >/dev/null
check "double remise sans doublon" "$(sql "SELECT COUNT(*) FROM exam_results WHERE attempt_id=$ATT")" 1
RES=$(sql "SELECT id FROM exam_results WHERE attempt_id=$ATT")
check "note provisoire (QCM seul) = 40 %" "$(sql "SELECT ROUND(score) FROM exam_results WHERE id=$RES")" 40
curl -s -b "$E" "$BASE/student/exam-result.php?attempt_id=$ATT" -o "$TMP/res.html"
grep -q "En attente de correction" "$TMP/res.html" && ok "l'étudiant voit « en attente de correction »" || ko "l'étudiant voit « en attente de correction »"
grep -q "Paris" "$TMP/res.html" && ko "détail masqué avant correction" || ok "détail masqué avant correction"

P="$TMP/prof"
post "$P" /login.php --data-urlencode "username=smoke_prof_$STAMP" --data-urlencode "password=$PW" >/dev/null
curl -s -b "$P" -c "$P" "$BASE/teacher/view-submission.php?result_id=$RES" -o "$TMP/sub.html"
grep -q "grade-question.php" "$TMP/sub.html" && ok "formulaire de correction affiché" || ko "formulaire de correction affiché"
st=$(post "$P" /teacher/grade-submission.php --data "result_id=$RES")
check "finalisation refusée tant que la rédaction n'est pas notée" "$(sql "SELECT is_graded FROM exam_results WHERE id=$RES")" 0
st=$(post "$P" /teacher/grade-question.php --data "result_id=$RES&question_id=$Q2&points_awarded=9&feedback=x")
check "note hors barème refusée" "$(sql "SELECT COALESCE(points_awarded,'NULL') FROM user_answers WHERE attempt_id=$ATT AND question_id=$Q2")" NULL
st=$(post "$P" /teacher/grade-question.php --data-urlencode "result_id=$RES" --data-urlencode "question_id=$Q2" --data-urlencode "points_awarded=2,5" --data-urlencode "feedback=Bonne idee, a approfondir.")
check "rédaction notée 2,5/3" "$(sql "SELECT points_awarded FROM user_answers WHERE attempt_id=$ATT AND question_id=$Q2")" 2.50
check "note recalculée = 90 %" "$(sql "SELECT ROUND(score) FROM exam_results WHERE id=$RES")" 90
post "$P" /teacher/save-teacher-notes.php --data-urlencode "result_id=$RES" --data-urlencode "teacher_notes=Travail serieux." >/dev/null
post "$P" /teacher/grade-submission.php --data "result_id=$RES" >/dev/null
check "copie finalisée" "$(sql "SELECT is_graded FROM exam_results WHERE id=$RES")" 1
check "tentative passée à graded" "$(sql "SELECT status FROM exam_attempts WHERE id=$ATT")" graded
check "étudiant notifié" "$(sql "SELECT COUNT(*) FROM notifications WHERE user_id=$ELEVE AND title LIKE 'Copie corrig%'")" 1
O="$TMP/autre_prof"
post "$O" /login.php --data-urlencode "username=crawl_teacher" --data-urlencode "password=$PW" >/dev/null
curl -s -b "$O" "$BASE/teacher/view-submission.php?result_id=$RES" -o "$TMP/other.html"
grep -q "Expliquez la photosynth" "$TMP/other.html" && ko "un autre enseignant ne voit pas la copie" || ok "un autre enseignant ne voit pas la copie"
curl -s -X DELETE "$MAILPIT/api/v1/messages" >/dev/null
TOKEN=$(grep -o 'csrf=[0-9a-f]*' "$TMP/sub.html" | head -1)
curl -s -o /dev/null -b "$P" "$BASE/teacher/send-feedback.php?result_id=$RES&$TOKEN"
sleep 1
n=$(curl -s "$MAILPIT/api/v1/search?query=to:smoke_eleve_$STAMP@example.com" | python -c "import sys,json; print(len(json.load(sys.stdin)['messages']))")
check "retour envoyé par e-mail à l'étudiant" "$n" 1
curl -s -b "$E" "$BASE/student/exam-result.php?attempt_id=$ATT" -o "$TMP/res2.html"
grep -q "Bonne idee" "$TMP/res2.html" && ok "l'étudiant voit le commentaire après correction" || ko "l'étudiant voit le commentaire après correction"

echo
echo "Résultat : $PASS réussis, $FAIL échoués"
[ "$FAIL" -eq 0 ]
