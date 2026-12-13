import logging
import time
import uuid

from fastapi import APIRouter, FastAPI, Request
from sqlalchemy import text

from app.core.config import get_settings
from app.core.db import engine
from app.core.errors import install_error_handlers, problem
from app.core.logging import configure_logging
from app.core.redis import get_redis
from app.modules.academics.router import router as academics_router
from app.modules.ai.router import router as ai_router
from app.modules.analytics.router import router as analytics_router
from app.modules.attempts.router import router as attempts_router
from app.modules.exams.router import router as exams_router
from app.modules.iam.router import router as auth_router
from app.modules.lockdown.router import router as lockdown_router
from app.modules.organizations.router import org_router, platform_router
from app.modules.proctoring.router import router as proctoring_router
from app.modules.questions.router import router as questions_router

settings = get_settings()
configure_logging()
log = logging.getLogger("examsafe.http")

app = FastAPI(
    title="ExamSafe API",
    version="2.0.0a1",
    docs_url=None if settings.is_production else "/api/docs",
    openapi_url=None if settings.is_production else "/api/openapi.json",
    redoc_url=None,
)
install_error_handlers(app)

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
}


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
    start = time.perf_counter()
    response = await call_next(request)
    response.headers.update(SECURITY_HEADERS)
    response.headers["X-Request-ID"] = request_id
    if request.url.path.startswith("/api/v1"):
        response.headers.setdefault("Cache-Control", "no-store")
    log.info(
        "request",
        extra={
            "request_id": request_id,
            "path": request.url.path,
            "status": response.status_code,
            "duration_ms": round((time.perf_counter() - start) * 1000, 1),
        },
    )
    return response


api = APIRouter(prefix="/api/v1")
api.include_router(auth_router)
api.include_router(platform_router)
api.include_router(org_router)
api.include_router(academics_router)
api.include_router(questions_router)
api.include_router(exams_router)
api.include_router(attempts_router)
api.include_router(proctoring_router)
api.include_router(ai_router)
api.include_router(analytics_router)
api.include_router(lockdown_router)
app.include_router(api)


@app.get("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


@app.get("/ready", include_in_schema=False)
async def ready():
    """Prêt à servir : base et Redis joignables."""
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        await get_redis().ping()
    except Exception:  # noqa: BLE001
        log.exception("readiness check failed")
        return problem(503, "not_ready", "Dépendances indisponibles.")
    return {"status": "ready"}
