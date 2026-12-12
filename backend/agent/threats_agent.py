"""Threat generation prompt builder and standalone loop (with full flows, trust boundaries, and dedup)."""

from __future__ import annotations

import logging
import os
from typing import List, Optional

from langchain_core.messages import HumanMessage

from llm import extract_response_text, get_chat_model
from threat_catalog import ThreatCatalog
from threat_tools import add_threats, gap_analysis
from threats_schema import STRIDE_VALUES, Threat, ThreatsList
from threats_text_parser import parse_threats_list_from_text

logger = logging.getLogger(__name__)


def _build_context_prompt(
    summary: str,
    assets: list,
    flows: dict,
    *,
    existing_count: int,
    existing_names: Optional[List[str]] = None,
    visual_inventory: str = "",
    gap_findings: Optional[List[str]] = None,
) -> str:
    asset_lines = "\n".join(
        f"- {item.get('name', '?')} ({item.get('type', 'Asset')}, {item.get('criticality', 'Medium')}): {item.get('description', '')}"
        for item in assets
    )
    flow_lines = "\n".join(
        f"- {row.get('source_entity', '?')} -> {row.get('target_entity', '?')}: {row.get('flow_description', '?')}"
        for row in flows.get("data_flows", [])[:30]
    )
    boundary_lines = "\n".join(
        f"- {row.get('source_entity', '?')} -> {row.get('target_entity', '?')}: {row.get('purpose', '?')}"
        for row in flows.get("trust_boundaries", [])[:20]
    )
    source_lines = "\n".join(
        f"- {row.get('category', '?')}: {row.get('description', '')}"
        for row in flows.get("threat_sources", [])[:12]
    )
    stride_line = ", ".join(STRIDE_VALUES)

    prompt = (
        "You are a principal security architect. Produce concrete, architecture-specific STRIDE threats.\n"
        "Focus on trust-boundary crossings, authentication/authorization gaps, data exposure, and unstated controls.\n"
        "Use plain prose inside all JSON values (no **bold** markdown asterisks or backticks).\n\n"
        f"Summary:\n{summary}\n\n"
    )
    if visual_inventory:
        prompt += f"Architecture visual inventory:\n{visual_inventory}\n\n"

    prompt += (
        f"Assets:\n{asset_lines or '- unknown'}\n\n"
        f"Data flows:\n{flow_lines or '- unknown'}\n\n"
        f"Trust boundaries:\n{boundary_lines or '- none explicitly identified'}\n\n"
        f"Threat actor categories:\n{source_lines or '- External threat actor'}\n\n"
        f"Catalog size so far: {existing_count}\n"
    )
    if existing_names:
        already = "\n".join(f"- {name}" for name in existing_names[:40])
        prompt += f"\nAlready identified threats (DO NOT duplicate these):\n{already}\n"

    prompt += (
        "\nReturn 5-7 NEW, distinct, high-impact threats as a compact JSON array (no wrapper prose).\n"
        "Keep descriptions to 1-2 crisp sentences and include 3-4 concrete, actionable mitigations per threat.\n"
        "Each threat object needs: name, stride_category, description, target, source, "
        "likelihood (Low|Medium|High), impact, mitigations (list of concrete controls), "
        "prerequisites (list), vector.\n"
        f"stride_category must be one of: {stride_line}.\n"
        "Description grammar: [source] with [prerequisites] can [action] which leads to "
        "[impact], negatively impacting [target].\n"
    )
    if gap_findings:
        prompt += "\nSpecifically address these catalog gaps:\n"
        for finding in gap_findings:
            prompt += f"- {finding}\n"
    return prompt


def run_threats_agent(
    summary: str,
    assets: list,
    flows: dict,
    *,
    visual_inventory: str = "",
) -> ThreatCatalog:
    catalog = ThreatCatalog()
    asset_names = [item.get("name", "") for item in assets if item.get("name")]
    max_iterations = int(os.getenv("THREAT_AGENT_MAX_ITERATIONS", "2"))
    gap_findings: Optional[List[str]] = None

    for iteration in range(max_iterations):
        try:
            prompt = _build_context_prompt(
                summary,
                assets,
                flows,
                existing_count=catalog.count(),
                existing_names=catalog.names(),
                visual_inventory=visual_inventory,
                gap_findings=gap_findings,
            )
            response = get_chat_model(max_tokens=4096).invoke([HumanMessage(content=prompt)])
            parsed = parse_threats_list_from_text(extract_response_text(response.content))
            if parsed:
                add_threats(catalog, parsed)
        except Exception as exc:
            logger.warning("Threats LLM iteration %s failed: %s", iteration + 1, exc)

        gap = gap_analysis(catalog, asset_names=asset_names)
        if gap.stop:
            break
        gap_findings = gap.findings

    return catalog
