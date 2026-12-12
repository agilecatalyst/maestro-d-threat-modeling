from __future__ import annotations

import re
from typing import Dict, List

from threats_schema import Threat, ThreatsList

_CODE_RE = re.compile(r"^TM-(\d+)$", re.IGNORECASE)


def assign_threat_codes(rows: List[dict]) -> List[dict]:
    """Ensure every threat dict has a stable, human-readable TM-01, TM-02, ... code."""
    used: set[int] = set()
    for row in rows:
        code = str(row.get("code") or "").strip()
        match = _CODE_RE.match(code)
        if match:
            used.add(int(match.group(1)))

    next_num = 1
    result: List[dict] = []
    for row in rows:
        item = dict(row)
        code = str(item.get("code") or "").strip()
        match = _CODE_RE.match(code)
        if match:
            item["code"] = f"TM-{int(match.group(1)):02d}"
        else:
            while next_num in used:
                next_num += 1
            item["code"] = f"TM-{next_num:02d}"
            used.add(next_num)
            next_num += 1
        result.append(item)
    return result


class ThreatCatalog:
    def __init__(self) -> None:
        self._by_name: Dict[str, Threat] = {}

    def add(self, threats: ThreatsList) -> int:
        added = 0
        for threat in threats.threats:
            key = threat.name.strip().lower()
            if not key or key in self._by_name:
                continue
            self._by_name[key] = threat
            added += 1
        return added

    def count(self) -> int:
        return len(self._by_name)

    def names(self) -> List[str]:
        return [threat.name for threat in self._by_name.values()]

    def to_threats_list(self) -> ThreatsList:
        return ThreatsList(threats=list(self._by_name.values()))

    def to_dicts(self) -> List[dict]:
        return assign_threat_codes([threat.model_dump() for threat in self._by_name.values()])

    def stride_counts(self) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        for threat in self._by_name.values():
            counts[threat.stride_category] = counts.get(threat.stride_category, 0) + 1
        return counts

    def likelihood_counts(self) -> Dict[str, int]:
        counts: Dict[str, int] = {"High": 0, "Medium": 0, "Low": 0}
        for threat in self._by_name.values():
            key = threat.likelihood if threat.likelihood in counts else "Medium"
            counts[key] += 1
        return counts
