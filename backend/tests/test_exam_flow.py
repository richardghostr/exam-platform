"""Parcours métier complet, de bout en bout par l'API : administrateur → enseignant → étudiant → enseignant → étudiant."""

from datetime import timedelta

from sqlalchemy import update

from app.core.db import SessionLocal, utcnow
from app.modules.attempts.models import Attempt
from tests.conftest import create_org, create_user, login

API = "/api/v1"


async def _setup(make_client):
    """Établissement, classe (2 élèves), un élève hors classe, un enseignant, six questions, un examen publié."""
    org = await create_org()
    await create_user("admin@a.fr", org=org, role="org_admin")
    prof_user = await create_user("prof@a.fr", org=org, role="teacher")
    await create_user("prof2@a.fr", org=org, role="teacher")
    e1 = await create_user("e1@a.fr", org=org, role="student")
    e2 = await create_user("e2@a.fr", org=org, role="student")
    await create_user("e3@a.fr", org=org, role="student")

    admin = make_client()
    await login(admin, "admin@a.fr")
    r = await admin.post(f"{API}/classes", json={"name": "Terminale B", "academic_year": "2026-2027"})
    assert r.status_code == 201, r.text
    class_id = r.json()["id"]
    for ids, role in (([str(e1.id), str(e2.id)], "student"), ([str(prof_user.id)], "teacher")):
        r = await admin.post(f"{API}/classes/{class_id}/members", json={"user_ids": ids, "role": role})
        assert r.status_code == 200, r.text

    prof = make_client()
    await login(prof, "prof@a.fr")
    specs = [
        {"type": "single_choice", "stem": "Capitale du Cameroun ?", "default_points": 2,
         "options": [{"text": "Yaoundé", "is_correct": True}, {"text": "Douala"}]},
        {"type": "multiple_choice", "stem": "Nombres premiers ?", "default_points": 3,
         "options": [{"text": "2", "is_correct": True}, {"text": "3", "is_correct": True}, {"text": "4"}]},
        {"type": "numeric", "stem": "Valeur de pi à 0,01 près ?", "default_points": 2,
         "settings": {"value": 3.14, "tolerance": 0.01}},
        {"type": "short_answer", "stem": "Capitale de la France ?", "default_points": 1,
         "settings": {"accepted_answers": ["Paris"]}},
        {"type": "true_false", "stem": "L'eau bout à 100 °C au niveau de la mer.", "default_points": 1,
         "settings": {"correct": True}},
        {"type": "essay", "stem": "Expliquez la photosynthèse.", "default_points": 4},
    ]
    qs = []
    for spec in specs:
        r = await prof.post(f"{API}/questions", json=spec)
        assert r.status_code == 201, r.text
        qs.append(r.json())

    now = utcnow()
    r = await prof.post(f"{API}/exams", json={
        "title": "Contrôle de culture générale", "opens_at": (now - timedelta(minutes=1)).isoformat(),
        "closes_at": (now + timedelta(hours=2)).isoformat(), "duration_minutes": 30,
        "shuffle_questions": True, "shuffle_options": True})
    assert r.status_code == 201, r.text
    exam = r.json()
    assert exam["problems"]  # vide et non attribué : pas encore publiable
    assert (await prof.post(f"{API}/exams/{exam['id']}/publish")).status_code == 409

    items = [{"question_id": q["id"], "mcq_mode": "partial" if q["type"] == "multiple_choice" else "all_or_nothing"}
             for q in qs]
    r = await prof.put(f"{API}/exams/{exam['id']}/content",
                       json={"sections": [{"title": "Partie A", "items": items[:5]},
                                          {"title": "Partie B", "items": items[5:]}]})
    assert r.status_code == 200, r.text
    assert r.json()["max_points"] == 13
    r = await prof.put(f"{API}/exams/{exam['id']}/assignments", json={"class_ids": [class_id]})
    assert r.status_code == 200 and r.json()["assigned_students"] == 2, r.text
    r = await prof.post(f"{API}/exams/{exam['id']}/publish")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "published" and r.json()["phase"] == "open"
    # Une fois publié, le contenu est figé.
    assert (await prof.put(f"{API}/exams/{exam['id']}/content", json={"sections": [{"items": items[:1]}]})
            ).status_code == 409
    return {"org": org, "admin": admin, "prof": prof, "exam_id": exam["id"], "qs": {q["type"]: q for q in qs}}


def _opt(q, text):
    return next(o["id"] for o in q["options"] if o["text"] == text)


