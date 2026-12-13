"""Mode examen sécurisé : sortie par code, clôture définitive, sorties tolérées, tentatives accordées."""

import asyncio
import uuid
from datetime import timedelta

from sqlalchemy import select, update

from app.core.db import SessionLocal, utcnow
from app.modules.attempts.models import Answer, Attempt
from app.modules.audit.models import AuditLog
from app.modules.exams.models import Exam
from app.modules.lockdown.models import ExitCode
from tests.conftest import create_org, create_user, login
from tests.test_exam_flow import API, _setup

SECURE = {"enabled": False, "camera": False, "microphone": False, "browser": True, "fullscreen_required": True,
          "block_context_menu": True, "block_clipboard": True, "exit_code_required": True,
          "max_exits": None, "exits_action": "warn"}


async def _policy(exam_id, **policy):
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Exam).where(Exam.id == exam_id).values(proctoring_policy={**SECURE, **policy}))


async def _student(make_client, exam_id, email="e1@a.fr", consent=False):
    client = make_client()
    await login(client, email)
    r = await client.post(f"{API}/student/exams/{exam_id}/attempts", json={"proctoring_consent": consent})
    assert r.status_code == 201, r.text
    return client, r.json()


async def test_policy_rules_are_validated(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    exam = (await prof.get(f"{API}/exams/{exam_id}")).json()
    body = {k: exam[k] for k in ("title", "opens_at", "closes_at", "duration_minutes")}
    # Limiter les sorties sans pouvoir les détecter n'a pas de sens.
    r = await prof.put(f"{API}/exams/{exam_id}", json={**body, "proctoring_policy": {"enabled": False, "max_exits": 2}})
    assert r.status_code == 422
    r = await prof.put(f"{API}/exams/{exam_id}", json={**body, "proctoring_policy": {"exits_action": "submit"}})
    assert r.status_code == 422


async def test_exit_with_code_closes_attempt_for_good(make_client):
    ctx = await _setup(make_client)
    prof, exam_id, qs = ctx["prof"], ctx["exam_id"], ctx["qs"]
    await _policy(exam_id)
    e1, view = await _student(make_client, exam_id)
    attempt_id = view["id"]
    assert view["proctoring"]["exit_code_required"] and view["proctoring"]["block_clipboard"]
    r = await e1.put(f"{API}/student/attempts/{attempt_id}/answers/{qs['essay']['id']}",
                     json={"response": {"text": "Réponse enregistrée avant la sortie."}, "client_revision": 1})
    assert r.status_code == 200

    # Sans code émis, rien ne passe ; l'étudiant ne peut pas émettre de code lui-même.
    r = await e1.post(f"{API}/student/attempts/{attempt_id}/exit", json={"code": "AAAA-AAAA"})
    assert r.status_code == 422 and r.json()["title"] == "invalid_exit_code"
    assert (await e1.post(f"{API}/attempts/{attempt_id}/exit-code")).status_code == 403

    r = await prof.post(f"{API}/attempts/{attempt_id}/exit-code")
    assert r.status_code == 201 and r.headers["cache-control"] == "no-store"
    code = r.json()["code"]
    assert len(code) == 9 and code[4] == "-"
    # Le code n'est conservé qu'en empreinte, et n'apparaît pas dans le journal d'audit.
    async with SessionLocal() as db:
        stored = (await db.scalars(select(ExitCode).where(ExitCode.attempt_id == attempt_id))).all()
        assert len(stored) == 1 and code.replace("-", "") not in stored[0].code_hash
        logs = (await db.scalars(select(AuditLog).where(AuditLog.entity_id == attempt_id))).all()
        assert all(code.replace("-", "") not in str(log.data) for log in logs)

    r = await e1.post(f"{API}/student/attempts/{attempt_id}/exit", json={"code": "BBBB-BBBB"})
    assert r.status_code == 422 and r.json()["remaining_tries"] == 4
    # Saisie souple : minuscules, sans tiret, espaces.
    r = await e1.post(f"{API}/student/attempts/{attempt_id}/exit", json={"code": f" {code.lower().replace('-', ' ')} "})
    assert r.status_code == 200, r.text
    assert r.json()["submit_reason"] == "exit_code"

    # Clôture définitive : plus de reprise, plus d'écriture, plus de nouvelle tentative (1 autorisée).
    view = (await e1.get(f"{API}/student/attempts/{attempt_id}")).json()
    assert view["status"] != "in_progress"
    r = await e1.put(f"{API}/student/attempts/{attempt_id}/answers/{qs['essay']['id']}",
                     json={"response": {"text": "modif"}, "client_revision": 9})
    assert r.status_code == 409
    r = await e1.post(f"{API}/student/exams/{exam_id}/attempts", json={})
    assert r.status_code == 409
    # Le même code ne sert pas deux fois.
    r = await e1.post(f"{API}/student/attempts/{attempt_id}/exit", json={"code": code})
    assert r.status_code == 409 and r.json()["title"] == "attempt_closed"
    async with SessionLocal() as db:
        answer = await db.scalar(select(Answer).where(Answer.attempt_id == attempt_id,
                                                      Answer.question_id == qs["essay"]["id"]))
        assert answer.response["text"] == "Réponse enregistrée avant la sortie."  # réponses conservées
        actions = set((await db.scalars(select(AuditLog.action).where(AuditLog.entity_id == attempt_id))).all())
        assert {"attempt.exit_code_issued", "attempt.exit_code_failed", "attempt.exit_authorized",
                "attempt.submitted"} <= actions

    # L'enseignant voit les saisies erronées ; il peut accorder une nouvelle tentative, motivée.
    rows = (await prof.get(f"{API}/exams/{exam_id}/attempts")).json()
    row = next(x for x in rows if x["id"] == attempt_id)
    assert row["submit_reason"] == "exit_code" and row["exit_code_failures"] == 1
    student_id = row["student_id"]
    r = await prof.post(f"{API}/exams/{exam_id}/students/{student_id}/attempt-grants", json={"reason": "Malaise"})
    assert r.status_code == 201 and r.json()["extra_attempts"] == 1
    assert (await e1.get(f"{API}/student/exams")).json()[0]["can_start"] is True
    r = await e1.post(f"{API}/student/exams/{exam_id}/attempts", json={})
    assert r.status_code == 201 and r.json()["id"] != attempt_id and r.json()["status"] == "in_progress"
    again = await e1.post(f"{API}/student/exams/{exam_id}/attempts", json={})
    assert again.json()["id"] == r.json()["id"]  # reprise de la nouvelle tentative, pas une troisième
    assert (await e1.get(f"{API}/student/exams")).json()[0]["attempts_used"] == 2


async def test_expired_replaced_and_disabled_codes(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    await _policy(exam_id)
    e1, view = await _student(make_client, exam_id)
    attempt_id = view["id"]
    url = f"{API}/student/attempts/{attempt_id}/exit"

    old = (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).json()["code"]
    new = (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).json()["code"]
    r = await e1.post(url, json={"code": old})
    assert r.status_code == 422 and "remplacé" in r.json()["detail"]

    async with SessionLocal() as db, db.begin():
        await db.execute(update(ExitCode).where(ExitCode.attempt_id == attempt_id, ExitCode.revoked_at.is_(None))
                         .values(expires_at=utcnow() - timedelta(seconds=1)))
    r = await e1.post(url, json={"code": new})
    assert r.status_code == 422 and "expiré" in r.json()["detail"]

    fresh = (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).json()["code"]
    for i in range(5):
        r = await e1.post(url, json={"code": "ZZZZ-ZZZ" + str(2 + i)})
        assert r.status_code == 422 and r.json()["remaining_tries"] == 4 - i
    r = await e1.post(url, json={"code": fresh})  # bon code, mais désactivé après 5 erreurs
    assert r.status_code == 422 and "désactivé" in r.json()["detail"]
    # Au-delà de 10 saisies par quart d'heure, le serveur refuse tout, même un code neuf.
    last = (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).json()["code"]
    for _ in range(2):
        await e1.post(url, json={"code": "XXXX-XXXX"})
    r = await e1.post(url, json={"code": last})
    assert r.status_code == 429
    async with SessionLocal() as db:
        assert (await db.get(Attempt, attempt_id)).status == "in_progress"  # rien n'a été clos


async def test_concurrent_exits_close_once(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    await _policy(exam_id)
    e1, view = await _student(make_client, exam_id)
    attempt_id = view["id"]
    code = (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).json()["code"]
    url = f"{API}/student/attempts/{attempt_id}/exit"
    results = await asyncio.gather(e1.post(url, json={"code": code}), e1.post(url, json={"code": code}))
    assert sorted(r.status_code for r in results) == [200, 409]


async def test_exit_code_rules_and_isolation(make_client):
    ctx = await _setup(make_client)
    prof, exam_id = ctx["prof"], ctx["exam_id"]
    e1, view = await _student(make_client, exam_id)  # examen sans sortie par code
    attempt_id = view["id"]
    assert (await prof.post(f"{API}/attempts/{attempt_id}/exit-code")).status_code == 409
    assert (await e1.post(f"{API}/student/attempts/{attempt_id}/exit", json={"code": "AAAA"})).status_code == 409
    other = await create_org("Org B")
    await create_user("prof@b.fr", org=other, role="teacher")
    outsider = make_client()
    await login(outsider, "prof@b.fr")
    assert (await outsider.post(f"{API}/attempts/{attempt_id}/exit-code")).status_code == 404
    assert (await outsider.post(f"{API}/exams/{exam_id}/students/{view['id']}/attempt-grants",
                                json={"reason": "test"})).status_code == 404


def _event(n, kind, start, seconds=3):
    return {"client_id": str(uuid.uuid4()), "type": kind, "started_at": start.isoformat(),
            "ended_at": (start + timedelta(seconds=seconds)).isoformat(), "confidence": 1, "metrics": {}}


async def test_exit_limit_submits_only_when_teacher_chose_it(make_client):
    ctx = await _setup(make_client)
    exam_id = ctx["exam_id"]
    await _policy(exam_id, enabled=True, exit_code_required=False, max_exits=1, exits_action="submit")
    e1, view = await _student(make_client, exam_id, consent=True)
    attempt_id = view["id"]
    async with SessionLocal() as db, db.begin():  # tentative commencée il y a 5 minutes
        await db.execute(update(Attempt).where(Attempt.id == attempt_id)
                         .values(started_at=utcnow() - timedelta(minutes=5)))
    url = f"{API}/student/attempts/{attempt_id}/events"
    t0 = utcnow() - timedelta(minutes=4)
    # Changer d'onglet en plein écran émet deux signaux simultanés : une seule sortie.
    r = await e1.post(url, json={"events": [_event(1, "tab_hidden", t0), _event(1, "fullscreen_exit", t0)]})
    assert r.status_code == 200, r.text
    assert (r.json()["exits"], r.json()["max_exits"], r.json()["attempt_closed"]) == (1, 1, False)
    r = await e1.post(url, json={"events": [_event(2, "tab_hidden", t0 + timedelta(minutes=1))]})
    assert (r.json()["exits"], r.json()["attempt_closed"]) == (2, True)
    async with SessionLocal() as db:
        attempt = await db.get(Attempt, attempt_id)
        assert attempt.status != "in_progress" and attempt.submit_reason == "exit_limit"


async def test_exit_limit_only_warns_by_default(make_client):
    ctx = await _setup(make_client)
    exam_id = ctx["exam_id"]
    await _policy(exam_id, enabled=True, exit_code_required=False, max_exits=0, exits_action="warn")
    e1, view = await _student(make_client, exam_id, consent=True)
    attempt_id = view["id"]
    async with SessionLocal() as db, db.begin():
        await db.execute(update(Attempt).where(Attempt.id == attempt_id)
                         .values(started_at=utcnow() - timedelta(minutes=5)))
    t0 = utcnow() - timedelta(minutes=4)
    r = await e1.post(f"{API}/student/attempts/{attempt_id}/events",
                      json={"events": [_event(1, "tab_hidden", t0), _event(2, "tab_hidden", t0 + timedelta(minutes=1))]})
    assert (r.json()["exits"], r.json()["attempt_closed"]) == (2, False)  # signalé, jamais sanctionné d'office
    async with SessionLocal() as db:
        assert (await db.get(Attempt, attempt_id)).status == "in_progress"
