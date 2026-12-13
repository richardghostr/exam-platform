"""Lecture de la base MySQL de la v1, sans jamais y écrire.

La connexion ouvre une transaction `READ ONLY` : un instantané cohérent de toutes les tables, et toute
écriture accidentelle serait refusée par MySQL lui-même.
"""

from dataclasses import dataclass

TABLES = [
    "users",
    "subjects",
    "courses",
    "classes",
    "class_enrollments",
    "user_classes",
    "exams",
    "exam_classes",
    "exam_enrollments",
    "questions",
    "question_options",
    "exam_attempts",
    "user_answers",
    "question_answers",
    "exam_results",
    "notifications",
    "activity_logs",
    "proctoring_incidents",
    "face_descriptors",
]


@dataclass(frozen=True)
class MySQLSettings:
    host: str
    port: int
    user: str
    password: str
    database: str


def read_all(cfg: MySQLSettings) -> dict[str, list[dict]]:
    import pymysql  # import local : seule la migration en a besoin

    conn = pymysql.connect(
        host=cfg.host,
        port=cfg.port,
        user=cfg.user,
        password=cfg.password,
        database=cfg.database,
        charset="utf8mb4",
        cursorclass=pymysql.cursors.DictCursor,
        autocommit=False,
    )
    try:
        with conn.cursor() as cur:
            cur.execute("START TRANSACTION READ ONLY")
            cur.execute(
                "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()"
            )
            present = {row["t"] for row in cur.fetchall()}
            data: dict[str, list[dict]] = {}
            for table in TABLES:
                if table in present:
                    cur.execute(f"SELECT * FROM `{table}` ORDER BY id")  # noqa: S608 — nom issu de la liste fixe
                    data[table] = list(cur.fetchall())
                else:
                    data[table] = []
            conn.rollback()
        return data
    finally:
        conn.close()
