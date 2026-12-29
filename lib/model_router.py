"""Centralized LLM router for SPLTNEWS (Project Prism).

All model selection and Google AI Studio client initialization lives here so
business logic never hardcodes model strings or API keys.
"""

from __future__ import annotations

import os
from typing import Any, Optional

from google import genai
from google.genai import types

DEFAULT_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")


class ModelRouter:
    """Routes LLM generation requests through Google AI Studio."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        default_model: Optional[str] = None,
    ) -> None:
        self.api_key = api_key or os.getenv("GEMINI_API_KEY")
        if not self.api_key:
            raise EnvironmentError(
                "GEMINI_API_KEY is not set. Export it in your environment or GitHub Secrets."
            )
        self.default_model = default_model or DEFAULT_MODEL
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
        """Generate text (or structured JSON) from the configured Gemini model."""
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

        response = self.client.models.generate_content(
            model=target_model,
            contents=prompt,
            config=types.GenerateContentConfig(**config_kwargs),
        )
        return response.text or ""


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
