"""Migration des données de la v1 (MySQL) vers la v2 (PostgreSQL).

Principes (docs/05-migration.md) :
- la base v1 n'est jamais modifiée : elle est lue dans une transaction en lecture seule ;
- la migration est rejouable : `legacy_id_map` retient chaque élément déjà migré, rien n'est dupliqué ;
- tout se fait dans une seule transaction PostgreSQL : en cas d'erreur, rien n'est écrit ;
- chaque écart (donnée incohérente, élément ignoré, choix de conversion) est consigné dans le rapport ;
- les mots de passe bcrypt de la v1 sont conservés : chacun garde son mot de passe, re-haché en Argon2id
  à la première connexion ;
- les notes déjà attribuées en v1 sont conservées telles quelles et historisées ; seules les copies jamais
  remises sont corrigées par le moteur de la v2.
"""

import json
import re
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import new_id, utcnow
from app.modules.academics.models import ClassMember, SchoolClass, Subject
from app.modules.attempts import grading
from app.modules.attempts import service as attempts_service
from app.modules.attempts.models import Answer, AnswerGrade, Attempt, Notification
from app.modules.audit.models import AuditLog
from app.modules.exams import service as exams_service
from app.modules.exams.models import Exam, ExamAssignment, ExamItem, ExamSection, ExamVersion
from app.modules.iam.models import User
from app.modules.legacy.models import LegacyIdMap
from app.modules.organizations.models import Membership, Organization
from app.modules.proctoring import service as proctoring_service
from app.modules.proctoring.models import Incident, ProctoringEvent
from app.modules.questions.models import Question, QuestionOption

PLACEHOLDER_NAMES = {"", "user", "userrr", "user_firstname", "user_lastname", "firstname", "lastname"}
ROLE = {"admin": "org_admin", "teacher": "teacher", "student": "student"}
DIFFICULTY = {"easy": 2, "medium": 3, "hard": 4}
TYPE_ALIASES = {
    "single_choice": "single_choice",
    "single": "single_choice",
    "radio": "single_choice",
    "multiple_choice": "multiple_choice",
    "multiple": "multiple_choice",
    "mcq": "multiple_choice",
    "qcm": "multiple_choice",
    "checkbox": "multiple_choice",
    "true_false": "true_false",
    "truefalse": "true_false",
    "vrai_faux": "true_false",
    "boolean": "true_false",
    "short_answer": "short_answer",
    "short": "short_answer",
    "text": "short_answer",
    "numeric": "numeric",
    "number": "numeric",
    "essay": "essay",
    "long_answer": "essay",
    "redaction": "essay",
    "long": "essay",
}
TRUE_WORDS = {"vrai", "true", "oui", "yes"}
FALSE_WORDS = {"faux", "false", "non", "no"}


@dataclass
class Report:
    organization: str = ""
    dry_run: bool = False
    counts: dict[str, dict[str, int]] = field(default_factory=lambda: defaultdict(lambda: defaultdict(int)))
    anomalies: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def count(self, table: str, what: str, n: int = 1) -> None:
        self.counts[table][what] += n

    def anomaly(self, table: str, legacy_id, message: str) -> None:
        self.anomalies.append({"table": table, "legacy_id": legacy_id, "message": message})

    def as_dict(self) -> dict:
        return {
            "organization": self.organization,
            "dry_run": self.dry_run,
            "counts": {t: dict(c) for t, c in sorted(self.counts.items())},
            "anomalies": self.anomalies,
            "notes": self.notes,
        }


def _clamp(value, low, high, default):
    try:
        v = int(value)
    except TypeError, ValueError:
        return default
    return max(low, min(high, v))


def _decimal(value) -> Decimal | None:
    if value is None:
        return None
    try:
        return Decimal(str(value))
    except InvalidOperation:
        return None


def _school_year(d: datetime) -> str:
    start = d.year if d.month >= 8 else d.year - 1
    return f"{start}-{start + 1}"


def _ids(raw) -> list[int]:
    """`selected_options` de la v1 : « 21 », « 21,22 » ou « [21, 22] »."""
    if raw is None:
        return []
    if isinstance(raw, int):
        return [raw]
    text = str(raw).strip()
    if text.startswith("["):
        try:
            return [int(x) for x in json.loads(text)]
        except ValueError, TypeError:
            return []
    return [int(x) for x in re.findall(r"\d+", text)]


# Types de signalement de la v1 (legacy/includes/proctoring.php) → types v2. Sans équivalent :
# face_mismatch (pas de vérification d'identité en v2), inactivity, shortcut_blocked.
LEGACY_INCIDENT_TYPES = {
    "face_missing": "face_absent",
    "multiple_faces": "multiple_faces",
    "tab_change": "tab_hidden",
    "fullscreen_exit": "fullscreen_exit",
    "copy_paste": "copy",
    "audio_detected": "speech_detected",
    "gaze_away": "looking_away",
    "object_detected": "phone_detected",
}


