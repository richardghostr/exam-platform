"""Statistiques d'un examen, calculées en SQL et en Python sur les copies réelles.

Règles :

- **copie retenue** : pour chaque étudiant, la dernière copie remise (les copies en cours ou annulées
  ne comptent pas) ;
- toutes les statistiques portent sur les copies retenues **entièrement corrigées**. Une copie avec
  des réponses encore à corriger n'entre dans aucune moyenne ; elle est comptée à part (`pending`) ;
- aucun chiffre n'est extrapolé : en dessous de 5 copies corrigées, la discrimination n'est pas
  calculée, et une statistique sans donnée vaut `None`, jamais 0.
"""

import statistics
import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.attempts import grading
from app.modules.attempts.models import Answer, AnswerGrade, Attempt
from app.modules.exams import service as exams
from app.modules.exams.models import Exam, ExamVersion
from app.modules.iam.deps import Context
from app.modules.iam.models import User
from app.modules.organizations.models import Membership

from .schemas import AIReliability, Distribution, ExamAnalytics, OptionStat, QuestionStat, Summary

DONE = ("submitted", "graded", "published")
GRADED = ("graded", "published")
MIN_FOR_DISCRIMINATION = 5


@dataclass
class Item:
    question_id: str
    number: int
    type: str
    stem: str
    points: float
    options: list[dict]
    correct: set[str]


async def _items(db: AsyncSession, exam: Exam) -> list[Item]:
    """Questions dans l'ordre du sujet publié (le plus récent s'il y en a plusieurs)."""
    versions = (
        await db.scalars(
            select(ExamVersion).where(ExamVersion.exam_id == exam.id).order_by(ExamVersion.version)
        )
    ).all()
    items: dict[str, Item] = {}
    for v in versions:
        for s in v.content["sections"]:
            for i in s["items"]:
                key = v.answer_key.get(i["question_id"], {})
                items[i["question_id"]] = Item(
                    question_id=i["question_id"],
                    number=0,
                    type=i["type"],
                    stem=i["stem"],
                    points=float(i["points"]),
                    options=i.get("options", []),
                    correct=set(key.get("correct_option_ids", [])),
                )
    out = list(items.values())
    for n, it in enumerate(out, start=1):
        it.number = n
    return out


async def retained_attempts(db: AsyncSession, exam_id: uuid.UUID) -> dict[uuid.UUID, Attempt]:
    """Dernière copie remise de chaque étudiant."""
    rows = (
        await db.scalars(
            select(Attempt)
            .where(Attempt.exam_id == exam_id, Attempt.status.in_(DONE))
            .order_by(Attempt.user_id, Attempt.submitted_at)
        )
    ).all()
    out: dict[uuid.UUID, Attempt] = {}
    for a in rows:
        out[a.user_id] = a  # le tri garantit que la dernière l'emporte
    return out


async def answers_by_attempt(
    db: AsyncSession, attempt_ids: list[uuid.UUID]
) -> dict[uuid.UUID, dict[str, Answer]]:
    out: dict[uuid.UUID, dict[str, Answer]] = {i: {} for i in attempt_ids}
    if not attempt_ids:
        return out
    for a in (await db.scalars(select(Answer).where(Answer.attempt_id.in_(attempt_ids)))).all():
        out[a.attempt_id][str(a.question_id)] = a
    return out


def _round(x: float | None, nd: int = 2) -> float | None:
    return None if x is None else round(x, nd)


