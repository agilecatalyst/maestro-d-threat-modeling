"""Unit & security tests for the Maestro'D overhaul (Settings SSRF, Vision split, Sentry, PDF/UUID/XSS)."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
API_DIR = ROOT / "backend" / "api"
AGENT_DIR = ROOT / "backend" / "agent"
SENTRY_DIR = ROOT / "backend" / "sentry"

if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))


def _load_module(name: str, file_path: Path, extra_sys_path: Path):
    if str(extra_sys_path) not in sys.path:
        sys.path.insert(0, str(extra_sys_path))
    spec = importlib.util.spec_from_file_location(name, str(file_path))
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


# ── 1. Settings URL SSRF validation (OWASP A10) ─────────────────────────────

def test_validate_inference_url_allows_loopback_and_https():
    from services.settings_service import validate_inference_url

    assert validate_inference_url("http://127.0.0.1:8080/v1/") == "http://127.0.0.1:8080/v1"
    assert validate_inference_url("http://localhost:1234/v1") == "http://localhost:1234/v1"
    assert validate_inference_url("http://host.docker.internal:8080/v1") == "http://host.docker.internal:8080/v1"


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "file:///etc/passwd",
        "gopher://127.0.0.1:8080/_GET",
        "http://169.254.169.254/latest/meta-data/",
        "http://[fe80::1]:8080/v1",
        "http://0.0.0.0:8080/v1",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://user:pass@127.0.0.1:8080/v1",
    ],
)
def test_validate_inference_url_blocks_ssrf_and_bad_schemes(bad_url: str):
    from services.settings_service import validate_inference_url

    with pytest.raises(ValueError):
        validate_inference_url(bad_url)


# ── 2. Human-readable TM-xx codes & code-based mutations ────────────────────

def test_assign_threat_codes_and_code_mutations():
    from services.threat_mutations import apply_mutation, assign_threat_codes, rebuild_meta

    base_threats = [
        {
            "name": "Token Replay",
            "stride_category": "Spoofing",
            "description": "Attacker replays JWT.",
            "target": "API",
            "source": "External",
            "likelihood": "High",
            "impact": "Account takeover",
            "mitigations": ["Short TTL"],
            "prerequisites": ["Stolen token"],
            "vector": "HTTPS",
        },
        {
            "name": "SQL Injection",
            "stride_category": "Tampering",
            "description": "Attacker injects SQL.",
            "target": "DB",
            "source": "External",
            "likelihood": "Low",
            "impact": "Data breach",
            "mitigations": ["Parameterized queries"],
            "prerequisites": [],
            "vector": "HTTP",
        },
    ]
    coded = assign_threat_codes(base_threats)
    assert [t["code"] for t in coded] == ["TM-01", "TM-02"]

    updated = apply_mutation(
        coded,
        "update",
        [{**coded[1], "code": "tm-02", "likelihood": "High", "name": "SQL Injection on Orders"}],
    )
    assert len(updated) == 2
    assert updated[1]["code"] == "TM-02"
    assert updated[1]["likelihood"] == "High"
    assert updated[1]["name"] == "SQL Injection on Orders"

    deleted = apply_mutation(updated, "delete", [{**updated[0], "code": "TM-01", "name": "Different"}])
    assert len(deleted) == 1
    assert deleted[0]["code"] == "TM-02"

    meta = rebuild_meta(updated)
    assert meta["threat_count"] == 2
    assert meta["likelihood_counts"] == {"High": 2, "Medium": 0, "Low": 0}


# ── 3. Safe Markdown, slugified filename & WeasyPrint SSRF/LFI guard ────────

def test_export_filename_has_no_uuid():
    from services.export_service import export_filename

    name = export_filename(
        {"id": "a8051faf-bf28-4ee4-80bb-df1d8f342d1a", "title": "API Split Architecture!"},
        "pdf",
    )
    assert "a8051faf" not in name
    assert name.startswith("threat-model-api-split-architecture-")
    assert name.endswith(".pdf")


def test_render_safe_markdown_escapes_xss_and_formats_markdown():
    from services.export_service import render_safe_markdown, strip_inline_markdown

    rendered = str(
        render_safe_markdown(
            "Calls **Client App** via `POST /orders`.\n\n- Enforce <script>alert(1)</script> validation\n- Add **mTLS**"
        )
    )
    assert "<strong>Client App</strong>" in rendered
    assert "<code>POST /orders</code>" in rendered
    assert "<script>" not in rendered
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in rendered
    assert "<ul>" in rendered and "<li>" in rendered
    assert "**" not in rendered

    assert strip_inline_markdown("**API Gateway** via `TLS 1.3`") == "API Gateway via TLS 1.3"


def test_safe_weasyprint_url_fetcher_blocks_ssrf_and_lfi():
    from services.export_service import safe_weasyprint_url_fetcher

    with pytest.raises(ValueError):
        safe_weasyprint_url_fetcher("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        safe_weasyprint_url_fetcher("https://evil.example.com/pixel.png")
    with pytest.raises(ValueError):
        safe_weasyprint_url_fetcher("file:///etc/passwd")
    with pytest.raises(ValueError):
        safe_weasyprint_url_fetcher("data:text/html,<script>alert(1)</script>")


# ── 4. Agent thinking-tag stripping, Vision split & full-context prompt ─────

def test_agent_think_strip_and_summary_inventory_split():
    agent_llm = _load_module("agent_llm_test", AGENT_DIR / "llm.py", AGENT_DIR)
    assert agent_llm.strip_think_tags("<think>internal reasoning</think>\nFinal answer") == "Final answer"
    assert agent_llm.strip_think_tags("Answer before<think>truncated") == "Answer before"

    summary_mod = _load_module("summary_worker_test", AGENT_DIR / "summary_worker.py", AGENT_DIR)
    raw = (
        "## Executive Summary\n"
        "A three-tier payment API with an external bank gateway.\n\n"
        "## Architecture Visual Inventory\n"
        "- Components: Mobile App, API Gateway, Orders DB\n"
        "- Trust Boundaries: Internet to API Gateway\n"
    )
    summary, inventory = summary_mod.parse_summary_and_inventory(raw)
    assert "three-tier payment API" in summary
    assert "## Executive Summary" not in summary
    assert "Trust Boundaries: Internet to API Gateway" in inventory


def test_threats_context_prompt_keeps_all_flows_and_trust_boundaries():
    threats_agent = _load_module("threats_agent_test", AGENT_DIR / "threats_agent.py", AGENT_DIR)
    flows = {
        "data_flows": [
            {"source_entity": f"S{i}", "target_entity": f"T{i}", "flow_description": f"Flow number {i}"}
            for i in range(1, 11)
        ],
        "trust_boundaries": [
            {"source_entity": "Internet", "target_entity": "DMZ", "purpose": "Public ingress boundary"}
        ],
        "threat_sources": [{"category": "External Attacker", "description": "Internet actor"}],
    }
    prompt = threats_agent._build_context_prompt(
        "Summary text",
        [{"name": "API", "type": "Asset", "criticality": "High", "description": "Core API"}],
        flows,
        existing_count=1,
        existing_names=["Existing Threat One"],
        visual_inventory="Observed TLS 1.3 missing on internal link.",
    )
    assert "Flow number 10" in prompt
    assert "Public ingress boundary" in prompt
    assert "Existing Threat One" in prompt
    assert "Observed TLS 1.3 missing" in prompt


# ── 5. Sentry 2.0 full context, TM-xx refs & real session clear ─────────────

def test_sentry_prompt_no_truncation_and_clear_session():
    sentry_prompt = _load_module("sentry_prompt_test", SENTRY_DIR / "prompt.py", SENTRY_DIR)
    context = {
        "title": "SplitIt Payment API",
        "summary": "Distributed payment platform.",
        "assets": [{"name": "Orders API", "type": "Asset", "criticality": "High", "description": "Handles checkout"}],
        "flows": {
            "data_flows": [
                {"source_entity": f"A{i}", "target_entity": f"B{i}", "flow_description": f"Flow {i}"}
                for i in range(1, 15)
            ],
            "trust_boundaries": [
                {"source_entity": "Public", "target_entity": "VPC", "purpose": "WAF + mTLS boundary"}
            ],
            "threat_sources": [],
        },
        "threats": [
            {
                "code": f"TM-{i:02d}",
                "name": f"Threat {i}",
                "stride_category": "Spoofing",
                "likelihood": "High",
                "target": "Orders API",
                "source": "External",
                "description": f"Detailed description number {i} " + ("x" * 180),
                "mitigations": ["Enforce mTLS"],
            }
            for i in range(1, 25)
        ],
    }
    prompt = sentry_prompt.build_system_prompt(context)
    assert "Flow 14" in prompt
    assert "WAF + mTLS boundary" in prompt
    assert "TM-24" in prompt
    assert "nullius in verba" in prompt.lower()


# ── 6. Smart gap_analysis substring asset matching ──────────────────────────

def test_gap_analysis_matches_compound_targets_and_parenthetical_assets():
    if str(AGENT_DIR) not in sys.path:
        sys.path.insert(0, str(AGENT_DIR))
    import threat_catalog as threat_catalog_mod
    import threat_tools
    import threats_schema

    catalog = threat_catalog_mod.ThreatCatalog()
    cats = ["Spoofing", "Tampering", "Information Disclosure", "Elevation of Privilege", "Denial of Service"]
    rows = [
        threats_schema.Threat(
            name=f"Threat {i} on Order API",
            stride_category=cats[i % len(cats)],
            description="desc",
            target="Order API, Payment Service, Web Application",
            source="External",
            likelihood="High",
            impact="High",
            mitigations=["mTLS"],
            prerequisites=[],
            vector="HTTPS",
        )
        for i in range(8)
    ]
    catalog.add(threats_schema.ThreatsList(threats=rows))
    gap = threat_tools.gap_analysis(
        catalog,
        asset_names=["Web Application (Web Tier)", "Order API", "Payment Service", "Order Database"],
    )
    assert gap.stop is True
    assert gap.findings == []