async def test_full_exam_lifecycle(make_client):
    ctx = await _setup(make_client)
    prof, exam_id, qs = ctx["prof"], ctx["exam_id"], ctx["qs"]

    # Un élève hors classe ne voit pas l'examen et ne peut pas le commencer.
    e3 = make_client()
    await login(e3, "e3@a.fr")
    assert (await e3.get(f"{API}/student/exams")).json() == []
    assert (await e3.post(f"{API}/student/exams/{exam_id}/attempts")).status_code == 404

    # L'élève 1 commence ; la reprise renvoie la même tentative.
    e1 = make_client()
    await login(e1, "e1@a.fr")
    listing = (await e1.get(f"{API}/student/exams")).json()
    assert len(listing) == 1 and listing[0]["can_start"] and listing[0]["question_count"] == 6
    assert listing[0]["teacher_name"]  # l'étudiant sait qui a donné l'examen
    r = await e1.post(f"{API}/student/exams/{exam_id}/attempts")
    assert r.status_code == 201, r.text
    view = r.json()
    attempt_id = view["id"]
    assert (await e1.post(f"{API}/student/exams/{exam_id}/attempts")).json()["id"] == attempt_id
    assert 0 < view["remaining_seconds"] <= 30 * 60
    # Aucune solution n'est envoyée à l'étudiant.
    assert "is_correct" not in r.text and "accepted_answers" not in r.text and "Paris" not in r.text
    assert [len(s["items"]) for s in view["sections"]] == [5, 1]

    # Les élèves ne passent pas par les routes enseignant, et inversement.
    assert (await e1.get(f"{API}/exams/{exam_id}/attempts")).status_code == 403
    assert (await prof.get(f"{API}/student/exams")).status_code == 403

    base = f"{API}/student/attempts/{attempt_id}/answers"
    answers = {
        "single_choice": {"option_ids": [_opt(qs["single_choice"], "Yaoundé")]},
        "multiple_choice": {"option_ids": [_opt(qs["multiple_choice"], "2")]},       # partiel : 1,5 / 3
        "numeric": {"value": "3,14"},
        "short_answer": {"text": "paris"},
        "true_false": {"option_ids": [_opt(qs["true_false"], "Vrai")]},
        "essay": {"text": "La plante transforme la lumière en énergie chimique."},
    }
    for t, resp in answers.items():
        r = await e1.put(f"{base}/{qs[t]['id']}", json={"response": resp, "client_revision": 2})
        assert r.status_code == 200 and not r.json()["stale"], r.text
    # Une sauvegarde en retard (révision plus ancienne) n'écrase pas la plus récente.
    r = await e1.put(f"{base}/{qs['single_choice']['id']}",
                     json={"response": {"option_ids": [_opt(qs["single_choice"], "Douala")]}, "client_revision": 1})
    assert r.json()["stale"] is True
    # Une proposition d'une autre question est refusée.
    r = await e1.put(f"{base}/{qs['single_choice']['id']}",
                     json={"response": {"option_ids": [_opt(qs["true_false"], "Faux")]}, "client_revision": 3})
    assert r.status_code == 422 and r.json()["title"] == "invalid_response"

    # Un autre élève ne peut ni lire ni écrire dans cette copie.
    e2 = make_client()
    await login(e2, "e2@a.fr")
    assert (await e2.get(f"{API}/student/attempts/{attempt_id}")).status_code == 404
    assert (await e2.put(f"{base}/{qs['essay']['id']}",
                         json={"response": {"text": "x"}, "client_revision": 9})).status_code == 404

    # La copie n'est pas corrigeable avant la remise.
    assert (await prof.get(f"{API}/attempts/{attempt_id}/review")).status_code == 409

    r = await e1.post(f"{API}/student/attempts/{attempt_id}/submit")
    assert r.status_code == 200 and r.json()["status"] == "submitted" and r.json()["submit_reason"] == "user"
    # Remise idempotente ; plus aucune modification possible.
    assert (await e1.post(f"{API}/student/attempts/{attempt_id}/submit")).json()["status"] == "submitted"
    r = await e1.put(f"{base}/{qs['essay']['id']}", json={"response": {"text": "ajout"}, "client_revision": 10})
    assert r.status_code == 409
    # Pas de résultat avant publication.
    assert (await e1.get(f"{API}/student/attempts/{attempt_id}/result")).status_code == 403

    # Correction : note automatique provisoire, rédaction en attente.
    rows = (await prof.get(f"{API}/exams/{exam_id}/attempts")).json()
    assert len(rows) == 1 and rows[0]["score_points"] == 7.5 and rows[0]["pending_reviews"] == 1
    review = (await prof.get(f"{API}/attempts/{attempt_id}/review")).json()
    essay = next(i for s in review["sections"] for i in s["items"] if i["type"] == "essay")
    assert essay["needs_review"] and essay["awarded"] is None

    # Un autre enseignant n'a pas accès à cet examen.
    prof2 = make_client()
    await login(prof2, "prof2@a.fr")
    assert (await prof2.get(f"{API}/attempts/{attempt_id}/review")).status_code == 404
    assert (await prof2.get(f"{API}/exams/{exam_id}")).status_code == 404

    # Les résultats ne se publient pas tant que l'examen est ouvert.
    assert (await prof.post(f"{API}/exams/{exam_id}/publish-results")).status_code == 409
    # L'élève 2 commence puis l'enseignant ferme : sa copie est remise d'office.
    r = await e2.post(f"{API}/student/exams/{exam_id}/attempts")
    assert r.status_code == 201
    e2_attempt = r.json()["id"]
    assert (await prof.post(f"{API}/exams/{exam_id}/close")).json()["status"] == "closed"
    r = await e2.get(f"{API}/student/attempts/{e2_attempt}")
    assert r.json()["status"] == "graded" and r.json()["remaining_seconds"] == 0

    # Rédaction non notée : publication refusée.
    r = await prof.post(f"{API}/exams/{exam_id}/publish-results")
    assert r.status_code == 409 and r.json()["title"] == "grading_incomplete" and r.json()["pending"] == 1

    url = f"{API}/attempts/{attempt_id}/grades/{qs['essay']['id']}"
    r = await prof.put(url, json={"points": 5})
    assert r.status_code == 422 and r.json()["title"] == "points_out_of_range"
    r = await prof.put(url, json={"points": 3, "feedback": "Bien, mais citez la chlorophylle."})
    assert r.status_code == 200, r.text
    assert r.json()["attempt"]["status"] == "graded" and r.json()["attempt"]["score_points"] == 10.5
    # Une note automatique peut être corrigée par l'enseignant, et l'historique garde les deux.
    r = await prof.put(f"{API}/attempts/{attempt_id}/grades/{qs['multiple_choice']['id']}", json={"points": 2})
    mc = next(i for s in r.json()["sections"] for i in s["items"] if i["type"] == "multiple_choice")
    assert [h["source"] for h in mc["history"]] == ["auto", "manual"] and mc["awarded"] == 2
    assert r.json()["attempt"]["score_points"] == 11
    r = await prof.put(f"{API}/attempts/{attempt_id}/comment", json={"comment": "Bon travail."})
    assert r.json()["teacher_comment"] == "Bon travail."

    r = await prof.post(f"{API}/exams/{exam_id}/publish-results")
    assert r.status_code == 200 and r.json()["published"] == 2, r.text

    # L'élève voit sa note, le corrigé et le commentaire, et en a été notifié.
    res = (await e1.get(f"{API}/student/attempts/{attempt_id}/result")).json()
    assert res["score_points"] == 11 and res["max_points"] == 13 and res["passed"] is True
    assert res["teacher_comment"] == "Bon travail."
    items = {i["type"]: i for s in res["sections"] for i in s["items"]}
    assert items["essay"]["feedback"] == "Bien, mais citez la chlorophylle."
    assert items["short_answer"]["accepted_answers"] == ["Paris"]
    notes = (await e1.get(f"{API}/notifications")).json()
    assert {n["kind"] for n in notes} == {"exam.assigned", "exam.results"}
    assert (await e1.post(f"{API}/notifications/read")).status_code == 204
    assert (await e1.get(f"{API}/notifications", params={"unread": True})).json() == []
    # La copie blanche de l'élève 2 vaut 0 et il échoue.
    res2 = (await e2.get(f"{API}/student/attempts/{e2_attempt}/result")).json()
    assert res2["score_points"] == 0 and res2["passed"] is False and res2["sections"][0]["items"][0]["response"] == {}


