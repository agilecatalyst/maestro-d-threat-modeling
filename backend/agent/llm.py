"""Dynamic OpenAI-compatible LLM client with runtime settings + thinking-model hygiene."""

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
    """Strip <think>...</think> reasoning blocks emitted by local thinking models."""
    if not text:
        return ""
    cleaned = _THINK_BLOCK_RE.sub("", text)
    if "<think>" in cleaned.lower():
        # If the model ran out of tokens mid-<think>, drop only if text exists before it.
        before = _UNCLOSED_THINK_RE.sub("", cleaned).strip()
        if before:
            cleaned = before
        else:
            cleaned = re.sub(r"</?think>", "", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()


def extract_response_text(content: Any) -> str:
    """Normalize LangChain response content (str or multimodal blocks) and strip <think>."""
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict) and block.get("type") == "text":
                parts.append(str(block.get("text", "")))
            elif isinstance(block, str):
                parts.append(block)
            else:
                parts.append(str(block))
        raw = "\n".join(parts)
    else:
        raw = str(content or "")
    return strip_think_tags(raw)


def _env_fallback_config() -> dict[str, Any]:
    return {
        "base_url": os.getenv("INFERENCE_BASE_URL", "http://127.0.0.1:8080/v1").strip().rstrip("/"),
        "api_key": os.getenv("INFERENCE_API_KEY", "").strip(),
        "model": os.getenv("LOCAL_MODEL", "qwen4-35b-a3b-m4-64k").strip(),
        "vision_enabled": os.getenv("VISION_ENABLED", "true").lower() in ("1", "true", "yes"),
        "reasoning_effort": os.getenv("LLM_REASONING_EFFORT", "").strip().lower(),
    }


def resolve_inference_config(*, force_refresh: bool = False) -> dict[str, Any]:
    """Read live runtime inference settings from the API (with short cache + env fallback)."""
    global _cached_config, _cached_at
    now = time.monotonic()
    if not force_refresh and _cached_config is not None and (now - _cached_at) < _CACHE_TTL_SEC:
        return dict(_cached_config)

    api_url = os.getenv("THREAT_API_URL", "").strip().rstrip("/")
    internal_key = os.getenv("INTERNAL_API_KEY", "").strip()
    if api_url:
        headers = {"X-Internal-Key": internal_key} if internal_key else {}
        try:
            with httpx.Client(timeout=2.5) as client:
                resp = client.get(f"{api_url}/settings/inference/internal", headers=headers)
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict) and data.get("base_url"):
                    _cached_config = data
                    _cached_at = now
                    return dict(data)
        except Exception as exc:
            logger.debug("Using env inference config (API settings unreachable: %s)", exc)

    fallback = _env_fallback_config()
    _cached_config = fallback
    _cached_at = now
    return dict(fallback)


def is_vision_enabled() -> bool:
    return bool(resolve_inference_config().get("vision_enabled", True))


def get_chat_model(*, max_tokens: Optional[int] = None, reasoning_effort: Optional[str] = None) -> ChatOpenAI:
    cfg = resolve_inference_config()
    timeout = float(os.getenv("INFERENCE_REQUEST_TIMEOUT_SEC", "240"))
    resolved_max_tokens = max_tokens or int(os.getenv("LLM_MAX_TOKENS", "4096"))
    effort = (reasoning_effort if reasoning_effort is not None else cfg.get("reasoning_effort", "")).strip().lower()

    kwargs: dict[str, Any] = {
        "base_url": cfg["base_url"],
        "api_key": cfg.get("api_key") or "local-no-key",
        "model": cfg["model"],
        "request_timeout": timeout,
        "max_tokens": resolved_max_tokens,
    }
    if effort in ("low", "medium", "high"):
        kwargs["extra_body"] = {"reasoning_effort": effort}

    return ChatOpenAI(**kwargs)
