"""Stage 2: Extract system assets and entities using Executive Summary + full Visual Inventory."""

from __future__ import annotations

import json
import logging
from typing import Optional

from langchain_core.messages import HumanMessage
from sqlalchemy import text

from asset_text_parser import parse_assets_list_from_text
from assets_schema import Assets, AssetsList
from db import SessionLocal, merge_job_detail
from llm import extract_response_text, get_chat_model

logger = logging.getLogger(__name__)


def run_assets(
    job_id: str,
    description: Optional[str] = None,
    application_type: Optional[str] = None,
):
    db = SessionLocal()
    try:
        row = db.execute(
            text("SELECT detail FROM job_status WHERE id = :id"),
            {"id": str(job_id)},
        ).fetchone()
        detail = json.loads(row[0]) if row and row[0] else {}
    finally:
        db.close()

    summary_text = detail.get("summary", description or "")
    visual_inventory = detail.get("visual_inventory", "")

    inventory_block = (
        f"\n\nArchitecture visual inventory:\n{visual_inventory}"
        if visual_inventory
        else ""
    )

    assets_list = None
    try:
        prompt = (
            "You are a security architect. Identify the distinct system assets, services, data stores, "
            "and external entities for STRIDE threat modeling (typically 6-14 core components; "
            "do NOT list arrows, messages, or duplicate sub-labels as separate assets).\n"
            "Do NOT use Markdown bolding (**) or backticks in names or descriptions.\n\n"
            f"Summary:\n{summary_text}{inventory_block}\n\n"
            f"Application type: {application_type or 'Web App'}\n\n"
            "Format EACH item strictly as a 4-line block (1 short sentence per description):\n"
            "Type: Asset | Entity\n"
            "Name: <component or actor name>\n"
            "Description: <concise plain-text role and data handled>\n"
            "Criticality: High | Medium | Low\n"
        )
        response = get_chat_model(max_tokens=3072).invoke([HumanMessage(content=prompt)])
        assets_list = parse_assets_list_from_text(extract_response_text(response.content))
    except Exception as exc:
        logger.warning("Assets LLM failed for %s, using fallback: %s", job_id, exc)

    if not assets_list:
        assets_list = AssetsList(
            assets=[
                Assets(
                    type="Asset",
                    name="System Overview",
                    description=(summary_text or description or "Unknown")[:300],
                    criticality="Medium",
                )
            ]
        )

    merge_job_detail(
        job_id,
        "ASSETS_DONE",
        assets=[asset.model_dump() for asset in assets_list.assets],
    )
