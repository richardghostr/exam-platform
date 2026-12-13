"""Registre de tous les modèles : importé par Alembic et par les tests."""

from app.core.db import Base
from app.modules.academics.models import ClassMember, SchoolClass, Subject
from app.modules.ai.models import AIJob
from app.modules.attempts.models import Answer, AnswerGrade, Attempt, Notification
from app.modules.audit.models import AuditLog
from app.modules.exams.models import Exam, ExamAssignment, ExamItem, ExamSection, ExamVersion
from app.modules.iam.models import AuthToken, Session, User
from app.modules.legacy.models import LegacyIdMap
from app.modules.lockdown.models import AttemptGrant, ExitCode
from app.modules.organizations.models import Membership, Organization
from app.modules.proctoring.models import Incident, IncidentDecision, ProctoringEvent
from app.modules.questions.models import Question, QuestionOption

__all__ = [
    "AIJob",
    "Answer",
    "AnswerGrade",
    "Attempt",
    "AttemptGrant",
    "AuditLog",
    "AuthToken",
    "Base",
    "ClassMember",
    "Exam",
    "ExamAssignment",
    "ExamItem",
    "ExamSection",
    "ExamVersion",
    "ExitCode",
    "Incident",
    "IncidentDecision",
    "LegacyIdMap",
    "Membership",
    "Notification",
    "Organization",
    "ProctoringEvent",
    "Question",
    "QuestionOption",
    "SchoolClass",
    "Session",
    "Subject",
    "User",
]
