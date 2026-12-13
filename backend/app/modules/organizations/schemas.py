import re
import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

RoleLiteral = Literal["org_admin", "teacher", "student"]


class OrganizationIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=2, max_length=80)
    admin_email: EmailStr
    admin_first_name: str = Field(min_length=1, max_length=80)
    admin_last_name: str = Field(min_length=1, max_length=80)

    @field_validator("slug")
    @classmethod
    def _slug(cls, v: str) -> str:
        v = v.strip().lower()
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", v):
            raise ValueError("Uniquement lettres minuscules, chiffres et tirets.")
        return v


class OrganizationOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    status: str
    created_at: datetime
    member_counts: dict[str, int]


class MemberIn(BaseModel):
    email: EmailStr
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)
    role: RoleLiteral
    student_number: str | None = Field(default=None, max_length=64)


class MemberPatch(BaseModel):
    role: RoleLiteral | None = None
    status: Literal["active", "disabled"] | None = None
    first_name: str | None = Field(default=None, min_length=1, max_length=80)
    last_name: str | None = Field(default=None, min_length=1, max_length=80)
    student_number: str | None = Field(default=None, max_length=64)


class MemberOut(BaseModel):
    membership_id: uuid.UUID
    user_id: uuid.UUID
    email: str
    first_name: str
    last_name: str
    role: str
    status: str
    student_number: str | None
    last_login_at: datetime | None
    invitation_pending: bool
    created_at: datetime


class Page[T](BaseModel):
    items: list[T]
    total: int
    page: int
    page_size: int


class DayActivity(BaseModel):
    day: date  # jour en temps universel (UTC)
    started: int
    submitted: int


class OrgStats(BaseModel):
    members: dict[str, int]
    active_members_30d: int
    new_members_30d: int
    activity: list[DayActivity]  # 30 derniers jours, jours sans activité compris
    open_incidents: int  # incidents de surveillance ouverts ou en cours d'examen
