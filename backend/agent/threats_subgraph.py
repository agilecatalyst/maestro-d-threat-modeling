"""LangGraph subgraph: generate → gap → loop for threats phase."""

from __future__ import annotations

import logging
import os
from typing import List, Literal, TypedDict

from langchain_core.messages import HumanMessage
from langgraph.graph import END, StateGraph

from db import merge_job_detail
from llm import extract_response_text, get_chat_model
from threat_catalog import ThreatCatalog
from threat_tools import add_threats, gap_analysis
from threats_agent import _build_context_prompt
from threats_schema import Threat, ThreatsList
from threats_text_parser import parse_threats_list_from_text

logger = logging.getLogger(__name__)

MAX_ITERATIONS = int(os.getenv("THREAT_AGENT_MAX_ITERATIONS", "2"))


class ThreatsGraphState(TypedDict, total=False):
    job_id: str
    summary: str
    visual_inventory: str
    assets: list
    flows: dict
    threats: List[dict]
    iteration: int
    should_stop: bool
    gap_findings: List[str]


def _catalog_from_state(state: ThreatsGraphState) -> ThreatCatalog:
    catalog = ThreatCatalog()
    rows = state.get("threats") or []
    if rows:
        try:
            catalog.add(ThreatsList(threats=[Threat(**row) for row in rows]))
        except Exception:
            pass
    return catalog


def generate_node(state: ThreatsGraphState) -> dict:
    catalog = _catalog_from_state(state)
    gap_findings = state.get("gap_findings") or None
    try:
        prompt = _build_context_prompt(
            state.get("summary", ""),
            state.get("assets", []),
            state.get("flows", {}),
            existing_count=catalog.count(),
            existing_names=catalog.names(),
            visual_inventory=state.get("visual_inventory", ""),
            gap_findings=gap_findings,
        )
        response = get_chat_model(max_tokens=4096).invoke([HumanMessage(content=prompt)])
        parsed = parse_threats_list_from_text(extract_response_text(response.content))
        if parsed:
            add_threats(catalog, parsed)
            job_id = state.get("job_id")
            if job_id and catalog.count() > 0:
                try:
                    merge_job_detail(
                        job_id,
                        "THREATS_RUNNING",
                        threats=catalog.to_dicts(),
                        threat_iteration=int(state.get("iteration") or 0) + 1,
                    )
                except Exception as flush_exc:
                    logger.debug("Intermediate threat flush skipped: %s", flush_exc)
    except Exception as exc:
        logger.warning("Threats generate node failed: %s", exc)
    return {"threats": catalog.to_dicts()}


def gap_node(state: ThreatsGraphState) -> dict:
    catalog = _catalog_from_state(state)
    asset_names = [
        item.get("name", "") for item in state.get("assets", []) if item.get("name")
    ]
    gap = gap_analysis(catalog, asset_names=asset_names)
    iteration = int(state.get("iteration") or 0) + 1
    return {
        "should_stop": gap.stop,
        "gap_findings": gap.findings,
        "iteration": iteration,
        "threats": catalog.to_dicts(),
    }


def route_after_gap(state: ThreatsGraphState) -> Literal["generate", "__end__"]:
    if state.get("should_stop"):
        return "__end__"
    if int(state.get("iteration") or 0) >= MAX_ITERATIONS:
        return "__end__"
    return "generate"


_builder = StateGraph(ThreatsGraphState)
_builder.add_node("generate", generate_node)
_builder.add_node("gap", gap_node)
_builder.set_entry_point("generate")
_builder.add_edge("generate", "gap")
_builder.add_conditional_edges(
    "gap",
    route_after_gap,
    {"generate": "generate", "__end__": END},
)
threats_subgraph = _builder.compile()


def run_threats_subgraph(
    summary: str,
    assets: list,
    flows: dict,
    *,
    visual_inventory: str = "",
    job_id: str = "",
) -> ThreatCatalog:
    result = threats_subgraph.invoke(
        {
            "job_id": job_id,
            "summary": summary,
            "visual_inventory": visual_inventory,
            "assets": assets,
            "flows": flows,
            "threats": [],
            "iteration": 0,
            "should_stop": False,
            "gap_findings": [],
        }
    )
    catalog = ThreatCatalog()
    rows = result.get("threats") or []
    if rows:
        try:
            catalog.add(ThreatsList(threats=[Threat(**row) for row in rows]))
        except Exception:
            pass
    return catalog
