"""Centralized LLM router for SPLTNEWS (Project Prism).

All model selection and Google AI Studio client initialization lives here so
business logic never hardcodes model strings or API keys.
"""

from __future__ import annotations

import logging
import os
import random
import re
import time
from typing import Any, Callable, Optional

from google import genai
from google.genai import errors, types

logger = logging.getLogger(__name__)

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
TRANSIENT_HTTP_CODES = frozenset({408, 429, 500, 502, 503, 504})


_RETRY_DELAY_RE = re.compile(
    r"(?:retry in|retryDelay['\"]?\s*[:=]\s*['\"]?)\s*(\d+(?:\.\d+)?)s",
    re.IGNORECASE,
)


def extract_retry_after_seconds(exc: BaseException) -> Optional[float]:
    """Parse explicit server-requested retry delay (e.g. Google AI Studio 429 'Please retry in 48.9s')."""
    code = getattr(exc, "code", None)
    text = str(exc)
    if code != 429 and "RESOURCE_EXHAUSTED" not in text and "429" not in text:
        return None
    match = _RETRY_DELAY_RE.search(text)
    if not match:
        return None
    try:
        parsed = float(match.group(1))
        return min(65.0, max(2.0, parsed + 1.5))
    except ValueError:
        return None


def is_transient_api_error(exc: BaseException) -> bool:
    """Return True for temporary overload / rate-limit / network errors."""
    if isinstance(exc, errors.ServerError):
        return True
    if isinstance(exc, errors.APIError):
        code = getattr(exc, "code", None)
        if code in TRANSIENT_HTTP_CODES:
            return True
    if isinstance(exc, (TimeoutError, ConnectionError)):
        return True
    return False


class ModelRouter:
    """Routes LLM generation requests through Google AI Studio with backoff."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        default_model: Optional[str] = None,
        *,
        max_attempts: int = 5,
        base_delay: float = 2.0,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self.api_key = api_key or os.getenv("GEMINI_API_KEY")
        if not self.api_key:
            raise EnvironmentError(
                "GEMINI_API_KEY is not set. Export it in your environment or GitHub Secrets."
            )
        self.default_model = default_model or DEFAULT_MODEL
        self.max_attempts = max(1, max_attempts)
        self.base_delay = base_delay
        self._sleep_fn = sleep_fn
        self.client = genai.Client(api_key=self.api_key)

    def generate(
        self,
        prompt: str,
        *,
        system_instruction: Optional[str] = None,
        model: Optional[str] = None,
        temperature: float = 0.2,
        max_output_tokens: Optional[int] = None,
        response_mime_type: Optional[str] = None,
        response_schema: Optional[Any] = None,
    ) -> str:
        """Generate text (or structured JSON) with exponential backoff on 429/503."""
        target_model = model or self.default_model
        config_kwargs: dict[str, Any] = {"temperature": temperature}

        if system_instruction:
            config_kwargs["system_instruction"] = system_instruction
        if max_output_tokens is not None:
            config_kwargs["max_output_tokens"] = max_output_tokens
        if response_mime_type:
            config_kwargs["response_mime_type"] = response_mime_type
        if response_schema is not None:
            config_kwargs["response_schema"] = response_schema

        gen_config = types.GenerateContentConfig(**config_kwargs)

        for attempt in range(1, self.max_attempts + 1):
            try:
                response = self.client.models.generate_content(
                    model=target_model,
                    contents=prompt,
                    config=gen_config,
                )
                return response.text or ""
            except Exception as exc:
                if attempt >= self.max_attempts or not is_transient_api_error(exc):
                    raise
                exp_delay = self.base_delay * (2 ** (attempt - 1)) + random.uniform(0.0, 0.5)
                hinted_delay = (
                    extract_retry_after_seconds(exc)
                    if self._sleep_fn is time.sleep
                    else None
                )
                delay = max(exp_delay, hinted_delay) if hinted_delay is not None else exp_delay
                logger.warning(
                    "Transient Gemini API error on attempt %d/%d (%s); retrying in %.2fs...",
                    attempt,
                    self.max_attempts,
                    exc,
                    delay,
                )
                self._sleep_fn(delay)

        return ""  # pragma: no cover


_router_instance: Optional[ModelRouter] = None


def get_router() -> ModelRouter:
    """Return a lazily initialized singleton ModelRouter."""
    global _router_instance
    if _router_instance is None:
        _router_instance = ModelRouter()
    return _router_instance


def generate_text(prompt: str, **kwargs: Any) -> str:
    """Convenience wrapper around ModelRouter.generate."""
    return get_router().generate(prompt, **kwargs)