async def test_results_policy_hides_what_teacher_chose_to_hide(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    e1 = make_client()
    await login(e1, "e1@a.fr")
    attempt_id = (await e1.post(f"{API}/student/exams/{exam_id}/attempts")).json()["id"]
    await e1.post(f"{API}/student/attempts/{attempt_id}/submit")
    await prof.post(f"{API}/exams/{exam_id}/close")
    # Rédaction blanche : 0 sans correction humaine nécessaire.
    async with SessionLocal() as db, db.begin():
        from app.modules.exams.models import Exam

        await db.execute(update(Exam).where(Exam.id == exam_id).values(
            results_policy={"show_score": True, "show_answers": False, "show_correct_answers": False,
                            "show_feedback": False}))
    assert (await prof.post(f"{API}/exams/{exam_id}/publish-results")).status_code == 200
    res = (await e1.get(f"{API}/student/attempts/{attempt_id}/result")).json()
    assert res["score_points"] == 0 and res["sections"] == []


async def test_expired_attempt_is_submitted_automatically(make_client):
    ctx = await _setup(make_client)
    exam_id, qs = ctx["exam_id"], ctx["qs"]
    e1 = make_client()
    await login(e1, "e1@a.fr")
    attempt_id = (await e1.post(f"{API}/student/exams/{exam_id}/attempts")).json()["id"]
    r = await e1.put(f"{API}/student/attempts/{attempt_id}/answers/{qs['short_answer']['id']}",
                     json={"response": {"text": "Paris"}, "client_revision": 1})
    assert r.status_code == 200

    # Navigateur fermé : le temps s'écoule sans que l'élève ne revienne.
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Attempt).where(Attempt.id == attempt_id).values(
            deadline_at=utcnow() - timedelta(minutes=5)))
    r = await e1.put(f"{API}/student/attempts/{attempt_id}/answers/{qs['numeric']['id']}",
                     json={"response": {"value": "3.14"}, "client_revision": 2})
    assert r.status_code == 409 and r.json()["title"] == "time_over"
    view = (await e1.get(f"{API}/student/attempts/{attempt_id}")).json()
    assert view["status"] == "graded" and view["answered"] == 1
    rows = (await ctx["prof"].get(f"{API}/exams/{exam_id}/attempts")).json()
    assert rows[0]["submit_reason"] == "timeout" and rows[0]["score_points"] == 1
    # Tentatives épuisées (max_attempts = 1).
    assert (await e1.post(f"{API}/student/exams/{exam_id}/attempts")).status_code == 409


