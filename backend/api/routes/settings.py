"""Runtime inference settings routes (masked public API + internal service endpoint)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from database import get_db
from security import require_internal_key
from services.settings_service import (
    get_inference_settings,
    save_inference_settings,
    test_inference_connection,
)

router = APIRouter(prefix="/settings", tags=["settings"])


class InferenceSettingsUpdate(BaseModel):
    provider_preset: str = "custom"
    base_url: str
    model: str
    api_key: Optional[str] = None
    clear_api_key: bool = False
    vision_enabled: bool = True
    sentry_enabled_override: bool = False
    sentry_base_url: Optional[str] = ""
    sentry_model: Optional[str] = ""
    sentry_api_key: Optional[str] = None
    clear_sentry_api_key: bool = False
    reasoning_effort: str = ""

    model_config = ConfigDict(extra="ignore")


class InferenceTestRequest(BaseModel):
    base_url: str
    api_key: Optional[str] = None
    use_stored_key: bool = True

    model_config = ConfigDict(extra="ignore")


@router.get("/inference")
def read_inference_settings(db: Session = Depends(get_db)):
    return get_inference_settings(db, include_secrets=False)


@router.put("/inference")
def update_inference_settings(
    payload: InferenceSettingsUpdate,
    db: Session = Depends(get_db),
):
    try:
        return save_inference_settings(db, payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/inference/test")
def probe_inference_settings(
    payload: InferenceTestRequest,
    db: Session = Depends(get_db),
):
    api_key = payload.api_key
    if not api_key and payload.use_stored_key:
        stored = get_inference_settings(db, include_secrets=True)
        if stored.get("base_url", "").rstrip("/") == payload.base_url.strip().rstrip("/"):
            api_key = stored.get("api_key")
        elif stored.get("sentry_base_url", "").rstrip("/") == payload.base_url.strip().rstrip("/"):
            api_key = stored.get("sentry_api_key")
    try:
        return test_inference_connection(payload.base_url, api_key=api_key)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/inference/internal", dependencies=[Depends(require_internal_key)])
def read_internal_inference_settings(db: Session = Depends(get_db)):
    return get_inference_settings(db, include_secrets=True)
