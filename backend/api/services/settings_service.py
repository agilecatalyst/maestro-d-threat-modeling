"""Runtime AI inference settings with SSRF validation and secret masking."""

from __future__ import annotations

import ipaddress
import os
import socket
import time
from typing import Any, Optional
from urllib.parse import urlparse

import httpx
from sqlalchemy.orm import Session

from models import AppSetting

INFERENCE_SETTINGS_KEY = "inference"

PROVIDER_PRESETS: dict[str, dict[str, str]] = {
    "llamacpp": {
        "label": "llama.cpp / Local Server",
        "base_url": "http://127.0.0.1:8080/v1",
        "hint": "Native llama-server (e.g. M4 Pro Metal on :8080)",
    },
    "lmstudio": {
        "label": "LM Studio",
        "base_url": "http://127.0.0.1:1234/v1",
        "hint": "LM Studio local OpenAI-compatible server",
    },
    "ollama": {
        "label": "Ollama",
        "base_url": "http://127.0.0.1:11434/v1",
        "hint": "Ollama OpenAI-compatible API",
    },
    "mlx": {
        "label": "MLX / oMLX",
        "base_url": "http://127.0.0.1:8002/v1",
        "hint": "Apple Silicon MLX / oMLX server",
    },
    "custom": {
        "label": "Custom OpenAI-compatible",
        "base_url": "",
        "hint": "Any local, LAN, or private OpenAI-compatible /v1 endpoint",
    },
}

_BLOCKED_HOSTNAMES = {
    "metadata.google.internal",
    "metadata.goog",
    "metadata",
    "instance-data",
}

_VALID_REASONING_EFFORTS = {"", "low", "medium", "high"}


