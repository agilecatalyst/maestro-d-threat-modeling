from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Set

from threat_catalog import ThreatCatalog
from threats_schema import STRIDE_VALUES


@dataclass
class GapResult:
    stop: bool
    findings: List[str] = field(default_factory=list)


def add_threats(catalog: ThreatCatalog, threats_list) -> str:
    added = catalog.add(threats_list)
    return f"Added {added} threats; catalog now has {catalog.count()} threats."


def _asset_is_covered(asset_name: str, target_corpus: List[str]) -> bool:
    needle = asset_name.strip().lower()
    if not needle:
        return True
    # Strip parenthetical suffixes like "Web Application (Web Tier)" -> "web application"
    base_needle = needle.split("(", 1)[0].strip()
    for text in target_corpus:
        if needle in text or (base_needle and len(base_needle) >= 3 and base_needle in text):
            return True
    return False


def gap_analysis(
    catalog: ThreatCatalog,
    *,
    asset_names: List[str],
    min_threats: int = 8,
    min_stride_categories: int = 4,
    min_asset_coverage: float = 0.6,
) -> GapResult:
    findings: List[str] = []
    count = catalog.count()
    stride_counts = catalog.stride_counts()
    covered_stride: Set[str] = set(stride_counts.keys())

    if count < min_threats:
        findings.append(f"Need at least {min_threats} threats; catalog has {count}.")

    missing_stride = [value for value in STRIDE_VALUES if value not in covered_stride]
    if len(covered_stride) < min_stride_categories:
        findings.append(
            f"Need at least {min_stride_categories} STRIDE categories; "
            f"missing examples for: {', '.join(missing_stride[:4])}."
        )

    threats = catalog.to_threats_list().threats
    target_corpus = [
        f"{threat.target} {threat.name}".lower()
        for threat in threats
    ]
    clean_assets = [a.strip() for a in asset_names if a and a.strip()]
    uncovered = [a for a in clean_assets if not _asset_is_covered(a, target_corpus)]

    if clean_assets:
        coverage = (len(clean_assets) - len(uncovered)) / len(clean_assets)
        if coverage < min_asset_coverage and uncovered:
            for asset in uncovered[:5]:
                findings.append(f"No threats cover asset '{asset}'.")

    if not findings:
        return GapResult(stop=True)

    return GapResult(stop=False, findings=findings)


def build_meta(catalog: ThreatCatalog) -> Dict[str, object]:
    return {
        "threat_count": catalog.count(),
        "stride_counts": catalog.stride_counts(),
    }
