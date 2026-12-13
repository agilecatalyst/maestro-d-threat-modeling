from __future__ import annotations

from typing import Any, Dict, List

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langgraph.checkpoint.memory import MemorySaver
from langgraph.prebuilt import create_react_agent

from llm import get_chat_model, strip_think_tags
from prompt import build_system_prompt
from tools import build_tools

_checkpointer = MemorySaver()
_session_epoch: Dict[str, int] = {}


def _thread_id(session_id: str, threat_model_id: str) -> str:
    key = f"{session_id}:{threat_model_id}"
    epoch = _session_epoch.get(key, 0)
    return f"{key}:v{epoch}"


def _extract_reply(messages: List) -> str:
    for message in reversed(messages):
        if isinstance(message, AIMessage):
            content = message.content
            if isinstance(content, str):
                cleaned = strip_think_tags(content)
                if cleaned:
                    return cleaned
            if isinstance(content, list):
                parts = []
                for block in content:
                    if isinstance(block, dict) and block.get("type") == "text":
                        parts.append(str(block.get("text", "")))
                cleaned = strip_think_tags("\n".join(part for part in parts if part))
                if cleaned:
                    return cleaned
    return "Done."


def _tools_used_this_turn(messages: List) -> List[str]:
    last_human_idx = -1
    for idx, message in enumerate(messages):
        if isinstance(message, HumanMessage):
            last_human_idx = idx
    tail = messages[last_human_idx + 1 :] if last_human_idx >= 0 else messages
    names: List[str] = []
    for message in tail:
        if isinstance(message, ToolMessage):
            names.append(getattr(message, "name", None) or "tool")
    return names


def run_chat(
    session_id: str,
    threat_model_id: str,
    message: str,
    context: Dict[str, Any],
) -> Dict[str, Any]:
    tools = build_tools(threat_model_id)
    agent = create_react_agent(
        get_chat_model(),
        tools,
        prompt=build_system_prompt(context),
        checkpointer=_checkpointer,
    )
    config = {"configurable": {"thread_id": _thread_id(session_id, threat_model_id)}}

    result = agent.invoke({"messages": [HumanMessage(content=message)]}, config=config)
    messages = result.get("messages") or []
    return {
        "type": "message",
        "reply": _extract_reply(messages),
        "tools_used": _tools_used_this_turn(messages),
    }


def clear_session(session_id: str, threat_model_id: str) -> None:
    key = f"{session_id}:{threat_model_id}"
    _session_epoch[key] = _session_epoch.get(key, 0) + 1
