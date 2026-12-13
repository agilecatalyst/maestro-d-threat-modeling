import logging
import os
from typing import List

import httpx
from langchain_core.tools import tool

from models import ThreatRecord

logger = logging.getLogger(__name__)

THREAT_API_URL = os.getenv("THREAT_API_URL", "http://api:8000")
INTERNAL_API_KEY = os.getenv("INTERNAL_API_KEY", "")


def _request_headers() -> dict:
    headers = {}
    if INTERNAL_API_KEY:
        headers["X-Internal-Key"] = INTERNAL_API_KEY
    return headers


def _patch_threats(threat_model_id: str, op: str, threats: List[dict]) -> str:
    url = f"{THREAT_API_URL}/threat-designer/{threat_model_id}/threats"
    payload = {"op": op, "threats": threats}
    try:
        response = httpx.patch(url, json=payload, headers=_request_headers(), timeout=30.0)
        response.raise_for_status()
        data = response.json()
        rows = data.get("threats") or []
        codes = ", ".join(r.get("code", "?") for r in rows[-len(threats):]) if op == "add" else ""
        suffix = f" (assigned: {codes})" if codes else ""
        return f"{op} succeeded; catalog now has {len(rows)} threats{suffix}."
    except httpx.HTTPError as exc:
        logger.warning("Threat API %s failed: %s", op, exc)
        return f"Failed to {op} threats: {exc}"


def build_tools(threat_model_id: str):
    @tool
    def add_threats(threats: List[ThreatRecord]) -> str:
        """Add new threats to the threat catalog."""
        rows = [row.model_dump() for row in threats]
        return _patch_threats(threat_model_id, "add", rows)

    @tool
    def edit_threats(threats: List[ThreatRecord]) -> str:
        """Update existing threats matched by code (e.g. TM-01) or name."""
        rows = [row.model_dump() for row in threats]
        return _patch_threats(threat_model_id, "update", rows)

    @tool
    def delete_threats(threats: List[ThreatRecord]) -> str:
        """Delete threats from the catalog matched by code (e.g. TM-01) or name."""
        rows = [row.model_dump() for row in threats]
        return _patch_threats(threat_model_id, "delete", rows)

    return [add_threats, edit_threats, delete_threats]
