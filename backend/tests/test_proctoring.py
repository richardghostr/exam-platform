"""Surveillance : consentement, collecte des signaux, regroupement en incidents, revue humaine, conservation."""

import uuid
from datetime import timedelta

from sqlalchemy import func, select, update

from app.core.db import SessionLocal, utcnow
from app.modules.attempts.models import Attempt
from app.modules.exams.models import Exam
from app.modules.proctoring.models import Incident, ProctoringEvent
from app.modules.proctoring.service import allowed, purge, severity
from tests.conftest import login
from tests.test_exam_flow import _setup

API = "/api/v1"
SETTINGS_KEYS = (
    "title", "description", "instructions", "subject_id", "opens_at", "closes_at", "duration_minutes",
    "max_attempts", "passing_score_pct", "shuffle_questions", "shuffle_options", "results_policy",
)


def test_severity_is_graduated_and_bounded():
    assert severity("tab_hidden", 3, 1) == "low"
    assert severity("tab_hidden", 40, 1) == "medium"
    assert severity("tab_hidden", 200, 1) == "high"
    assert severity("copy", 0, 1) == "low"
    assert severity("copy", 0, 6) == "medium"
    # Un regard détourné est un indice faible : il ne monte pas tant qu'il reste bref.
    assert severity("looking_away", 30, 4) == "info"
    assert severity("connection_lost", 600, 1) == "info"


def test_policy_decides_which_signals_are_kept():
    assert not allowed({}, "copy")
    assert not allowed({"enabled": False, "browser": True}, "copy")
    assert allowed({"enabled": True, "browser": True}, "copy")
    assert not allowed({"enabled": True, "browser": True}, "face_absent")
    assert allowed({"enabled": True, "camera": True}, "face_absent")
    assert allowed({"enabled": True, "fullscreen_required": True}, "fullscreen_exit")
    assert not allowed({"enabled": True}, "fullscreen_exit")
    # Appareil demandé mais refusé, coupure réseau : toujours retenus quand l'examen est surveillé.
    assert allowed({"enabled": True}, "sensor_unavailable")
    assert allowed({"enabled": True}, "connection_lost")


async def _supervise(prof, exam_id, **policy):
    exam = (await prof.get(f"{API}/exams/{exam_id}")).json()
    body = {k: exam[k] for k in SETTINGS_KEYS}
    body["proctoring_policy"] = {"enabled": True, "browser": True, **policy}
    r = await prof.put(f"{API}/exams/{exam_id}", json=body)
    assert r.status_code == 200, r.text
    return body


def _event(type_, at, seconds=0, confidence=1.0):
    return {"client_id": str(uuid.uuid4()), "type": type_, "started_at": at.isoformat(),
            "ended_at": (at + timedelta(seconds=seconds)).isoformat(), "confidence": confidence}


