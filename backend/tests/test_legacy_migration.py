"""Migration v1 → v2 sur un jeu de données qui reproduit les cas réels de la base MySQL de la v1."""

from datetime import datetime, timedelta

import bcrypt
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.modules.attempts.models import Answer, Attempt
from app.modules.exams.models import Exam, ExamAssignment
from app.modules.iam.models import User
from app.modules.legacy.migrate import migrate
from app.modules.organizations.models import Membership
from app.modules.proctoring.models import Incident
from app.modules.questions.models import Question
from tests.conftest import login

OLD_PASSWORD = "Ancien-Mot-2024"
# Empreinte au format PHP (password_hash) : préfixe $2y$.
PHP_HASH = bcrypt.hashpw(OLD_PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode().replace("$2b$", "$2y$", 1)

NOW = datetime.now()  # dates MySQL de la v1 : sans fuseau, en heure de Paris
PAST = NOW - timedelta(days=30)


def legacy_data() -> dict[str, list[dict]]:
    return {
        "users": [
            {
                "id": 2,
                "email": "Admin@Lycee.fr",
                "password": PHP_HASH,
                "role": "admin",
                "status": "active",
                "first_name": "userRR",
                "last_name": "user",
                "full_name": "Jeanne Martin",
            },
            {
                "id": 3,
                "email": "prof@lycee.fr",
                "password": PHP_HASH,
                "role": "teacher",
                "status": "active",
                "first_name": "Paul",
                "last_name": "Durand",
                "full_name": "Paul Durand",
            },
            {
                "id": 4,
                "email": "attente@lycee.fr",
                "password": PHP_HASH,
                "role": "teacher",
                "status": "inactive",
                "first_name": "user_firstname",
                "last_name": "user_lastname",
                "full_name": None,
            },
            {
                "id": 5,
                "email": "eleve@lycee.fr",
                "password": PHP_HASH,
                "role": "student",
                "status": "active",
                "first_name": "Emma",
                "last_name": "Kuete",
                "full_name": "Emma Kuete",
            },
            {"id": 6, "email": "pas-un-email", "password": PHP_HASH, "role": "student", "status": "active"},
        ],
        "subjects": [{"id": 1, "name": "Géographie"}, {"id": 2, "name": "Sciences"}],
        "courses": [{"id": 1, "course_name": "géographie", "course_code": "GEO"}],
        "classes": [],
        "class_enrollments": [],
        "user_classes": [],
        "exam_classes": [],
        "exam_enrollments": [],
        "exams": [
            # Examen corrigé, ouvert à tous (aucune classe), résultats visibles.
            {
                "id": 27,
                "title": "Contrôle de géographie",
                "status": "published",
                "teacher_id": 3,
                "created_by": 3,
                "duration": 30,
                "start_date": PAST,
                "end_date": PAST + timedelta(days=1),
                "subject": 1,
                "show_results": 1,
                "allow_retake": 0,
                "max_retakes": 1,
                "passing_score": 50,
            },
            # Dates inversées (cas réel de la v1) et copie jamais remise.
            {
                "id": 24,
                "title": "Vrai ou faux",
                "status": "published",
                "teacher_id": 3,
                "created_by": 3,
                "duration": 60,
                "start_date": PAST,
                "end_date": PAST - timedelta(days=100),
                "subject": 2,
                "show_results": 0,
                "allow_retake": 1,
                "max_retakes": 4,
                "passing_score": 60,
            },
        ],
        "questions": [
            {
                "id": 18,
                "exam_id": 27,
                "question_text": "Capitale de la France ?",
                "question_type": "single_choice",
                "points": 2,
                "difficulty": "easy",
            },
            {
                "id": 19,
                "exam_id": 27,
                "question_text": "Expliquez la photosynthèse.",
                "question_type": "essay",
                "points": 3,
                "difficulty": "medium",
            },
            {
                "id": 15,
                "exam_id": 24,
                "question_text": "La Terre est ronde.",
                "question_type": "true_false",
                "points": 1,
                "difficulty": "medium",
            },
            {
                "id": 11,
                "exam_id": 24,
                "question_text": "Capitale du Cameroun ?",
                "question_type": "short_answer",
                "points": 1,
                "difficulty": "hard",
            },
            {
                "id": 12,
                "exam_id": 24,
                "question_text": "Rédigez un paragraphe.",
                "question_type": "essay",
                "points": 2,
                "difficulty": "medium",
            },
            {"id": 99, "exam_id": 404, "question_text": "Orpheline", "question_type": "essay", "points": 1},
        ],
        "question_options": [
            {"id": 21, "question_id": 18, "option_text": "Paris", "is_correct": 1},
            {"id": 22, "question_id": 18, "option_text": "Lyon", "is_correct": 0},
            {"id": 15, "question_id": 15, "option_text": "Vrai", "is_correct": 1},
            {"id": 16, "question_id": 15, "option_text": "Faux", "is_correct": 0},
        ],
        "exam_attempts": [
            {
                "id": 33,
                "exam_id": 27,
                "user_id": 5,
                "status": "graded",
                "score": "90.00",
                "start_time": PAST + timedelta(hours=1),
                "end_time": PAST + timedelta(minutes=50),
            },  # fin < début
            {
                "id": 30,
                "exam_id": 24,
                "user_id": 5,
                "status": "in_progress",
                "score": None,
                "start_time": PAST + timedelta(minutes=5),
                "end_time": None,
            },
            {"id": 31, "exam_id": 404, "user_id": 5, "status": "completed", "start_time": PAST},
        ],
        "user_answers": [
            {
                "id": 2,
                "attempt_id": 33,
                "question_id": 18,
                "selected_options": "21",
                "answer_text": None,
                "points_awarded": "2.00",
                "graded_by": None,
                "updated_at": PAST + timedelta(hours=1),
            },
            {
                "id": 3,
                "attempt_id": 33,
                "question_id": 19,
                "selected_options": None,
                "answer_text": "La plante produit de l'énergie",
                "points_awarded": "2.50",
                "graded_by": 3,
                "feedback": "Citez la chlorophylle.",
                "graded_at": PAST + timedelta(days=2),
            },
            {"id": 4, "attempt_id": 30, "question_id": 15, "selected_options": "[15]", "answer_text": None},
            {
                "id": 5,
                "attempt_id": 30,
                "question_id": 11,
                "selected_options": None,
                "answer_text": "Yaoundé",
            },
        ],
        "question_answers": [],
        "exam_results": [
            {
                "id": 1,
                "exam_id": 27,
                "user_id": 5,
                "attempt_id": 33,
                "feedback": None,
                "teacher_notes": "Bon travail.",
            }
        ],
        "notifications": [
            {
                "id": 1,
                "user_id": 5,
                "title": "Examen corrigé",
                "message": "Votre note est disponible.",
                "type": "success",
                "is_read": 1,
                "created_at": PAST,
            }
        ],
        "activity_logs": [
            {
                "id": 1,
                "user_id": 3,
                "action": "grade_submission",
                "entity_type": "exam_attempt",
                "entity_id": 33,
                "ip_address": "127.0.0.1",
                "created_at": PAST,
            }
        ],
        "proctoring_incidents": [
            {
                "id": 1,
                "attempt_id": 30,
                "incident_type": "tab_change",
                "severity": "medium",
                "description": "Changement d'onglet ou de fenêtre",
                "status": "pending",
                "timestamp": PAST + timedelta(minutes=12),
                "image_path": "uploads/proctoring/1.jpg",
            },
            {  # résultats publiés au-delà du délai de conservation : laissé dans la v1
                "id": 2,
                "attempt_id": 33,
                "incident_type": "copy_paste",
                "status": "reviewed",
                "notes": "Vu avec l'élève.",
                "timestamp": PAST + timedelta(hours=1),
            },
            {"id": 3, "attempt_id": 30, "incident_type": "inactivity", "timestamp": PAST},
            {"id": 4, "attempt_id": 404, "incident_type": "tab_change", "timestamp": PAST},
        ],
        "face_descriptors": [{"id": 1}],
    }


async def run():
    async with SessionLocal() as db, db.begin():
        return await migrate(db, legacy_data(), org_name="Lycée v1", org_slug="lycee-v1")


async def count(model) -> int:
    async with SessionLocal() as db:
        return await db.scalar(select(func.count()).select_from(model))


async def test_migration_preserves_accounts_grades_and_reports_anomalies(make_client, monkeypatch):
    # Conservation de 10 jours : la copie corrigée il y a 28 jours est hors délai, l'autre non publiée.
    monkeypatch.setattr("app.modules.proctoring.service.DEFAULT_RETENTION_DAYS", 10)
    report = (await run()).as_dict()
    messages = " | ".join(a["message"] for a in report["anomalies"])

    async with SessionLocal() as db:
        # Comptes : noms par défaut remplacés, e-mail invalide ignoré, enseignant en attente désactivé.
        admin = await db.scalar(select(User).where(User.email == "admin@lycee.fr"))
        assert (admin.first_name, admin.last_name) == ("Jeanne", "Martin") and not admin.is_platform_admin
        assert await db.scalar(select(func.count()).select_from(User)) == 4
        waiting = await db.scalar(select(Membership).join(User).where(User.email == "attente@lycee.fr"))
        assert waiting.status == "disabled" and waiting.role == "teacher"
        assert "Adresse e-mail absente ou invalide" in messages

        # Examens : dates inversées corrigées, ouvert à tous → attribué aux étudiants, politique de résultats reprise.
        vf = await db.scalar(select(Exam).where(Exam.title == "Vrai ou faux"))
        assert vf.closes_at == vf.opens_at + timedelta(minutes=60)
        assert vf.max_attempts == 4 and vf.results_policy["show_answers"] is False
        assert (
            await db.scalar(
                select(func.count()).select_from(ExamAssignment).where(ExamAssignment.exam_id == vf.id)
            )
            == 1
        )
        assert "Question rattachée à un examen inexistant" in messages

        # Questions : vrai/faux converti, réponse courte sans réponse attendue en brouillon.
        tf = await db.scalar(select(Question).where(Question.stem == "La Terre est ronde."))
        assert tf.settings == {"correct": True} and [o.text for o in tf.options] == ["Vrai", "Faux"]
        short = await db.scalar(select(Question).where(Question.stem == "Capitale du Cameroun ?"))
        assert short.status == "draft" and short.origin == "legacy"

        # Copie corrigée en v1 : notes conservées, publiée, commentaire repris, horodatage incohérent signalé.
        geo = await db.scalar(select(Exam).where(Exam.title == "Contrôle de géographie"))
        graded = await db.scalar(select(Attempt).where(Attempt.exam_id == geo.id))
        assert graded.status == "published" and float(graded.score_points) == 4.5
        assert graded.teacher_comment == "Bon travail." and graded.submitted_at == graded.started_at
        assert "Fin enregistrée avant le début" in messages
        assert "Score v1 90.00 % ≠ score recalculé 90.0 %" not in messages  # 4,5 / 5 = 90 % : cohérent

        # Copie jamais remise : remise d'office et corrigée par la v2 ; la réponse courte va à l'enseignant.
        late = await db.scalar(select(Attempt).where(Attempt.exam_id == vf.id))
        assert late.status == "submitted" and late.submit_reason == "timeout" and late.pending_reviews == 1
        assert float(late.score_points) == 1  # vrai/faux juste

    assert report["counts"]["exam_attempts"]["migrées"] == 2
    assert any("biométrique" in n for n in report["notes"])

    # Surveillance : un incident repris (à revoir, avec son contexte d'origine), un hors délai, deux écarts.
    assert report["counts"]["proctoring_incidents"] == {
        "migrés": 1,
        "hors délai de conservation, laissés dans la v1": 1,
    }
    assert "Type « inactivity » sans équivalent v2" in messages and "Copie introuvable : non repris." in messages
    async with SessionLocal() as db:
        incident = await db.scalar(select(Incident))
        assert (incident.type, incident.status, incident.severity) == ("tab_hidden", "open", "medium")
        assert "Changement d'onglet" in incident.summary and "capture existe dans la v1" in incident.summary

    # L'étudiant se connecte avec son ancien mot de passe et lit sa copie corrigée avec le commentaire.
    student = make_client()
    await login(student, "eleve@lycee.fr", OLD_PASSWORD)
    result = (await student.get(f"/api/v1/student/attempts/{graded.id}/result")).json()
    assert result["score_points"] == 4.5 and result["teacher_comment"] == "Bon travail."
    essay = next(i for s in result["sections"] for i in s["items"] if i["type"] == "essay")
    assert essay["awarded"] == 2.5 and essay["feedback"] == "Citez la chlorophylle."
    async with SessionLocal() as db:  # re-haché en Argon2id à la connexion
        assert (await db.scalar(select(User).where(User.email == "eleve@lycee.fr"))).password_hash.startswith(
            "$argon2id$"
        )

    # L'enseignant retrouve la copie à corriger et la corrige dans la v2.
    prof = make_client()
    await login(prof, "prof@lycee.fr", OLD_PASSWORD)
    rows = (await prof.get(f"/api/v1/exams/{vf.id}/attempts")).json()
    assert rows[0]["pending_reviews"] == 1


async def test_migration_is_idempotent():
    await run()
    before = [await count(m) for m in (User, Exam, Question, Attempt, Answer)]
    second = (await run()).as_dict()
    assert [await count(m) for m in (User, Exam, Question, Attempt, Answer)] == before
    assert second["counts"]["users"]["déjà migrés"] == 4
    assert second["counts"]["exam_attempts"]["déjà migrées"] == 2
