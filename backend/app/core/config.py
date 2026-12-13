"""Configuration chargée depuis l'environnement (jamais de secret dans le code)."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="EXAMSAFE_", extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    app_name: str = "ExamSafe"
    public_url: str = "http://localhost:3000"

    database_url: str = "postgresql+psycopg://examsafe:examsafe@db:5432/examsafe"
    redis_url: str = "redis://redis:6379/0"

    # Sessions
    session_cookie_name: str = "examsafe_session"
    csrf_cookie_name: str = "examsafe_csrf"
    session_idle_minutes: int = 60 * 12
    session_absolute_hours: int = 24 * 14
    cookie_secure: bool = False

    # Limitation de débit
    login_max_attempts: int = 8
    login_window_seconds: int = 15 * 60

    # E-mail
    smtp_host: str = "mailpit"
    smtp_port: int = 1025
    smtp_user: str = ""
    smtp_password: SecretStr = SecretStr("")
    mail_from: str = "ExamSafe <no-reply@examsafe.local>"

    # Stockage fichiers
    storage_dir: str = "/app/storage"

    # IA (optionnelle : aucune fonction essentielle n'en dépend)
    ai_provider: Literal["disabled", "anthropic", "ollama"] = "disabled"
    # Clé Anthropic : vide = le SDK cherche ANTHROPIC_API_KEY ou un profil `ant auth login`.
    anthropic_api_key: SecretStr = SecretStr("")
    anthropic_model: str = "claude-opus-5-5"
    ollama_url: str = "http://ollama:11434"
    ollama_model: str = "qwen3:14b"
    ai_timeout_seconds: float = Field(default=120, gt=0)
    ai_calls_per_hour: int = Field(default=60, ge=1)  # par utilisateur

    password_min_length: int = Field(default=10, ge=8)

    @property
    def is_production(self) -> bool:
        return self.env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