async def test_consent_events_incidents_and_review(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    settings = await _supervise(prof, exam_id)

    e1 = make_client()
    await login(e1, "e1@a.fr")
    listing = (await e1.get(f"{API}/student/exams")).json()
    assert listing[0]["proctoring"] == {"enabled": True, "camera": False, "microphone": False,
                                        "browser": True, "fullscreen_required": False,
                                        "block_context_menu": False, "block_clipboard": False,
                                        "exit_code_required": False, "max_exits": None, "exits_action": "warn"}
    # Pas de surveillance sans accord explicite.
    r = await e1.post(f"{API}/student/exams/{exam_id}/attempts")
    assert r.status_code == 409 and r.json()["title"] == "consent_required"
    r = await e1.post(f"{API}/student/exams/{exam_id}/attempts", json={"proctoring_consent": True})
    assert r.status_code == 201, r.text
    view = r.json()
    attempt_id = view["id"]
    assert view["proctoring"]["enabled"] and view["proctoring_consent_at"]

    # Une fois la composition commencée, la surveillance annoncée ne change plus.
    changed = {**settings, "proctoring_policy": {"enabled": True, "browser": True, "camera": True}}
    assert (await prof.put(f"{API}/exams/{exam_id}", json=changed)).status_code == 409

    # La tentative a commencé il y a deux minutes (les signaux antérieurs au début sont ramenés au début).
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Attempt).where(Attempt.id == uuid.UUID(attempt_id))
                         .values(started_at=utcnow() - timedelta(minutes=2)))
    now = utcnow()
    url = f"{API}/student/attempts/{attempt_id}/events"
    first = _event("tab_hidden", now - timedelta(seconds=40), 5)
    r = await e1.post(url, json={"events": [
        first,
        _event("tab_hidden", now - timedelta(seconds=20), 4),   # < 30 s du précédent : même incident
        _event("copy", now - timedelta(seconds=10)),
        _event("face_absent", now - timedelta(seconds=5), 10),  # caméra non activée par l'examen : ignoré
    ]})
    assert r.status_code == 200, r.text
    assert r.json() == {"accepted": 3, "duplicates": 0, "ignored": 1, "exits": None, "max_exits": None, "attempt_closed": False}
    # Renvoi après coupure réseau : idempotent.
    r = await e1.post(url, json={"events": [first]})
    assert r.json() == {"accepted": 0, "duplicates": 1, "ignored": 0, "exits": None, "max_exits": None, "attempt_closed": False}

    # Un autre étudiant ne peut pas écrire dans cette copie.
    e2 = make_client()
    await login(e2, "e2@a.fr")
    assert (await e2.post(url, json={"events": [_event("copy", now)]})).status_code == 404
    # L'étudiant n'a pas accès aux incidents.
    assert (await e1.get(f"{API}/exams/{exam_id}/incidents")).status_code == 403

    incidents = (await prof.get(f"{API}/exams/{exam_id}/incidents")).json()
    assert sorted((i["type"], i["event_count"]) for i in incidents) == [("copy", 1), ("tab_hidden", 2)]
    tab = next(i for i in incidents if i["type"] == "tab_hidden")
    assert tab["status"] == "open" and tab["total_seconds"] == 9 and tab["student_name"]
    rows = (await prof.get(f"{API}/exams/{exam_id}/attempts")).json()
    assert next(a for a in rows if a["id"] == attempt_id)["open_incidents"] == 2
    summary = next(x for x in (await prof.get(f"{API}/exams")).json() if x["id"] == exam_id)
    assert summary["open_incidents"] == 2
    stats = (await prof.get(f"{API}/org/stats")).json()
    assert stats["open_incidents"] == 2 and stats["activity"][-1]["started"] == 1

    detail = (await prof.get(f"{API}/incidents/{tab['id']}")).json()
    assert len(detail["events"]) == 2

    # Confirmer exige une motivation ; écarter non.
    dec = f"{API}/incidents/{tab['id']}/decisions"
    r = await prof.post(dec, json={"decision": "confirmed_minor"})
    assert r.status_code == 422 and r.json()["title"] == "comment_required"
    r = await prof.post(dec, json={"decision": "dismissed"})
    assert r.status_code == 200 and r.json()["status"] == "dismissed"
    r = await prof.post(dec, json={"decision": "confirmed_minor", "comment": "Onglet ouvert deux fois, vérifié."})
    assert r.status_code == 200
    assert [d["decision"] for d in r.json()["decisions"]] == ["dismissed", "confirmed_minor"]
    assert len((await prof.get(f"{API}/exams/{exam_id}/incidents?status=open")).json()) == 1

    # Un enseignant qui n'est pas responsable de l'examen n'y a pas accès.
    prof2 = make_client()
    await login(prof2, "prof2@a.fr")
    assert (await prof2.get(f"{API}/incidents/{tab['id']}")).status_code in (403, 404)
    assert (await prof2.post(dec, json={"decision": "dismissed"})).status_code in (403, 404)

    # Après la remise (et le délai de rattrapage), plus aucun signal n'est accepté.
    assert (await e1.post(f"{API}/student/attempts/{attempt_id}/submit")).status_code == 200
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Attempt).where(Attempt.id == uuid.UUID(attempt_id))
                         .values(submitted_at=utcnow() - timedelta(minutes=5)))
    r = await e1.post(url, json={"events": [_event("copy", utcnow())]})
    assert r.status_code == 409


async def test_unsupervised_exam_ignores_events(make_client):
    ctx = await _setup(make_client)
    e1 = make_client()
    await login(e1, "e1@a.fr")
    r = await e1.post(f"{API}/student/exams/{ctx['exam_id']}/attempts")
    assert r.status_code == 201 and not r.json()["proctoring"]["enabled"]
    r = await e1.post(f"{API}/student/attempts/{r.json()['id']}/events",
                      json={"events": [_event("copy", utcnow())]})
    assert r.json() == {"accepted": 0, "duplicates": 0, "ignored": 1, "exits": None, "max_exits": None, "attempt_closed": False}


async def test_purge_keeps_confirmed_incidents(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    await _supervise(prof, exam_id)
    e1 = make_client()
    await login(e1, "e1@a.fr")
    attempt_id = (await e1.post(f"{API}/student/exams/{exam_id}/attempts",
                                json={"proctoring_consent": True})).json()["id"]
    now = utcnow()
    await e1.post(f"{API}/student/attempts/{attempt_id}/events", json={"events": [
        _event("copy", now - timedelta(seconds=5)), _event("tab_hidden", now - timedelta(seconds=3), 2)]})
    incidents = (await prof.get(f"{API}/exams/{exam_id}/incidents")).json()
    keep = next(i for i in incidents if i["type"] == "copy")
    await prof.post(f"{API}/incidents/{keep['id']}/decisions",
                    json={"decision": "confirmed_major", "comment": "Copie d'un texte externe."})

    async with SessionLocal() as db, db.begin():
        assert await purge(db) == 0  # résultats non publiés : rien n'est effacé
        await db.execute(update(Exam).where(Exam.id == uuid.UUID(exam_id))
                         .values(results_published_at=utcnow() - timedelta(days=31)))
    async with SessionLocal() as db, db.begin():
        assert await purge(db) == 2  # l'incident écarté et son signal
    async with SessionLocal() as db:
        left = (await db.scalars(select(Incident))).all()
        assert [i.id for i in left] == [uuid.UUID(keep["id"])]
        assert await db.scalar(select(func.count()).select_from(ProctoringEvent)) == 1
