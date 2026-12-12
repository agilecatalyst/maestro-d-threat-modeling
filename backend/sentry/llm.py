"""Dynamic OpenAI-compatible LLM client for Sentry (supports optional dedicated sparring model)."""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Optional

import httpx
from dotenv import load_dotenv
from langchain_openai import ChatOpenAI

load_dotenv()

logger = logging.getLogger(__name__)

_CACHE_TTL_SEC = 5.0
_cached_config: Optional[dict[str, Any]] = None
_cached_at: float = 0.0

_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>\s*", re.DOTALL | re.IGNORECASE)
_UNCLOSED_THINK_RE = re.compile(r"<think>.*$", re.DOTALL | re.IGNORECASE)


def strip_think_tags(text: str) -> str:
    """Remove <think>...</think> blocks so internal reasoning never leaks into chat replies."""
    if not text:
        return ""
    cleaned = _THINK_BLOCK_RE.sub("", text)
    if "<think>" in cleaned.lower():
        before = _UNCLOSED_THINK_RE.sub("", cleaned).strip()
        cleaned = before if before else re.sub(r"</?think>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def _env_fallback_config() -> dict[str, Any]:
    primary_url = os.getenv("INFERENCE_BASE_URL", "http://127.0.0.1:8080/v1").strip().rstrip("/")
    primary_key = os.getenv("INFERENCE_API_KEY", "").strip()
    primary_model = os.getenv("LOCAL_MODEL", "qwen4-35b-a3b-m4-64k").strip()
    sentry_url = os.getenv("SENTRY_INFERENCE_BASE_URL", "").strip().rstrip("/")
    sentry_key = os.getenv("SENTRY_INFERENCE_API_KEY", "").strip()
    sentry_model = os.getenv("SENTRY_LOCAL_MODEL", "").strip()
    return {
        "base_url": sentry_url or primary_url,
        "api_key": sentry_key or primary_key,
        "model": sentry_model or primary_model,
        "reasoning_effort": os.getenv("LLM_REASONING_EFFORT", "").strip().lower(),
    }


def resolve_sentry_inference_config(*, force_refresh: bool = False) -> dict[str, Any]:
    global _cached_config, _cached_at
    now = time.monotonic()
    if not force_refresh and _cached_config is not None and (now - _cached_at) < _CACHE_TTL_SEC:
        return dict(_cached_config)

    api_url = os.getenv("THREAT_API_URL", "http://api:8000").strip().rstrip("/")
    internal_key = os.getenv("INTERNAL_API_KEY", "").strip()
    if api_url:
        headers = {"X-Internal-Key": internal_key} if internal_key else {}
        try:
            with httpx.Client(timeout=2.5) as client:
                resp = client.get(f"{api_url}/settings/inference/internal", headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict) and data.get("base_url"):
                    use_override = bool(data.get("sentry_enabled_override"))
                    resolved = {
                        "base_url": (data.get("sentry_base_url") if use_override else "") or data["base_url"],
                        "api_key": (data.get("sentry_api_key") if use_override else "") or data.get("api_key", ""),
                        "model": (data.get("sentry_model") if use_override else "") or data["model"],
                        "reasoning_effort": data.get("reasoning_effort", ""),
                    }
                    _cached_config = resolved
                    _cached_at = now
                    return dict(resolved)
        except Exception as exc:
            logger.debug("Sentry using env inference config (API settings unreachable: %s)", exc)

    fallback = _env_fallback_config()
    _cached_config = fallback
    _cached_at = now
    return dict(fallback)


def get_chat_model() -> ChatOpenAI:
    cfg = resolve_sentry_inference_config()
    timeout = float(os.getenv("INFERENCE_REQUEST_TIMEOUT_SEC", "240"))
    max_tokens = int(os.getenv("SENTRY_MAX_TOKENS", "4096"))
    effort = str(cfg.get("reasoning_effort", "") or "").strip().lower()

    kwargs: dict[str, Any] = {
        "base_url": cfg["base_url"],
        "api_key": cfg.get("api_key") or "local-no-key",
        "model": cfg["model"],
        "request_timeout": timeout,
        "max_tokens": max_tokens,
    }
    if effort in ("low", "medium", "high"):
        kwargs["extra_body"] = {"reasoning_effort": effort}

    return ChatOpenAI(**kwargs)
