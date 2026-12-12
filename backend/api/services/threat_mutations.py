"""Apply threat catalog mutations, assign human-readable TM-xx codes, and rebuild metadata."""

from __future__ import annotations

import re
from typing import List, Literal, Optional

from pydantic import BaseModel, Field

ThreatOp = Literal["add", "update", "delete", "replace"]

STRIDE_VALUES = [
    "Spoofing",
    "Tampering",
    "Repudiation",
    "Information Disclosure",
    "Denial of Service",
    "Elevation of Privilege",
]

_CODE_RE = re.compile(r"^TM-(\d+)$", re.IGNORECASE)
_VALID_STATUSES = {"open", "mitigated", "accepted", "out_of_scope"}


def _norm_status(value: Optional[str]) -> str:
    raw = str(value or "open").strip().lower()
    return raw if raw in _VALID_STATUSES else "open"


class ThreatItem(BaseModel):
    code: Optional[str] = None
    status: Optional[str] = "open"
    name: str
    stride_category: str
    description: str
    target: str
    source: str
    likelihood: str
    impact: str
    mitigations: List[str] = Field(min_length=1)
    prerequisites: List[str] = Field(default_factory=list)
    vector: str


def _norm_code(value: Optional[str]) -> str:
    text = str(value or "").strip()
    match = _CODE_RE.match(text)
    if match:
        return f"TM-{int(match.group(1)):02d}"
    return ""


def assign_threat_codes(threats: List[dict]) -> List[dict]:
    """Ensure every threat has a stable human-readable code (TM-01, TM-02, ...)."""
    used: set[int] = set()
    for row in threats:
        match = _CODE_RE.match(str(row.get("code") or "").strip())
        if match:
            used.add(int(match.group(1)))

    next_num = 1
    out: List[dict] = []
    for row in threats:
        item = dict(row)
        norm = _norm_code(item.get("code"))
        if norm:
            item["code"] = norm
        else:
            while next_num in used:
                next_num += 1
            item["code"] = f"TM-{next_num:02d}"
            used.add(next_num)
            next_num += 1
        item["status"] = _norm_status(item.get("status"))
        out.append(item)
    return out


def rebuild_meta(threats: List[dict]) -> dict:
    stride_counts: dict[str, int] = {}
    likelihood_counts: dict[str, int] = {"High": 0, "Medium": 0, "Low": 0}
    triage_counts: dict[str, int] = {"open": 0, "mitigated": 0, "accepted": 0, "out_of_scope": 0}
    for threat in threats:
        category = threat.get("stride_category") or "Unknown"
        stride_counts[category] = stride_counts.get(category, 0) + 1
        lvl = str(threat.get("likelihood") or "Medium").capitalize()
        if lvl not in likelihood_counts:
            lvl = "Medium"
        likelihood_counts[lvl] += 1
        st = _norm_status(threat.get("status"))
        triage_counts[st] += 1
    return {
        "threat_count": len(threats),
        "stride_counts": stride_counts,
        "likelihood_counts": likelihood_counts,
        "triage_counts": triage_counts,
    }


def apply_mutation(
    existing: List[dict],
    op: ThreatOp,
    threats: List[dict],
) -> List[dict]:
    base = assign_threat_codes(existing)

    if op == "replace":
        return assign_threat_codes(list(threats))

    if op == "add":
        names = {row["name"].strip().lower() for row in base}
        merged = list(base)
        for row in threats:
            key = row["name"].strip().lower()
            if key not in names:
                merged.append(dict(row))
                names.add(key)
        return assign_threat_codes(merged)

    if op == "update":
        by_name = {row["name"].strip().lower(): dict(row) for row in threats}
        by_code = {
            _norm_code(row.get("code")): dict(row)
            for row in threats
            if _norm_code(row.get("code"))
        }
        matched_incoming: set[int] = set()
        merged: List[dict] = []

        for row in base:
            row_code = _norm_code(row.get("code"))
            row_name = row["name"].strip().lower()
            replacement = None
            if row_code and row_code in by_code:
                replacement = dict(by_code[row_code])
                if not _norm_code(replacement.get("code")):
                    replacement["code"] = row_code
                matched_incoming.add(id(by_code[row_code]))
            elif row_name in by_name:
                replacement = dict(by_name[row_name])
                if not _norm_code(replacement.get("code")) and row_code:
                    replacement["code"] = row_code
                matched_incoming.add(id(by_name[row_name]))
            merged.append(replacement if replacement is not None else row)

        existing_names = {item["name"].strip().lower() for item in merged}
        existing_codes = {_norm_code(item.get("code")) for item in merged if _norm_code(item.get("code"))}
        for row in threats:
            code = _norm_code(row.get("code"))
            name_key = row["name"].strip().lower()
            if (code and code in existing_codes) or name_key in existing_names:
                continue
            merged.append(dict(row))
            existing_names.add(name_key)
        return assign_threat_codes(merged)

    if op == "delete":
        remove_names = {row["name"].strip().lower() for row in threats if row.get("name")}
        remove_codes = {_norm_code(row.get("code")) for row in threats if _norm_code(row.get("code"))}
        return [
            row
            for row in base
            if row["name"].strip().lower() not in remove_names
            and (_norm_code(row.get("code")) not in remove_codes or not _norm_code(row.get("code")))
        ]

    raise ValueError(f"Unknown op: {op}")