class Migrator:
    def __init__(
        self, db: AsyncSession, data: dict[str, list[dict]], org: Organization, tz: str, report: Report
    ):
        self.db = db
        self.data = data
        self.org = org
        self.tz = ZoneInfo(tz)
        self.report = report
        self.map: dict[tuple[str, int], uuid.UUID] = {}
        self.user_role: dict[int, str] = {}  # rôle v2 de chaque utilisateur v1 migré
        self.option_map: dict[int, str] = {}  # option v1 → id (texte) de l'option v2
        self.now = utcnow()

    # ------------------------------------------------------------ outils

    def dt(self, value) -> datetime | None:
        if not isinstance(value, datetime):
            return None
        return value.replace(tzinfo=self.tz).astimezone(UTC) if value.tzinfo is None else value

    def get(self, table: str, legacy_id) -> uuid.UUID | None:
        if legacy_id is None:
            return None
        return self.map.get((table, int(legacy_id)))

    def remember(self, table: str, legacy_id: int, new: uuid.UUID) -> None:
        self.map[(table, legacy_id)] = new
        self.db.add(
            LegacyIdMap(organization_id=self.org.id, source_table=table, legacy_id=legacy_id, new_id=new)
        )

    async def load_map(self) -> None:
        rows = await self.db.execute(
            select(LegacyIdMap.source_table, LegacyIdMap.legacy_id, LegacyIdMap.new_id).where(
                LegacyIdMap.organization_id == self.org.id
            )
        )
        for table, legacy_id, new in rows.all():
            self.map[(table, legacy_id)] = new
        for (table, legacy_id), new in self.map.items():
            if table == "question_options":
                self.option_map[legacy_id] = str(new)

    # ------------------------------------------------------------ étapes

    async def run(self) -> None:
        await self.load_map()
        await self.users()
        await self.subjects()
        await self.classes()
        await self.exams()
        await self.attempts()
        await self.notifications()
        await self.activity()
        await self.proctoring()
        self.not_migrated()

    async def users(self) -> None:
        for u in self.data["users"]:
            role = ROLE.get((u.get("role") or "").strip())
            if self.get("users", u["id"]):
                self.user_role[u["id"]] = role or "student"
                self.report.count("users", "déjà migrés")
                continue
            email = (u.get("email") or "").strip().lower()
            if "@" not in email:
                self.report.anomaly("users", u["id"], "Adresse e-mail absente ou invalide : compte ignoré.")
                continue
            if not role:
                self.report.anomaly(
                    "users", u["id"], f"Rôle inconnu « {u.get('role')} » : migré comme étudiant."
                )
                role = "student"
            user = await self.db.scalar(select(User).where(func.lower(User.email) == email))
            if user:
                self.report.anomaly(
                    "users", u["id"], "Compte déjà présent en v2 (même e-mail) : rattaché sans modification."
                )
            else:
                first, last = self._names(u, email)
                pwd = u.get("password") or ""
                user = User(
                    id=new_id(),
                    email=email,
                    first_name=first[:80],
                    last_name=last[:80],
                    password_hash=pwd if pwd.startswith("$2") else None,
                    status="active",
                    last_login_at=self.dt(u.get("last_login")),
                )
                if not user.password_hash:
                    self.report.anomaly(
                        "users", u["id"], "Mot de passe non reconnu : l'utilisateur devra le réinitialiser."
                    )
                self.db.add(user)
                await self.db.flush()
                self.report.count("users", "créés")
            membership = await self.db.scalar(
                select(Membership).where(
                    Membership.organization_id == self.org.id, Membership.user_id == user.id
                )
            )
            if not membership:
                status = "active" if (u.get("status") or "active") == "active" else "disabled"
                if status == "disabled":
                    self.report.anomaly(
                        "users",
                        u["id"],
                        f"Compte « {u.get('status')} » en v1 : membre désactivé "
                        "(à réactiver par l'administration si besoin).",
                    )
                self.db.add(
                    Membership(organization_id=self.org.id, user_id=user.id, role=role, status=status)
                )
            self.user_role[u["id"]] = role
            self.remember("users", u["id"], user.id)

    @staticmethod
    def _names(u: dict, email: str) -> tuple[str, str]:
        first = (u.get("first_name") or "").strip()
        last = (u.get("last_name") or "").strip()
        if first.lower() not in PLACEHOLDER_NAMES and last.lower() not in PLACEHOLDER_NAMES:
            return first, last
        full = (u.get("full_name") or "").strip().split()
        if full:
            return full[0], " ".join(full[1:])
        return email.split("@")[0], ""

    async def subjects(self) -> None:
        existing = {
            s.name.lower(): s
            for s in (
                await self.db.scalars(select(Subject).where(Subject.organization_id == self.org.id))
            ).all()
        }
        sources = [("subjects", s["id"], s.get("name"), None) for s in self.data["subjects"]]
        sources += [
            ("courses", c["id"], c.get("course_name"), c.get("course_code")) for c in self.data["courses"]
        ]
        for table, legacy_id, name, code in sources:
            if self.get(table, legacy_id):
                self.report.count(table, "déjà migrés")
                continue
            name = (name or "").strip()[:120]
            if not name:
                self.report.anomaly(table, legacy_id, "Matière sans nom : ignorée.")
                continue
            subject = existing.get(name.lower())
            if subject:
                self.report.count(table, "fusionnés avec une matière existante")
            else:
                subject = Subject(
                    id=new_id(), organization_id=self.org.id, name=name, code=(code or None) and code[:30]
                )
                self.db.add(subject)
                existing[name.lower()] = subject
                self.report.count(table, "créés")
            self.remember(table, legacy_id, subject.id)
        await self.db.flush()

    async def classes(self) -> None:
        for c in self.data["classes"]:
            class_id = self.get("classes", c["id"])
            if not class_id:
                name = (c.get("name") or "").strip()[:120] or f"Classe {c['id']}"
                year = (c.get("academic_year") or "").strip()
                if not re.fullmatch(r"\d{4}-\d{4}", year):
                    year = _school_year(self.dt(c.get("created_at")) or self.now)
                klass = await self.db.scalar(
                    select(SchoolClass).where(
                        SchoolClass.organization_id == self.org.id,
                        SchoolClass.name == name,
                        SchoolClass.academic_year == year,
                    )
                )
                if not klass:
                    klass = SchoolClass(
                        id=new_id(), organization_id=self.org.id, name=name, academic_year=year
                    )
                    self.db.add(klass)
                    self.report.count("classes", "créées")
                await self.db.flush()
                class_id = klass.id
                self.remember("classes", c["id"], class_id)
            else:
                self.report.count("classes", "déjà migrées")
            if c.get("teacher_id"):
                await self._add_member(class_id, c["teacher_id"], "classes")
        enrollments = [
            (e["class_id"], e["user_id"])
            for e in self.data["class_enrollments"]
            if e.get("status") == "active"
        ]
        enrollments += [(e["class_id"], e["user_id"]) for e in self.data["user_classes"]]
        for legacy_class, legacy_user in dict.fromkeys(enrollments):
            class_id = self.get("classes", legacy_class)
            if class_id:
                await self._add_member(class_id, legacy_user, "class_enrollments")

    async def _add_member(self, class_id: uuid.UUID, legacy_user: int, table: str) -> None:
        user_id = self.get("users", legacy_user)
        role = self.user_role.get(legacy_user)
        if not user_id or role not in ("student", "teacher"):
            self.report.anomaly(
                table, legacy_user, "Inscription d'un utilisateur absent ou administrateur : ignorée."
            )
            return
        if not await self.db.get(ClassMember, (class_id, user_id)):
            self.db.add(ClassMember(class_id=class_id, user_id=user_id, role=role))
            await self.db.flush()
            self.report.count("class_members", "créés")

    # ------------------------------------------------------------ examens et questions

    async def exams(self) -> None:
        questions_by_exam: dict[int, list[dict]] = defaultdict(list)
        for q in self.data["questions"]:
            questions_by_exam[q.get("exam_id")].append(q)
        options_by_question: dict[int, list[dict]] = defaultdict(list)
        for o in self.data["question_options"]:
            options_by_question[o["question_id"]].append(o)
        exam_ids = {e["id"] for e in self.data["exams"]}
        for legacy_exam, qs in questions_by_exam.items():
            if legacy_exam not in exam_ids:
                for q in qs:
                    self.report.anomaly(
                        "questions", q["id"], "Question rattachée à un examen inexistant : ignorée."
                    )
        attempted = {a["exam_id"] for a in self.data["exam_attempts"]}
        admins = [lid for lid, r in self.user_role.items() if r == "org_admin"]

        for e in self.data["exams"]:
            if self.get("exams", e["id"]):
                self.report.count("exams", "déjà migrés")
                continue
            owner_legacy = next(
                (x for x in (e.get("teacher_id"), e.get("created_by"), *admins) if self.get("users", x)), None
            )
            if owner_legacy is None:
                self.report.anomaly("exams", e["id"], "Aucun propriétaire migrable : examen ignoré.")
                continue
            if owner_legacy not in (e.get("teacher_id"), e.get("created_by")):
                self.report.anomaly(
                    "exams", e["id"], "Enseignant d'origine introuvable : confié à un administrateur."
                )
            await self._exam(
                e,
                self.get("users", owner_legacy),
                questions_by_exam.get(e["id"], []),
                options_by_question,
                e["id"] in attempted,
            )

    async def _exam(
        self, e: dict, owner_id: uuid.UUID, qs: list[dict], options_by_question, has_attempts: bool
    ) -> None:
        duration = _clamp(e.get("duration"), 1, 1440, 60)
        opens = self.dt(e.get("start_date")) or self.dt(e.get("created_at")) or self.now
        closes = self.dt(e.get("end_date"))
        if not closes or closes <= opens:
            closes = opens + timedelta(minutes=duration)
            self.report.anomaly(
                "exams",
                e["id"],
                "Date de fin absente ou antérieure au début : fermeture fixée à l'ouverture + durée.",
            )
        status = {
            "draft": "draft",
            "published": "published",
            "scheduled": "published",
            "completed": "closed",
        }.get(e.get("status") or "", "draft")
        if status == "draft" and has_attempts:
            status = "closed"
            self.report.anomaly(
                "exams", e["id"], "Brouillon comportant des tentatives : migré comme examen fermé."
            )
        show = bool(e.get("show_results", 1))
        proctored = bool(e.get("proctoring_enabled") or e.get("is_proctored"))
        exam = Exam(
            id=new_id(),
            organization_id=self.org.id,
            owner_id=owner_id,
            subject_id=self.get("subjects", e.get("subject")) or self.get("courses", e.get("course_id")),
            title=((e.get("title") or "").strip() or f"Examen {e['id']}")[:200],
            description=e.get("description"),
            status=status,
            opens_at=opens,
            closes_at=closes,
            duration_minutes=duration,
            max_attempts=_clamp(e.get("max_retakes"), 1, 10, 1) if e.get("allow_retake") else 1,
            passing_score_pct=_clamp(e.get("passing_score"), 0, 100, 50),
            shuffle_questions=bool(e.get("randomize_questions")),
            shuffle_options=False,
            results_policy={
                "show_score": True,
                "show_answers": show,
                "show_correct_answers": show,
                "show_feedback": True,
            },
            # La reconnaissance faciale et le suivi du regard de la v1 ne sont pas repris (RGPD) : seule
            # l'intention de surveiller est conservée, à reconfigurer dans le module de surveillance v2.
            proctoring_policy={
                "enabled": proctored,
                "camera": bool(e.get("enable_face_recognition")) and proctored,
                "microphone": bool(e.get("enable_audio_monitoring")) and proctored,
                "browser": proctored,
                "fullscreen_required": False,
            },
            published_at=opens if status != "draft" else None,
            sections=[],
        )
        section = ExamSection(position=0, title="", items=[])
        exam.sections.append(section)
        self.db.add(exam)
        self.remember("exams", e["id"], exam.id)
        self.report.count("exams", "créés")

        def order(q):
            raw = str(q.get("question_order") or "").strip()
            return (int(raw) if raw.isdigit() else 10**9, q["id"])

        built: dict[uuid.UUID, Question] = {}
        for position, q in enumerate(sorted(qs, key=order)):
            question = self._question(q, options_by_question.get(q["id"], []), owner_id, exam.subject_id)
            built[question.id] = question
            points = _decimal(q.get("points")) or Decimal(1)
            section.items.append(
                ExamItem(
                    question_id=question.id,
                    position=position,
                    points=points if points > 0 else Decimal(1),
                    scoring={"mcq_mode": "all_or_nothing"},
                )
            )
        await self.db.flush()
        await self._assignments(e, exam)

        if status != "draft":
            if not built:
                self.report.anomaly(
                    "exams", e["id"], "Examen publié sans question : migré, mais aucune copie possible."
                )
            content, key, total = exams_service._snapshot(exam, built)
            self.db.add(
                ExamVersion(
                    exam_id=exam.id,
                    version=1,
                    content=content,
                    answer_key=key,
                    max_points=total,
                    created_at=self.now,
                )
            )
            await self.db.flush()

    def _question(self, q: dict, options: list[dict], owner_id: uuid.UUID, subject_id) -> Question:
        raw_type = (q.get("question_type") or q.get("type") or "").strip().lower()
        qtype = TYPE_ALIASES.get(raw_type)
        status = "ready"
        if not qtype:
            self.report.anomaly(
                "questions", q["id"], f"Type inconnu « {raw_type} » : migrée comme rédaction, en brouillon."
            )
            qtype, status = "essay", "draft"
        options = sorted(options, key=lambda o: o["id"])
        correct = [o for o in options if o.get("is_correct")]
        settings: dict = {}
        if qtype == "single_choice" and len(correct) > 1:
            qtype = "multiple_choice"
            self.report.anomaly(
                "questions",
                q["id"],
                "Choix unique avec plusieurs bonnes réponses : migrée en choix multiple.",
            )
        if qtype in ("single_choice", "multiple_choice") and (len(options) < 2 or not correct):
            status = "draft"
            self.report.anomaly(
                "questions", q["id"], "Propositions incomplètes (moins de 2 ou aucune bonne) : brouillon."
            )
        if qtype == "true_false":
            truth = None
            for o in correct:
                word = (o.get("option_text") or "").strip().lower()
                truth = True if word in TRUE_WORDS else False if word in FALSE_WORDS else truth
            if truth is None:
                status = "draft"
                self.report.anomaly("questions", q["id"], "Vrai/faux sans réponse identifiable : brouillon.")
            settings["correct"] = bool(truth)
        if qtype == "short_answer":
            accepted = [o["option_text"].strip() for o in correct if (o.get("option_text") or "").strip()]
            if accepted:
                settings["accepted_answers"] = accepted
            else:
                status = "draft"
                self.report.anomaly(
                    "questions",
                    q["id"],
                    "Réponse courte sans réponse attendue : brouillon ; "
                    "les réponses des étudiants seront soumises à l'enseignant.",
                )
        points = _decimal(q.get("points")) or Decimal(1)
        question = Question(
            id=new_id(),
            organization_id=self.org.id,
            owner_id=owner_id,
            subject_id=subject_id,
            type=qtype,
            stem=(q.get("question_text") or "").strip() or "(énoncé manquant)",
            explanation=q.get("explanation") or None,
            default_points=points if points > 0 else Decimal(1),
            difficulty=DIFFICULTY.get(q.get("difficulty"), 3),
            tags=["v1"],
            settings=settings,
            shared=False,
            status=status,
            origin="legacy",
            options=[],
        )
        if qtype == "true_false":
            labels = {True: "Vrai", False: "Faux"}
            new_opts = {
                v: QuestionOption(
                    id=new_id(), position=i, text=labels[v], is_correct=settings["correct"] is v
                )
                for i, v in enumerate((True, False))
            }
            question.options.extend(new_opts.values())
            for o in options:
                word = (o.get("option_text") or "").strip().lower()
                v = True if word in TRUE_WORDS else False if word in FALSE_WORDS else None
                if v is not None:
                    self._remember_option(o["id"], new_opts[v].id)
        elif qtype in ("single_choice", "multiple_choice"):
            for i, o in enumerate(options[:10]):
                opt = QuestionOption(
                    id=new_id(),
                    position=i,
                    text=(o.get("option_text") or "").strip() or "—",
                    is_correct=bool(o.get("is_correct")),
                )
                question.options.append(opt)
                self._remember_option(o["id"], opt.id)
        self.db.add(question)
        self.remember("questions", q["id"], question.id)
        self.report.count("questions", "créées")
        return question

    def _remember_option(self, legacy_id: int, new: uuid.UUID) -> None:
        self.option_map[legacy_id] = str(new)
        self.remember("question_options", legacy_id, new)
        self.report.count("question_options", "migrées")

    async def _assignments(self, e: dict, exam: Exam) -> None:
        targets: set[tuple[str, uuid.UUID]] = set()
        for row in self.data["exam_classes"]:
            if row["exam_id"] == e["id"] and (cid := self.get("classes", row["class_id"])):
                targets.add(("class", cid))
        for row in self.data["exam_enrollments"]:
            if (
                row["exam_id"] == e["id"]
                and row.get("status") != "rejected"
                and (uid := self.get("users", row["student_id"]))
            ):
                targets.add(("user", uid))
        if not targets and exam.status != "draft":
            # Règle de la v1 : un examen sans classe ni inscription était ouvert à tous les étudiants.
            for legacy_user, role in self.user_role.items():
                if role == "student":
                    targets.add(("user", self.get("users", legacy_user)))
            self.report.anomaly(
                "exams",
                e["id"],
                f"Sans classe ni inscription (ouvert à tous en v1) : attribué "
                f"individuellement aux {len(targets)} étudiants migrés.",
            )
        for kind, target in targets:
            self.db.add(
                ExamAssignment(
                    exam_id=exam.id,
                    class_id=target if kind == "class" else None,
                    user_id=target if kind == "user" else None,
                )
            )
        await self.db.flush()

    # ------------------------------------------------------------ tentatives et réponses

    async def attempts(self) -> None:
        answers_by_attempt: dict[int, list[dict]] = defaultdict(list)
        for a in self.data["user_answers"]:
            answers_by_attempt[a["attempt_id"]].append(a)
        results_by_attempt = {r["attempt_id"]: r for r in self.data["exam_results"] if r.get("attempt_id")}
        results_by_pair = {(r["exam_id"], r["user_id"]): r for r in self.data["exam_results"]}
        for r in self.data["question_answers"]:
            result = next((x for x in self.data["exam_results"] if x["id"] == r.get("exam_result_id")), None)
            if result and result.get("attempt_id"):
                answers_by_attempt[result["attempt_id"]].append(
                    {
                        **r,
                        "selected_options": r.get("selected_option_id"),
                        "points_awarded": r.get("points_earned"),
                        "updated_at": r.get("created_at"),
                        "_source": "question_answers",
                    }
                )

        for a in sorted(
            self.data["exam_attempts"], key=lambda x: (x.get("start_time") or datetime.min, x["id"])
        ):
            if self.get("exam_attempts", a["id"]):
                self.report.count("exam_attempts", "déjà migrées")
                continue
            exam_id, user_id = self.get("exams", a.get("exam_id")), self.get("users", a.get("user_id"))
            if not exam_id or not user_id:
                self.report.anomaly(
                    "exam_attempts", a["id"], "Examen ou étudiant introuvable : tentative ignorée."
                )
                continue
            exam = await self.db.get(Exam, exam_id)
            version = await exams_service.latest_version(self.db, exam_id)
            if not version:
                self.report.anomaly(
                    "exam_attempts", a["id"], "Examen sans version publiée : tentative ignorée."
                )
                continue
            result = results_by_attempt.get(a["id"]) or results_by_pair.get((a["exam_id"], a["user_id"]))
            await self._attempt(a, exam, version, user_id, answers_by_attempt.get(a["id"], []), result)

    async def _attempt(
        self,
        a: dict,
        exam: Exam,
        version: ExamVersion,
        user_id: uuid.UUID,
        rows: list[dict],
        result: dict | None,
    ) -> None:
        started = self.dt(a.get("start_time")) or self.dt(a.get("created_at")) or exam.opens_at
        deadline = min(started + timedelta(minutes=exam.duration_minutes), max(exam.closes_at, started))
        ended = self.dt(a.get("end_time"))
        if ended and ended < started:
            self.report.anomaly(
                "exam_attempts",
                a["id"],
                "Fin enregistrée avant le début (horloges PHP et MySQL "
                "décalées en v1) : remise datée du début.",
            )
            ended = started
        used = (
            await self.db.scalar(
                select(func.count())
                .select_from(Attempt)
                .where(Attempt.exam_id == exam.id, Attempt.user_id == user_id)
            )
            or 0
        )
        items = [i for s in version.content["sections"] for i in s["items"]]
        attempt = Attempt(
            id=new_id(),
            organization_id=self.org.id,
            exam_id=exam.id,
            exam_version_id=version.id,
            user_id=user_id,
            number=used + 1,
            status="in_progress",
            started_at=started,
            deadline_at=deadline,
            layout={
                "sections": [[i["question_id"] for i in s["items"]] for s in version.content["sections"]],
                "options": {
                    i["question_id"]: [o["id"] for o in i["options"]] for i in items if i.get("options")
                },
            },
            max_points=version.max_points,
            pending_reviews=0,
        )
        self.db.add(attempt)
        await self.db.flush()
        self.remember("exam_attempts", a["id"], attempt.id)
        self.report.count("exam_attempts", "migrées")

        answers: dict[str, tuple[Answer, dict]] = {}
        for row in sorted(rows, key=lambda r: r.get("updated_at") or r.get("created_at") or datetime.min):
            qid = self.get("questions", row.get("question_id"))
            item = next((i for i in items if i["question_id"] == str(qid)), None) if qid else None
            if not item:
                self.report.anomaly(
                    "user_answers", row["id"], "Réponse à une question absente de l'examen : ignorée."
                )
                continue
            if str(qid) in answers:
                self.report.anomaly(
                    "user_answers",
                    row["id"],
                    "Plusieurs réponses à la même question : la plus récente est gardée.",
                )
            response = self._response(item, row)
            answer = (
                answers[str(qid)][0]
                if str(qid) in answers
                else Answer(id=new_id(), attempt_id=attempt.id, question_id=qid, flagged=False)
            )
            answer.response, answer.client_revision = response, 1
            answer.saved_at = self.dt(row.get("updated_at")) or self.dt(row.get("created_at")) or started
            if str(qid) not in answers:
                self.db.add(answer)
            answers[str(qid)] = (answer, row)
        await self.db.flush()
        self.report.count("user_answers", "migrées", len(answers))

        legacy_status = a.get("status") or "in_progress"
        if legacy_status == "in_progress":
            if exams_service.phase(exam) == "open" and self.now < deadline:
                self.report.count("exam_attempts", "toujours en cours (reprenables)")
                return
            # Copie jamais remise : elle l'est à l'échéance, et corrigée par le moteur de la v2.
            await attempts_service.finalize(self.db, attempt, reason="timeout")
            attempt.submitted_at = min(deadline, self.now)
            self.report.anomaly(
                "exam_attempts",
                a["id"],
                "Jamais remise en v1 : remise d'office à l'échéance et "
                "corrigée automatiquement (rédactions soumises à l'enseignant).",
            )
            return

        # Copie remise en v1 : les notes existantes sont conservées et historisées.
        graded_at = None
        for qid, (answer, row) in answers.items():
            key = version.answer_key[qid]
            max_points = Decimal(str(key["points"]))
            points = _decimal(row.get("points_awarded"))
            source = "manual" if row.get("graded_by") else "auto"
            if points is None:
                computed = grading.grade(key, answer.response)
                points, source = computed.points, "auto"
            if points is not None and points > max_points:
                self.report.anomaly(
                    "user_answers",
                    row["id"],
                    f"Note {points} supérieure au barème {max_points} : ramenée au maximum.",
                )
                points = max_points
            answer.points = grading.q2(points) if points is not None else None
            answer.needs_review = points is None
            answer.grade_source = source if points is not None else None
            answer.feedback = row.get("feedback") or None
            when = self.dt(row.get("graded_at")) or ended or started
            graded_at = max(graded_at, when) if graded_at else when
            self.db.add(
                AnswerGrade(
                    answer_id=answer.id,
                    source=source,
                    points=answer.points,
                    max_points=max_points,
                    feedback=answer.feedback,
                    grader_id=self.get("users", row.get("graded_by")),
                    details={"legacy": True},
                    created_at=when,
                )
            )
        for i in items:  # questions laissées sans réponse : 0, comme en v1
            if i["question_id"] not in answers:
                self.db.add(
                    Answer(
                        id=new_id(),
                        attempt_id=attempt.id,
                        question_id=uuid.UUID(i["question_id"]),
                        response={},
                        client_revision=0,
                        flagged=False,
                        points=Decimal("0.00"),
                        needs_review=False,
                        grade_source="auto",
                    )
                )
        await self.db.flush()
        attempt.submitted_at = ended or min(deadline, self.now)
        attempt.submit_reason = "user"
        if result:
            attempt.teacher_comment = (
                result.get("feedback") or result.get("teacher_notes") or ""
            ).strip() or None
        await attempts_service.recompute(self.db, attempt)
        if attempt.status == "graded":
            # En v1, l'étudiant voyait sa note dès la correction : elle reste visible en v2.
            attempt.status = "published"
            attempt.graded_at = graded_at
            exam.results_published_at = exam.results_published_at or graded_at or self.now
        legacy_score = _decimal(a.get("score"))
        if legacy_score is not None and attempt.max_points:
            pct = Decimal(attempt.score_points) / Decimal(attempt.max_points) * 100
            if abs(pct - legacy_score) > Decimal("0.5"):
                self.report.anomaly(
                    "exam_attempts",
                    a["id"],
                    f"Score v1 {legacy_score} % ≠ score recalculé "
                    f"{pct.quantize(Decimal('0.1'))} % (la v2 fait foi : somme des notes par question).",
                )

    def _response(self, item: dict, row: dict) -> dict:
        if item["type"] in ("single_choice", "multiple_choice", "true_false"):
            valid = {o["id"] for o in item.get("options", [])}
            ids = [self.option_map.get(i) for i in _ids(row.get("selected_options"))]
            ids = [i for i in dict.fromkeys(ids) if i in valid]
            if item["type"] != "multiple_choice":
                ids = ids[:1]
            return {"option_ids": ids}
        text = row.get("answer_text") or ""
        if item["type"] == "numeric":
            return {"value": text[:60]}
        return {"text": text[: 500 if item["type"] == "short_answer" else 50_000]}

    # ------------------------------------------------------------ divers

    async def notifications(self) -> None:
        for n in self.data["notifications"]:
            if self.get("notifications", n["id"]):
                continue
            user_id = self.get("users", n.get("user_id"))
            if not user_id:
                self.report.anomaly("notifications", n["id"], "Destinataire introuvable : ignorée.")
                continue
            created = self.dt(n.get("created_at")) or self.now
            note = Notification(
                id=new_id(),
                organization_id=self.org.id,
                user_id=user_id,
                kind=f"legacy.{n.get('type') or 'info'}",
                title=(n.get("title") or "Notification")[:200],
                body=n.get("message"),
                read_at=created if n.get("is_read") else None,
                created_at=created,
            )
            self.db.add(note)
            self.remember("notifications", n["id"], note.id)
            self.report.count("notifications", "migrées")

    async def activity(self) -> None:
        for log in self.data["activity_logs"]:
            if self.get("activity_logs", log["id"]):
                continue
            entry = AuditLog(
                id=new_id(),
                organization_id=self.org.id,
                actor_id=self.get("users", log.get("user_id")),
                action=f"legacy.{log.get('action') or 'action'}"[:80],
                entity_type=log.get("entity_type"),
                ip=log.get("ip_address"),
                created_at=self.dt(log.get("created_at")) or self.now,
                data={"legacy_entity_id": log.get("entity_id"), "description": log.get("description")},
            )
            self.db.add(entry)
            self.remember("activity_logs", log["id"], entry.id)
            self.report.count("activity_logs", "migrées")

    async def proctoring(self) -> None:
        """Incidents de surveillance v1 → incidents v2 à revoir, avec leur description d'origine.

        Seuls ceux encore dans le délai de conservation sont repris : les autres seraient effacés par la
        purge suivante. Ils restent dans la base v1, qui n'est jamais modifiée.
        """
        days = int((self.org.settings or {}).get(
            "proctoring_retention_days", proctoring_service.DEFAULT_RETENTION_DAYS))
        horizon = self.now - timedelta(days=days)
        for i in self.data["proctoring_incidents"]:
            if self.get("proctoring_incidents", i["id"]):
                continue
            attempt_id = self.get("exam_attempts", i.get("attempt_id"))
            attempt = await self.db.get(Attempt, attempt_id) if attempt_id else None
            if not attempt:
                self.report.anomaly("proctoring_incidents", i["id"], "Copie introuvable : non repris.")
                continue
            raw = (i.get("incident_type") or "").strip().lower()
            kind = LEGACY_INCIDENT_TYPES.get(raw)
            if not kind:
                self.report.anomaly(
                    "proctoring_incidents", i["id"], f"Type « {raw} » sans équivalent v2 : laissé dans la v1."
                )
                continue
            exam = await self.db.get(Exam, attempt.exam_id)
            if exam.results_published_at and exam.results_published_at < horizon:
                self.report.count("proctoring_incidents", "hors délai de conservation, laissés dans la v1")
                continue
            at = self.dt(i.get("timestamp")) or self.dt(i.get("created_at")) or self.now
            summary = ["Signalement repris de l'application v1."]
            if i.get("description"):
                summary.append(str(i["description"]).strip())
            if i.get("notes"):
                summary.append(f"Notes de revue (v1) : {str(i['notes']).strip()}")
            if i.get("image_path"):
                summary.append("Une capture existe dans la v1 ; elle n'est pas reprise.")
            incident = Incident(
                id=new_id(),
                organization_id=self.org.id,
                attempt_id=attempt.id,
                type=kind,
                severity=i.get("severity") if i.get("severity") in ("low", "medium", "high") else "low",
                confidence=Decimal("1"),
                first_at=at,
                last_at=at,
                total_seconds=0,
                event_count=1,
                # « reviewed » en v1 ne dit pas ce qui a été décidé : la décision reste à prendre.
                status={"reviewed": "under_review", "dismissed": "dismissed"}.get(i.get("status"), "open"),
                summary="\n".join(summary)[:5000],
            )
            self.db.add(incident)
            self.db.add(
                ProctoringEvent(
                    organization_id=self.org.id,
                    attempt_id=attempt.id,
                    client_id=new_id(),
                    type=kind,
                    source=proctoring_service.SOURCE[kind],
                    started_at=at,
                    ended_at=at,
                    confidence=Decimal("1"),
                    metrics={"legacy": True},
                    incident_id=incident.id,
                )
            )
            self.remember("proctoring_incidents", i["id"], incident.id)
            self.report.count("proctoring_incidents", "migrés")

    def not_migrated(self) -> None:
        faces = len(self.data["face_descriptors"])
        if faces:
            self.report.notes.append(
                f"{faces} empreinte(s) faciale(s) non migrée(s) : donnée biométrique sans "
                "base légale claire (RGPD, minimisation)."
            )
        self.report.notes.append(
            "Aucun compte ne reçoit automatiquement le rôle d'administrateur de la plateforme : "
            "les administrateurs de la v1 deviennent administrateurs de l'établissement."
        )


async def migrate(
    db: AsyncSession,
    data: dict[str, list[dict]],
    *,
    org_name: str,
    org_slug: str,
    timezone: str = "Europe/Paris",
    dry_run: bool = False,
) -> Report:
    """Migre `data` (tables v1 sous forme de listes de dictionnaires) dans l'établissement `org_slug`.
    L'appelant gère la transaction : il valide, ou annule en cas d'erreur ou de simulation."""
    report = Report(organization=org_name, dry_run=dry_run)
    org = await db.scalar(select(Organization).where(Organization.slug == org_slug))
    if not org:
        org = Organization(id=new_id(), name=org_name, slug=org_slug, settings={"origin": "examsafe-v1"})
        db.add(org)
        await db.flush()
        report.notes.append(f"Établissement « {org_name} » créé pour recevoir les données de la v1.")
    for table in ("users", "exams", "questions", "exam_attempts", "user_answers", "notifications"):
        report.count(table, "dans la v1", len(data.get(table, [])))
    await Migrator(db, {t: data.get(t, []) for t in _all_tables()}, org, timezone, report).run()
    await db.flush()
    return report


def _all_tables() -> list[str]:
    from app.modules.legacy.source import TABLES

    return TABLES
