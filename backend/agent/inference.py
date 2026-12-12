"""Inference health probe using active runtime settings."""

from __future__ import annotations

from typing import Any, Dict

import httpx

from llm import resolve_inference_config


def check_inference() -> Dict[str, Any]:
    cfg = resolve_inference_config(force_refresh=True)
    base_url = cfg.get("base_url") or ""
    api_key = cfg.get("api_key") or ""
    local_model = cfg.get("model") or ""

    if not base_url:
        return {
            "status": "disconnected",
            "service": "maestro-d-agent",
            "error": "INFERENCE_BASE_URL not set",
        }

    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}

    try:
        with httpx.Client(timeout=5.0, follow_redirects=False) as client:
            response = client.get(f"{base_url.rstrip('/')}/models", headers=headers)
            response.raise_for_status()
            data = response.json()

            models_list = data if isinstance(data, list) else data.get("data", [])
            models_count = len(models_list)

            model_loaded = False
            if local_model:
                model_loaded = any(local_model in str(m.get("id", "")) for m in models_list)

            return {
                "status": "connected",
                "service": "maestro-d-agent",
                "inference_base_url": base_url,
                "local_model": local_model,
                "models_count": models_count,
                "model_loaded": model_loaded,
            }
    except Exception as exc:
        return {
            "status": "disconnected",
            "service": "maestro-d-agent",
            "inference_base_url": base_url,
            "local_model": local_model,
            "models_count": 0,
            "model_loaded": False,
            "error": str(exc),
        }