def _check_ip_allowed(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> None:
    if ip.is_link_local:
        raise ValueError("Link-local and cloud metadata addresses are blocked (SSRF protection).")
    if ip.is_unspecified:
        raise ValueError("Unspecified bind addresses (0.0.0.0 / ::) are not valid inference targets.")
    if ip.is_multicast:
        raise ValueError("Multicast addresses are not valid inference targets.")


def validate_inference_url(raw_url: str) -> str:
    """Validate an OpenAI-compatible base URL against basic SSRF vectors (OWASP A10)."""
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Inference base URL is required.")
    if len(url) > 512:
        raise ValueError("Inference base URL is too long.")

    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http:// and https:// inference URLs are allowed.")
    if parsed.username or parsed.password:
        raise ValueError("Embedded credentials in inference URL are not allowed; use the API key field.")

    host = (parsed.hostname or "").strip().lower()
    if not host:
        raise ValueError("Inference URL must include a valid hostname.")
    if host in _BLOCKED_HOSTNAMES or host.endswith(".metadata.google.internal"):
        raise ValueError("Cloud metadata hostnames are blocked (SSRF protection).")

    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None

    if ip is not None:
        _check_ip_allowed(ip)
    else:
        # Resolve DNS when possible to block DNS-to-metadata rebinding (allow unresolved Docker hostnames).
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
            for info in infos:
                resolved_ip = ipaddress.ip_address(info[4][0])
                _check_ip_allowed(resolved_ip)
        except socket.gaierror:
            pass

    return url.rstrip("/")


def _env_defaults() -> dict[str, Any]:
    base_url = os.getenv("INFERENCE_BASE_URL", "http://127.0.0.1:8080/v1").strip().rstrip("/")
    model = os.getenv("LOCAL_MODEL", "qwen4-35b-a3b-m4-64k").strip()
    api_key = os.getenv("INFERENCE_API_KEY", "").strip()
    vision_enabled = os.getenv("VISION_ENABLED", "true").lower() in ("1", "true", "yes")
    sentry_base_url = os.getenv("SENTRY_INFERENCE_BASE_URL", "").strip().rstrip("/")
    sentry_model = os.getenv("SENTRY_LOCAL_MODEL", "").strip()
    sentry_api_key = os.getenv("SENTRY_INFERENCE_API_KEY", "").strip()
    reasoning_effort = os.getenv("LLM_REASONING_EFFORT", "").strip().lower()
    if reasoning_effort not in _VALID_REASONING_EFFORTS:
        reasoning_effort = ""

    preset = "custom"
    for key, meta in PROVIDER_PRESETS.items():
        if meta["base_url"] and meta["base_url"].rstrip("/") == base_url:
            preset = key
            break

    return {
        "provider_preset": preset,
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "vision_enabled": vision_enabled,
        "sentry_enabled_override": bool(sentry_base_url or sentry_model),
        "sentry_base_url": sentry_base_url,
        "sentry_model": sentry_model,
        "sentry_api_key": sentry_api_key,
        "reasoning_effort": reasoning_effort,
        "source": "env",
    }


def _mask_settings(config: dict[str, Any]) -> dict[str, Any]:
    return {
        "provider_preset": config.get("provider_preset", "custom"),
        "base_url": config.get("base_url", ""),
        "model": config.get("model", ""),
        "has_api_key": bool(config.get("api_key")),
        "vision_enabled": bool(config.get("vision_enabled", True)),
        "sentry_enabled_override": bool(config.get("sentry_enabled_override", False)),
        "sentry_base_url": config.get("sentry_base_url", ""),
        "sentry_model": config.get("sentry_model", ""),
        "has_sentry_api_key": bool(config.get("sentry_api_key")),
        "reasoning_effort": config.get("reasoning_effort", ""),
        "source": config.get("source", "env"),
        "presets": PROVIDER_PRESETS,
    }


def get_inference_settings(db: Session, *, include_secrets: bool = False) -> dict[str, Any]:
    config = _env_defaults()
    row = db.get(AppSetting, INFERENCE_SETTINGS_KEY)
    if row and isinstance(row.value, dict):
        config.update(row.value)
        config["source"] = "database"
    if include_secrets:
        return config
    return _mask_settings(config)


def save_inference_settings(db: Session, payload: dict[str, Any]) -> dict[str, Any]:
    current = get_inference_settings(db, include_secrets=True)

    base_url = validate_inference_url(str(payload.get("base_url", "")))
    model = str(payload.get("model", "")).strip()
    if not model:
        raise ValueError("Model name is required.")

    preset = str(payload.get("provider_preset", "custom")).strip().lower()
    if preset not in PROVIDER_PRESETS:
        preset = "custom"

    reasoning_effort = str(payload.get("reasoning_effort", "")).strip().lower()
    if reasoning_effort not in _VALID_REASONING_EFFORTS:
        raise ValueError("reasoning_effort must be empty, 'low', 'medium', or 'high'.")

    clear_api_key = bool(payload.get("clear_api_key", False))
    incoming_key = payload.get("api_key")
    if clear_api_key:
        api_key = ""
    elif incoming_key is not None and str(incoming_key).strip():
        api_key = str(incoming_key).strip()
    else:
        api_key = str(current.get("api_key", ""))

    sentry_override = bool(payload.get("sentry_enabled_override", False))
    sentry_base_url = str(payload.get("sentry_base_url", "") or "").strip()
    sentry_model = str(payload.get("sentry_model", "") or "").strip()
    if sentry_override and sentry_base_url:
        sentry_base_url = validate_inference_url(sentry_base_url)
    elif not sentry_override:
        sentry_base_url = ""
        sentry_model = ""

    clear_sentry_key = bool(payload.get("clear_sentry_api_key", False))
    incoming_sentry_key = payload.get("sentry_api_key")
    if clear_sentry_key or not sentry_override:
        sentry_api_key = ""
    elif incoming_sentry_key is not None and str(incoming_sentry_key).strip():
        sentry_api_key = str(incoming_sentry_key).strip()
    else:
        sentry_api_key = str(current.get("sentry_api_key", ""))

    stored = {
        "provider_preset": preset,
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "vision_enabled": bool(payload.get("vision_enabled", True)),
        "sentry_enabled_override": sentry_override,
        "sentry_base_url": sentry_base_url,
        "sentry_model": sentry_model,
        "sentry_api_key": sentry_api_key,
        "reasoning_effort": reasoning_effort,
    }

    row = db.get(AppSetting, INFERENCE_SETTINGS_KEY)
    if row is None:
        row = AppSetting(key=INFERENCE_SETTINGS_KEY, value=stored)
        db.add(row)
    else:
        row.value = stored
    db.commit()

    stored["source"] = "database"
    return _mask_settings(stored)


def test_inference_connection(
    base_url: str,
    api_key: Optional[str] = None,
    *,
    timeout: float = 5.0,
) -> dict[str, Any]:
    validated = validate_inference_url(base_url)
    headers: dict[str, str] = {}
    if api_key and api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"

    started = time.perf_counter()
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            response = client.get(f"{validated}/models", headers=headers)
        latency_ms = int((time.perf_counter() - started) * 1000)
    except httpx.RequestError as exc:
        return {
            "ok": False,
            "reachable": False,
            "base_url": validated,
            "latency_ms": None,
            "models": [],
            "error": str(exc),
        }

    if response.status_code != 200:
        return {
            "ok": False,
            "reachable": True,
            "base_url": validated,
            "latency_ms": latency_ms,
            "models": [],
            "error": f"Endpoint returned HTTP {response.status_code}",
        }

    models: list[str] = []
    try:
        data = response.json()
        for entry in data.get("data", []):
            if isinstance(entry, dict) and entry.get("id"):
                models.append(str(entry["id"]))
    except ValueError:
        pass

    return {
        "ok": True,
        "reachable": True,
        "base_url": validated,
        "latency_ms": latency_ms,
        "models": models,
        "error": None,
    }
