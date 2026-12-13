"""PDF and JSON export for threat models with OWASP-safe Markdown & WeasyPrint hardening."""

from __future__ import annotations

import base64
import html as html_lib
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.parse import unquote, urlparse

from jinja2 import Environment, FileSystemLoader, select_autoescape
from markupsafe import Markup

from services.threat_mutations import assign_threat_codes

TEMPLATES_DIR = Path(__file__).resolve().parent.parent / "templates"
COLOPHON_PATH = Path(__file__).resolve().parent.parent / "colophon.txt"
NOTICE_PATH = Path(__file__).resolve().parent.parent.parent.parent / "NOTICE"
MAX_DIAGRAM_EMBED_BYTES = 10 * 1024 * 1024

_INLINE_CODE_RE = re.compile(r"`([^`\n]+)`")
_BOLD_RE = re.compile(r"\*\*([^\n*][^\n]*?)\*\*")
_ITALIC_RE = re.compile(r"(?<!\*)\*([^\n*][^\n]*?)\*(?!\*)")
_SLUG_RE = re.compile(r"[^a-z0-9]+")
_BULLET_RE = re.compile(r"^\s*[-*•]\s+(.*)$")
_LIKELIHOOD_RANK = {"high": 0, "medium": 1, "low": 2}


def _notice_lines() -> list[str]:
    for path in (COLOPHON_PATH, NOTICE_PATH):
        if path.is_file():
            return [line.rstrip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    return ["Maestro'D ThreatModeling"]


def export_filename(document: dict, ext: str) -> str:
    """Build a human-friendly export filename (slugified title + UTC date, no raw UUID)."""
    raw_title = str(document.get("title") or "").strip().lower()
    slug = _SLUG_RE.sub("-", raw_title).strip("-")[:48]
    if not slug:
        slug = "threat-model"
    elif not slug.startswith("threat-model"):
        slug = f"threat-model-{slug}"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    clean_ext = ext.lstrip(".").lower()
    return f"{slug}-{stamp}.{clean_ext}"


def strip_inline_markdown(text: Any) -> str:
    """Remove raw Markdown emphasis/backtick tokens for plain-text table cells and headings."""
    raw = str(text or "")
    raw = _BOLD_RE.sub(r"\1", raw)
    raw = _ITALIC_RE.sub(r"\1", raw)
    raw = _INLINE_CODE_RE.sub(r"\1", raw)
    return raw.strip()


def _format_inline_escaped(escaped_line: str) -> str:
    formatted = _INLINE_CODE_RE.sub(r"<code>\1</code>", escaped_line)
    formatted = _BOLD_RE.sub(r"<strong>\1</strong>", formatted)
    formatted = _ITALIC_RE.sub(r"<em>\1</em>", formatted)
    return formatted


def render_safe_markdown(text: Any) -> Markup:
    """Escape ALL raw HTML first (OWASP A03/LLM05), then render safe inline Markdown + lists."""
    raw = str(text or "").strip()
    if not raw:
        return Markup("")

    lines = raw.splitlines()
    blocks: list[str] = []
    para_lines: list[str] = []
    list_items: list[str] = []

    def flush_para() -> None:
        if para_lines:
            joined = "<br>".join(_format_inline_escaped(html_lib.escape(line)) for line in para_lines)
            blocks.append(f"<p>{joined}</p>")
            para_lines.clear()

    def flush_list() -> None:
        if list_items:
            items_html = "".join(
                f"<li>{_format_inline_escaped(html_lib.escape(item))}</li>"
                for item in list_items
            )
            blocks.append(f"<ul>{items_html}</ul>")
            list_items.clear()

    for raw_line in lines:
        stripped = raw_line.strip()
        if not stripped:
            flush_para()
            flush_list()
            continue
        bullet_match = _BULLET_RE.match(raw_line)
        if bullet_match:
            flush_para()
            list_items.append(bullet_match.group(1).strip())
        else:
            flush_list()
            para_lines.append(stripped)

    flush_para()
    flush_list()
    return Markup("\n".join(blocks))


def _load_diagram_data_url(diagram_path: Optional[str]) -> Optional[str]:
    if not diagram_path:
        return None
    storage_root = Path(os.getenv("DIAGRAM_STORAGE_PATH", "/data/diagrams")).resolve()
    try:
        candidate = (storage_root / diagram_path).resolve()
        if not candidate.is_relative_to(storage_root):
            return None
        if not candidate.is_file() or candidate.stat().st_size > MAX_DIAGRAM_EMBED_BYTES:
            return None
        ext = candidate.suffix.lower().lstrip(".")
        if ext not in ("png", "jpg", "jpeg", "webp"):
            return None
        mime_ext = "jpeg" if ext == "jpg" else ext
        encoded = base64.b64encode(candidate.read_bytes()).decode("ascii")
        return f"data:image/{mime_ext};base64,{encoded}"
    except OSError:
        return None


def safe_weasyprint_url_fetcher(url: str, *args: Any, **kwargs: Any) -> dict[str, Any]:
    """Block external SSRF and arbitrary file:// LFI inside WeasyPrint (OWASP A10/LLM05)."""
    parsed = urlparse(url)
    if parsed.scheme == "data":
        if url.lower().startswith("data:image/"):
            from weasyprint.urls import default_url_fetcher

            return default_url_fetcher(url, *args, **kwargs)
        raise ValueError("Blocked non-image data URI in PDF renderer.")

    if parsed.scheme == "file":
        local_path = Path(unquote(parsed.path)).resolve()
        if local_path.is_relative_to(TEMPLATES_DIR.resolve()):
            from weasyprint.urls import default_url_fetcher

            return default_url_fetcher(url, *args, **kwargs)
        raise ValueError("Blocked local file access outside report templates.")

    raise ValueError(f"Blocked external resource fetch in PDF renderer: {parsed.scheme}://")


def _sort_threats_by_risk(threats: list[dict]) -> list[dict]:
    def key_fn(row: dict) -> tuple[int, str]:
        lvl = str(row.get("likelihood") or "Medium").strip().lower()
        return (_LIKELIHOOD_RANK.get(lvl, 1), str(row.get("code") or "TM-99"))

    return sorted(threats, key=key_fn)


def render_json_export(document: dict) -> bytes:
    payload = {
        **document,
        "threats": assign_threat_codes(document.get("threats") or []),
        "exported_at": datetime.now(timezone.utc).isoformat(),
    }
    return json.dumps(payload, indent=2, ensure_ascii=False).encode("utf-8")


def render_pdf_export(document: dict) -> bytes:
    from weasyprint import HTML

    env = Environment(
        loader=FileSystemLoader(str(TEMPLATES_DIR)),
        autoescape=select_autoescape(["html", "xml"]),
    )
    env.filters["safe_md"] = render_safe_markdown
    env.filters["plain_md"] = strip_inline_markdown

    coded_threats = assign_threat_codes(document.get("threats") or [])
    sorted_threats = _sort_threats_by_risk(coded_threats)

    likelihood_counts = {"High": 0, "Medium": 0, "Low": 0}
    stride_counts: dict[str, int] = {}
    for threat in sorted_threats:
        lvl = str(threat.get("likelihood") or "Medium").strip().capitalize()
        if lvl not in likelihood_counts:
            lvl = "Medium"
        likelihood_counts[lvl] += 1
        cat = str(threat.get("stride_category") or "Other")
        stride_counts[cat] = stride_counts.get(cat, 0) + 1

    short_ref = str(document.get("id") or "").replace("-", "")[:8].upper()
    diagram_data_url = _load_diagram_data_url(document.get("diagram_path"))

    flows = document.get("flows") or {}
    template = env.get_template("report.html")
    html = template.render(
        doc=document,
        threats=sorted_threats,
        assets=document.get("assets") or [],
        data_flows=flows.get("data_flows") or [],
        trust_boundaries=flows.get("trust_boundaries") or [],
        threat_sources=flows.get("threat_sources") or [],
        likelihood_counts=likelihood_counts,
        stride_counts=stride_counts,
        short_ref=short_ref,
        diagram_data_url=diagram_data_url,
        exported_at=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        notice_lines=_notice_lines(),
    )
    return HTML(
        string=html,
        base_url=str(TEMPLATES_DIR),
        url_fetcher=safe_weasyprint_url_fetcher,
    ).write_pdf()