def _distribution(pcts: list[float]) -> Distribution:
    bins = [0] * 10
    for p in pcts:
        bins[min(int(p // 10), 9)] += 1
    return Distribution(bins=bins)


def _correlation(x: list[float], y: list[float]) -> float | None:
    if len(x) < MIN_FOR_DISCRIMINATION:
        return None
    try:
        return statistics.correlation(x, y)
    except statistics.StatisticsError:  # tout le monde a la même note : pas de discrimination mesurable
        return None


async def _ai_reliability(db: AsyncSession, attempt_ids: list[uuid.UUID]) -> AIReliability:
    """Compare chaque suggestion IA à la note posée ensuite par l'enseignant sur la même réponse."""
    if not attempt_ids:
        return AIReliability(pairs=0, mean_abs_gap=None, mean_gap=None, within_10pct=None)
    grades = (
        await db.scalars(
            select(AnswerGrade)
            .join(Answer, Answer.id == AnswerGrade.answer_id)
            .where(Answer.attempt_id.in_(attempt_ids), AnswerGrade.source.in_(("ai_suggestion", "manual")))
            .order_by(AnswerGrade.answer_id, AnswerGrade.created_at)
        )
    ).all()
    by_answer: dict[uuid.UUID, list[AnswerGrade]] = {}
    for g in grades:
        by_answer.setdefault(g.answer_id, []).append(g)
    gaps: list[tuple[float, float]] = []  # (écart signé, barème)
    for gs in by_answer.values():
        pair = None
        for i, g in enumerate(gs):
            if g.source != "ai_suggestion" or g.points is None:
                continue
            human = next((h for h in gs[i + 1 :] if h.source == "manual" and h.points is not None), None)
            if human:
                pair = (float(g.points) - float(human.points), float(human.max_points))
        if pair:  # une paire par réponse : la dernière suggestion suivie d'une note humaine
            gaps.append(pair)
    if not gaps:
        return AIReliability(pairs=0, mean_abs_gap=None, mean_gap=None, within_10pct=None)
    return AIReliability(
        pairs=len(gaps),
        mean_abs_gap=_round(statistics.fmean(abs(d) for d, _ in gaps)),
        mean_gap=_round(statistics.fmean(d for d, _ in gaps)),
        within_10pct=_round(sum(1 for d, m in gaps if abs(d) <= 0.1 * m) / len(gaps), 3),
    )


async def exam_analytics(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> ExamAnalytics:
    exam = await exams.get_exam(db, ctx, exam_id)  # propriétaire ou administrateur
    items = await _items(db, exam)
    retained = await retained_attempts(db, exam.id)
    graded = [a for a in retained.values() if a.status in GRADED and a.pending_reviews == 0]
    answers = await answers_by_attempt(db, [a.id for a in graded])
    assigned = await exams.assigned_students(db, exam.id)

    scores = [float(a.score_points or 0) for a in graded]
    pcts = [100 * float(a.score_points or 0) / float(a.max_points) for a in graded if float(a.max_points) > 0]
    threshold = float(exam.passing_score_pct)
    summary = Summary(
        assigned=len(assigned),
        submitted=len(retained),
        graded=len(graded),
        pending=len(retained) - len(graded),
        max_points=float(graded[0].max_points) if graded else sum(i.points for i in items),
        passing_score_pct=threshold,
        mean=_round(statistics.fmean(scores)) if scores else None,
        median=_round(statistics.median(scores)) if scores else None,
        stdev=_round(statistics.pstdev(scores)) if len(scores) > 1 else None,
        min=_round(min(scores)) if scores else None,
        max=_round(max(scores)) if scores else None,
        pass_rate=_round(sum(1 for p in pcts if p >= threshold) / len(pcts), 3) if pcts else None,
        distribution=_distribution(pcts),
    )

    questions: list[QuestionStat] = []
    for it in items:
        ratios: list[float] = []
        rest: list[float] = []
        answered = blank = 0
        chosen: dict[str, int] = {o["id"]: 0 for o in it.options}
        for a in graded:
            ans = answers[a.id].get(it.question_id)
            if ans is None:  # question absente de la version de cette copie
                continue
            pts = float(ans.points or 0)
            if grading.is_empty(it.type, ans.response):
                blank += 1
            else:
                answered += 1
                for oid in (ans.response or {}).get("option_ids") or []:
                    if oid in chosen:
                        chosen[oid] += 1
            if it.points > 0:
                ratios.append(pts / it.points)
                rest.append(float(a.score_points or 0) - pts)
        questions.append(
            QuestionStat(
                question_id=uuid.UUID(it.question_id),
                number=it.number,
                type=it.type,
                stem=it.stem,
                points=it.points,
                answered=answered,
                blank=blank,
                success=_round(statistics.fmean(ratios), 3) if ratios else None,
                discrimination=_round(_correlation(ratios, rest), 2),
                options=[
                    OptionStat(
                        id=o["id"], text=o["text"], correct=o["id"] in it.correct, chosen=chosen[o["id"]]
                    )
                    for o in it.options
                ],
            )
        )

    return ExamAnalytics(
        exam_id=exam.id,
        title=exam.title,
        summary=summary,
        questions=questions,
        ai=await _ai_reliability(db, [a.id for a in retained.values()]),
    )


# ---------------------------------------------------------------- relevé de notes


STATUS_LABEL = {"submitted": "à corriger", "graded": "corrigée", "published": "publiée"}


async def gradebook(db: AsyncSession, ctx: Context, exam_id: uuid.UUID) -> tuple[Exam, list[str], list[list]]:
    """Relevé : un étudiant par ligne (attribués et ayant composé), absents compris."""
    exam = await exams.get_exam(db, ctx, exam_id)
    items = await _items(db, exam)
    retained = await retained_attempts(db, exam.id)
    answers = await answers_by_attempt(db, [a.id for a in retained.values()])
    user_ids = (await exams.assigned_students(db, exam.id)) | set(retained)
    people = (
        (
            await db.execute(
                select(User, Membership.student_number)
                .outerjoin(
                    Membership,
                    (Membership.user_id == User.id) & (Membership.organization_id == exam.organization_id),
                )
                .where(User.id.in_(user_ids))
            )
        ).all()
        if user_ids
        else []
    )
    people = sorted(people, key=lambda r: (r[0].last_name.casefold(), r[0].first_name.casefold()))

    header = [
        "Nom",
        "Prénom",
        "N° étudiant",
        "E-mail",
        "Statut",
        "Tentative",
        "Remise le (UTC)",
        "Note",
        "Sur",
        "%",
    ]
    header += [f"Q{it.number} ({it.points:g} pt)" for it in items]
    rows: list[list] = []
    for user, number in people:
        a = retained.get(user.id)
        base = [user.last_name, user.first_name, number or "", user.email]
        if a is None:
            rows.append([*base, "absent", None, None, None, None, None, *([None] * len(items))])
            continue
        complete = a.pending_reviews == 0
        score = float(a.score_points or 0)
        max_pts = float(a.max_points)
        per_q = []
        for it in items:
            ans = answers[a.id].get(it.question_id)
            per_q.append(None if ans is None or ans.needs_review or ans.points is None else float(ans.points))
        rows.append(
            [
                *base,
                STATUS_LABEL.get(a.status, a.status) if complete else "à corriger",
                a.number,
                a.submitted_at.strftime("%Y-%m-%d %H:%M") if a.submitted_at else None,
                score if complete else None,  # note partielle : jamais exportée comme une note
                max_pts,
                round(100 * score / max_pts, 1) if complete and max_pts else None,
                *per_q,
            ]
        )
    return exam, header, rows
