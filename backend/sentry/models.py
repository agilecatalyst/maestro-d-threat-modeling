from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field


class ThreatRecord(BaseModel):
    code: Optional[str] = Field(default=None, description="Optional human-readable code e.g. TM-01")
    status: Optional[str] = Field(default="open", description="Triage status: open|mitigated|accepted|out_of_scope")
    name: str
    stride_category: str
    description: str
    target: str
    source: str
    likelihood: Literal["Low", "Medium", "High"] = "Medium"
    impact: str
    mitigations: List[str] = Field(min_length=1)
    prerequisites: List[str] = Field(default_factory=list)
    vector: str


class InvocationRequest(BaseModel):
    input: Dict[str, Any]


class ChatResponse(BaseModel):
    type: str = "message"
    reply: str
    tools_used: List[str] = Field(default_factory=list)