async def test_sweep_submits_abandoned_attempts(make_client):
    from app.modules.attempts.service import sweep_expired

    ctx = await _setup(make_client)
    e1 = make_client()
    await login(e1, "e1@a.fr")
    attempt_id = (await e1.post(f"{API}/student/exams/{ctx['exam_id']}/attempts")).json()["id"]
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Attempt).where(Attempt.id == attempt_id).values(
            deadline_at=utcnow() - timedelta(minutes=1)))
    async with SessionLocal() as db, db.begin():
        assert await sweep_expired(db) == 1
    async with SessionLocal() as db, db.begin():
        assert await sweep_expired(db) == 0


async def test_other_organization_cannot_reach_exam(make_client):
    ctx = await _setup(make_client)
    other = await create_org("Autre lycée")
    await create_user("prof-b@b.fr", org=other, role="teacher")
    await create_user("eleve-b@b.fr", org=other, role="student")
    pb = make_client()
    await login(pb, "prof-b@b.fr")
    assert (await pb.get(f"{API}/exams/{ctx['exam_id']}")).status_code == 404
    assert (await pb.get(f"{API}/exams/{ctx['exam_id']}/attempts")).status_code == 404
    eb = make_client()
    await login(eb, "eleve-b@b.fr")
    assert (await eb.post(f"{API}/student/exams/{ctx['exam_id']}/attempts")).status_code == 404


async def test_question_update_returns_updated_question(make_client):
    """Régression : la modification d'une question renvoyait une erreur 500 (updated_at relu hors contexte)."""
    org = await create_org("Org Q")
    await create_user("prof@q.fr", org=org, role="teacher")
    prof = make_client()
    await login(prof, "prof@q.fr")
    r = await prof.post(f"{API}/questions", json={"type": "essay", "stem": "Sujet ?", "status": "draft"})
    assert r.status_code == 201, r.text
    q = r.json()
    assert q["status"] == "draft"
    r = await prof.put(f"{API}/questions/{q['id']}", json={"type": "essay", "stem": "Sujet relu ?", "status": "ready"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "ready" and r.json()["stem"] == "Sujet relu ?"
    assert r.json()["updated_at"] >= q["updated_at"]
