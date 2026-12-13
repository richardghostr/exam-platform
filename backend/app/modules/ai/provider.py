"""Fournisseurs de modèles de langage, interchangeables derrière une seule interface.

Une seule opération : produire un objet **validé par un schéma Pydantic** à partir d'une consigne
système et d'un contenu. Tout le reste (prompts, garde-fous, traçabilité) vit dans les tâches.

- `disabled` (par défaut) : aucune fonction essentielle d'ExamSafe ne dépend de l'IA ;
- `anthropic` : API Claude via le SDK officiel ;
- `ollama` : modèle exécuté sur un serveur de l'établissement (aucune donnée ne sort).
"""

import json
from dataclasses import dataclass
from typing import Protocol

import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.core.errors import AppError


class AIUnavailable(AppError):
    status = 503
    code = "ai_unavailable"


class AIFailed(AppError):
    status = 502
    code = "ai_failed"


@dataclass
class Usage:
    provider: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0


class LLMProvider(Protocol):
    name: str

    async def generate[T: BaseModel](
        self, *, system: str, user: str, schema: type[T], max_tokens: int
    ) -> tuple[T, Usage]: ...


class AnthropicProvider:
    name = "anthropic"

    def __init__(self) -> None:
        import anthropic  # import local : la dépendance n'est chargée que si ce fournisseur est choisi

        s = get_settings()
        key = s.anthropic_api_key.get_secret_value() or None
        self.model = s.anthropic_model
        self._anthropic = anthropic
        self.client = anthropic.AsyncAnthropic(api_key=key, timeout=s.ai_timeout_seconds, max_retries=2)

    async def generate[T: BaseModel](
        self, *, system: str, user: str, schema: type[T], max_tokens: int
    ) -> tuple[T, Usage]:
        a = self._anthropic
        try:
            response = await self.client.beta.messages.parse(
                model=self.model,
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": user}],
                output_format=schema,
                output_config={"effort": "medium"},
                # Un refus des filtres de sécurité est rejoué sur le modèle de repli recommandé.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
        except a.AuthenticationError as e:
            raise AIUnavailable("Le fournisseur d'IA refuse la clé configurée.") from e
        except a.RateLimitError as e:
            raise AIFailed("Le fournisseur d'IA est saturé. Réessayez dans quelques minutes.") from e
        except a.APIStatusError as e:
            raise AIFailed(f"Le fournisseur d'IA a renvoyé une erreur ({e.status_code}).") from e
        except a.APIConnectionError as e:
            raise AIFailed("Le fournisseur d'IA est injoignable.") from e
        usage = Usage(
            self.name, response.model, response.usage.input_tokens or 0, response.usage.output_tokens or 0
        )
        if response.stop_reason == "refusal":
            raise AIFailed("L'IA a refusé de traiter cette demande.", extra={"usage": usage.__dict__})
        if response.stop_reason == "max_tokens" or response.parsed_output is None:
            raise AIFailed("La réponse de l'IA est incomplète.", extra={"usage": usage.__dict__})
        return response.parsed_output, usage


class OllamaProvider:
    name = "ollama"

    def __init__(self) -> None:
        s = get_settings()
        self.url = s.ollama_url.rstrip("/")
        self.model = s.ollama_model
        self.timeout = s.ai_timeout_seconds

    async def generate[T: BaseModel](
        self, *, system: str, user: str, schema: type[T], max_tokens: int
    ) -> tuple[T, Usage]:
        body = {
            "model": self.model,
            "stream": False,
            "format": schema.model_json_schema(),  # sortie structurée contrainte par le schéma
            "options": {"num_predict": max_tokens, "temperature": 0},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as client:
                r = await client.post(f"{self.url}/api/chat", json=body)
                r.raise_for_status()
                data = r.json()
        except httpx.HTTPError as e:
            raise AIFailed("Le serveur d'IA local est injoignable ou en erreur.") from e
        usage = Usage(self.name, self.model, data.get("prompt_eval_count", 0), data.get("eval_count", 0))
        try:
            return schema.model_validate(json.loads(data["message"]["content"])), usage
        except (KeyError, ValueError, ValidationError) as e:
            raise AIFailed("La réponse du modèle local ne respecte pas le format attendu.") from e


_provider: LLMProvider | None = None


def get_provider() -> LLMProvider:
    """Fournisseur configuré. Lève AIUnavailable si l'IA est désactivée sur ce serveur."""
    global _provider
    name = get_settings().ai_provider
    if name == "disabled":
        raise AIUnavailable("L'IA n'est pas configurée sur ce serveur.")
    if _provider is None or _provider.name != name:
        _provider = AnthropicProvider() if name == "anthropic" else OllamaProvider()
    return _provider


def configured() -> str | None:
    name = get_settings().ai_provider
    return None if name == "disabled" else name
