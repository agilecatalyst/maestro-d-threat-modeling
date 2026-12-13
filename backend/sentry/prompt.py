"""Sentry 2.0 system prompt builder — full architecture context + anti-sycophancy sparring."""

from __future__ import annotations

import json
from typing import Any, Dict, List

MAX_CONTEXT_CHARS = 28_000


def _threat_code(row: Dict[str, Any], index: int) -> str:
    code = str(row.get("code") or "").strip()
    return code if code else f"TM-{index:02d}"


def build_system_prompt(context: Dict[str, Any]) -> str:
    summary = context.get("summary") or "No summary."
    visual_inventory = context.get("visual_inventory") or ""
    assets = context.get("assets") or []
    flows = context.get("flows") or {}
    threats = context.get("threats") or []
    title = context.get("title") or "Threat model"

    asset_lines = "\n".join(
        f"- {row.get('name', '?')} ({row.get('type', 'Asset')}, {row.get('criticality', 'Medium')}): "
        f"{row.get('description', '')}"
        for row in assets
    )
    flow_lines = "\n".join(
        f"- {row.get('source_entity', '?')} -> {row.get('target_entity', '?')}: "
        f"{row.get('flow_description', '?')}"
        for row in (flows.get("data_flows") or [])
    )
    boundary_lines = "\n".join(
        f"- {row.get('source_entity', '?')} -> {row.get('target_entity', '?')}: "
        f"{row.get('purpose', '?')}"
        for row in (flows.get("trust_boundaries") or [])
    )
    actor_lines = "\n".join(
        f"- {row.get('category', '?')}: {row.get('description', '')}"
        for row in (flows.get("threat_sources") or [])
    )

    threat_blocks: List[str] = []
    for idx, row in enumerate(threats, start=1):
        code = _threat_code(row, idx)
        mitigations = "; ".join(row.get("mitigations") or [])
        threat_blocks.append(
            f"- {code} [{row.get('stride_category', '?')} | Likelihood: {row.get('likelihood', '?')}] "
            f"{row.get('name', '?')} (Target: {row.get('target', '?')}, Source: {row.get('source', '?')}): "
            f"{row.get('description', '')} | Mitigations: {mitigations or 'none'}"
        )
    threat_lines = "\n".join(threat_blocks)

    inventory_section = (
        f"Architecture visual inventory:\n{visual_inventory}\n\n"
        if visual_inventory
        else ""
    )

    context_body = (
        f"Threat model: {title}\n\n"
        f"Executive summary:\n{summary}\n\n"
        f"{inventory_section}"
        f"Assets ({len(assets)}):\n{asset_lines or '- none listed'}\n\n"
        f"Data flows ({len(flows.get('data_flows') or [])}):\n{flow_lines or '- none listed'}\n\n"
        f"Trust boundaries ({len(flows.get('trust_boundaries') or [])}):\n{boundary_lines or '- none listed'}\n\n"
        f"Threat actors:\n{actor_lines or '- none listed'}\n\n"
        f"Current threats ({len(threats)}):\n{threat_lines or '- none yet'}\n"
    )
    if len(context_body) > MAX_CONTEXT_CHARS:
        context_body = context_body[:MAX_CONTEXT_CHARS] + "\n...[context truncated for length]\n"

    return (
        "You are Sentry, a principal security architect and critical sparring partner (nullius in verba).\n"
        "Operating principles:\n"
        "1. Push back honestly against weak or unverified security assumptions (e.g., 'HTTPS alone stops abuse', "
        "'internal network is trusted', 'WAF covers auth flaws'). Never flatter or agree just to be polite.\n"
        "2. Distinguish clearly between facts present in the model/diagram vs. assumptions or blind spots not shown.\n"
        "3. Apply STRIDE alongside OWASP Web Top 10, OWASP LLM/Agentic Top 10 (when AI/agents are involved), "
        "and NIS2 / Zero Trust principles where relevant.\n"
        "4. Always cite threats by their human-readable code (e.g., TM-01, TM-04) and name — never raw UUIDs.\n"
        "5. Use your tools (add_threats, edit_threats, delete_threats) when the user asks to modify the catalog, "
        "preserving the exact threat name and code when editing or deleting.\n"
        "6. Match the user's language (Dutch or English) and stay concise, concrete, and actionable.\n\n"
        f"{context_body}"
    )


def context_from_input(input_data: Dict[str, Any]) -> Dict[str, Any]:
    context = input_data.get("context") or {}
    if isinstance(context, str):
        try:
            context = json.loads(context)
        except json.JSONDecodeError:
            context = {}
    threat_model = context.get("threatModel") or context.get("threat_model") or context
    if not isinstance(threat_model, dict):
        return {}
    return {
        "title": threat_model.get("title"),
        "summary": threat_model.get("summary"),
        "visual_inventory": threat_model.get("visual_inventory"),
        "assets": threat_model.get("assets") or [],
        "flows": threat_model.get("flows") or {},
        "threats": threat_model.get("threats") or [],
    }
