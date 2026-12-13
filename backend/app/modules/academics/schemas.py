import uuid
from typing import Literal

from pydantic import BaseModel, Field


class SubjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    code: str | None = Field(default=None, max_length=30)


class SubjectOut(SubjectIn):
    id: uuid.UUID


class ClassIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    academic_year: str = Field(pattern=r"^\d{4}-\d{4}$")


class ClassOut(BaseModel):
    id: uuid.UUID
    name: str
    academic_year: str
    archived: bool
    student_count: int
    teacher_names: list[str]


class ClassMemberOut(BaseModel):
    user_id: uuid.UUID
    first_name: str
    last_name: str
    email: str
    role: Literal["student", "teacher"]
    student_number: str | None


class ClassMembersIn(BaseModel):
    user_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    role: Literal["student", "teacher"] = "student"


class ImportIn(BaseModel):
    csv: str = Field(min_length=1, max_length=1_000_000)


class ImportLineError(BaseModel):
    line: int
    message: str


class ImportReport(BaseModel):
    created: int
    already_members: int
    class_links: int
    errors: list[ImportLineError]
