"""Statistiques et relevé de notes, vérifiés sur un jeu de données dont chaque chiffre est connu."""

import io
from decimal import Decimal

from openpyxl import load_workbook
from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.modules.attempts.models import Answer, AnswerGrade
from app.modules.iam.models import User
from tests.conftest import create_org, create_user, login
from tests.test_exam_flow import API, _opt, _setup


async def _take(client, exam_id, answers: dict) -> str:
    r = await client.post(f"{API}/student/exams/{exam_id}/attempts")
    assert r.status_code == 201, r.text
    attempt_id = r.json()["id"]
    for qid, resp in answers.items():
        r = await client.put(f"{API}/student/attempts/{attempt_id}/answers/{qid}",
                             json={"response": resp, "client_revision": 1})
        assert r.status_code == 200, r.text
    assert (await client.post(f"{API}/student/attempts/{attempt_id}/submit")).status_code == 200
    return attempt_id


async def test_exam_statistics_and_gradebook(make_client):
    ctx = await _setup(make_client)
    prof, exam_id, qs = ctx["prof"], ctx["exam_id"], ctx["qs"]
    async with SessionLocal() as db, db.begin():
        # Un nom piégé : il ne doit jamais devenir une formule dans le tableur.
        await db.execute(update(User).where(User.email == "e1@a.fr").values(last_name="=HYPERLINK(1)"))
        await db.execute(update(User).where(User.email == "e2@a.fr").values(last_name="Abena", first_name="Zoé"))

    e1, e2 = make_client(), make_client()
    await login(e1, "e1@a.fr")
    await login(e2, "e2@a.fr")
    # e1 : 2 + 1,5 + 2 + 1 + 1 + rédaction (à corriger) ; e2 : 0 + 3 + 0 + blanc + 1 + blanc = 4 / 13
    a1 = await _take(e1, exam_id, {
        qs["single_choice"]["id"]: {"option_ids": [_opt(qs["single_choice"], "Yaoundé")]},
        qs["multiple_choice"]["id"]: {"option_ids": [_opt(qs["multiple_choice"], "2")]},
        qs["numeric"]["id"]: {"value": "3,14"},
        qs["short_answer"]["id"]: {"text": "Paris"},
        qs["true_false"]["id"]: {"option_ids": [_opt(qs["true_false"], "Vrai")]},
        qs["essay"]["id"]: {"text": "La lumière devient énergie chimique."},
    })
    await _take(e2, exam_id, {
        qs["single_choice"]["id"]: {"option_ids": [_opt(qs["single_choice"], "Douala")]},
        qs["multiple_choice"]["id"]: {"option_ids": [_opt(qs["multiple_choice"], "2"), _opt(qs["multiple_choice"], "3")]},
        qs["numeric"]["id"]: {"value": "3"},
        qs["true_false"]["id"]: {"option_ids": [_opt(qs["true_false"], "Vrai")]},
    })

    # Tant que la rédaction de e1 n'est pas corrigée, sa copie n'entre dans aucune statistique.
    s = (await prof.get(f"{API}/exams/{exam_id}/analytics")).json()["summary"]
    assert (s["assigned"], s["submitted"], s["graded"], s["pending"]) == (2, 2, 1, 1)
    assert s["mean"] == 4 and s["stdev"] is None

    # Une suggestion IA (4 pt) suivie de la note de l'enseignant (3 pt) : écart +1.
    async with SessionLocal() as db, db.begin():
        answer = await db.scalar(select(Answer).where(Answer.attempt_id == a1,
                                                      Answer.question_id == qs["essay"]["id"]))
        db.add(AnswerGrade(answer_id=answer.id, source="ai_suggestion", points=Decimal(4), max_points=Decimal(4)))
    r = await prof.put(f"{API}/attempts/{a1}/grades/{qs['essay']['id']}", json={"points": 3})
    assert r.status_code == 200, r.text

    r = await prof.get(f"{API}/exams/{exam_id}/analytics")
    assert r.status_code == 200, r.text
    data = r.json()
    s = data["summary"]
    assert (s["graded"], s["pending"], s["max_points"]) == (2, 0, 13)
    assert (s["mean"], s["median"], s["min"], s["max"]) == (7.25, 7.25, 4, 10.5)
    assert s["stdev"] == 3.25 and s["pass_rate"] == 0.5
    assert s["distribution"]["bins"] == [0, 0, 0, 1, 0, 0, 0, 0, 1, 0]  # 30,8 % et 80,8 %

    q = {x["type"]: x for x in data["questions"]}
    assert [x["number"] for x in data["questions"]] == [1, 2, 3, 4, 5, 6]
    assert q["single_choice"]["success"] == 0.5
    assert {o["text"]: (o["chosen"], o["correct"]) for o in q["single_choice"]["options"]} == {
        "Yaoundé": (1, True), "Douala": (1, False)}
    assert q["multiple_choice"]["success"] == 0.75  # (1,5 + 3) / 2 / 3
    assert (q["short_answer"]["answered"], q["short_answer"]["blank"]) == (1, 1)
    assert q["essay"]["success"] == 0.375  # (3 + 0) / 2 / 4
    assert q["true_false"]["discrimination"] is None  # moins de 5 copies : non calculée
    assert data["ai"] == {"pairs": 1, "mean_abs_gap": 1.0, "mean_gap": 1.0, "within_10pct": 0.0}

    # Relevé CSV : BOM, « ; », virgule décimale, absents compris, formule neutralisée.
    r = await prof.get(f"{API}/exams/{exam_id}/gradebook", params={"format": "csv"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.headers["content-disposition"].startswith('attachment; filename="releve-controle-de-culture-generale-')
    text = r.content.decode("utf-8")
    assert text.startswith("﻿Nom;Prénom;N° étudiant;E-mail;Statut;Tentative;Remise le (UTC);Note;Sur;%;Q1 (2 pt)")
    lines = text.lstrip("﻿").strip().split("\r\n")
    assert len(lines) == 3
    assert lines[1].startswith("'=HYPERLINK(1);Prénom;;e1@a.fr;corrigée;1;")
    assert ";10,5;13;80,8;" in lines[1]
    assert lines[2].startswith("Abena;Zoé;;e2@a.fr;corrigée;1;") and ";4;13;30,8;0;3;0;0;1;0" in lines[2]

    # Relevé XLSX : nombres en nombres, même neutralisation.
    r = await prof.get(f"{API}/exams/{exam_id}/gradebook", params={"format": "xlsx"})
    assert r.status_code == 200
    ws = load_workbook(io.BytesIO(r.content)).active
    rows = list(ws.iter_rows(values_only=True))
    assert rows[0][:3] == ("Nom", "Prénom", "N° étudiant")
    assert rows[1][0] == "'=HYPERLINK(1)" and rows[1][7] == 10.5 and rows[2][7] == 4

    # Accès : ni un étudiant, ni un autre établissement.
    assert (await e1.get(f"{API}/exams/{exam_id}/analytics")).status_code == 403
    assert (await e1.get(f"{API}/exams/{exam_id}/gradebook")).status_code == 403
    other = await create_org("Org B")
    await create_user("prof@b.fr", org=other, role="teacher")
    outsider = make_client()
    await login(outsider, "prof@b.fr")
    assert (await outsider.get(f"{API}/exams/{exam_id}/analytics")).status_code == 404
    assert (await outsider.get(f"{API}/exams/{exam_id}/gradebook")).status_code == 404


async def test_absent_student_and_partial_copy_in_gradebook(make_client):
    ctx = await _setup(make_client)
    prof, exam_id, qs = ctx["prof"], ctx["exam_id"], ctx["qs"]
    e1 = make_client()
    await login(e1, "e1@a.fr")
    await _take(e1, exam_id, {qs["essay"]["id"]: {"text": "Réponse à corriger."}})
    r = await prof.get(f"{API}/exams/{exam_id}/gradebook")
    lines = r.content.decode("utf-8").lstrip("﻿").strip().split("\r\n")
    statuses = sorted(line.split(";")[4] for line in lines[1:])
    assert statuses == ["absent", "à corriger"]
    partial = next(line.split(";") for line in lines[1:] if line.split(";")[4] == "à corriger")
    assert partial[7] == "" and partial[9] == ""  # note partielle : jamais exportée comme une note
    assert partial[-1] == ""  # rédaction non corrigée
