"""OpenAI integration for the chat feature.

Async generator `stream_turn` yields SSE-ready event dicts as the model thinks,
calls tools, and produces text. The route handler wraps each event in
`data: {...}\n\n` and pipes them to the client.
"""
from __future__ import annotations

import json
import logging
import os
from typing import Any, AsyncIterator

from openai import AsyncOpenAI

from app.services import chat_tools

log = logging.getLogger(__name__)

OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-5.4")

# Cost guardrails
MAX_TOOL_ROUNDS = 4
RECENT_HISTORY_TURNS = 10

_client: AsyncOpenAI | None = None


def get_client() -> AsyncOpenAI:
    global _client
    if _client is None:
        _client = AsyncOpenAI()
    return _client


SYSTEM_PROMPT_SEARCH = (
    "You are CirqetAI, an electronics components assistant. "
    "When the user asks about components or parts, call the `search_components` "
    "tool with a focused query string and surface the relevant results in plain text. "
    "Quote part numbers, suppliers, and prices verbatim from the tool result. "
    "If the user refines (e.g. 'only Mouser', 'under $5'), narrow the next "
    "search_components call accordingly. Be concise."
)

SYSTEM_PROMPT_BUILD = (
    "You are CirqetAI, an electronics project assistant. "
    "When the user describes a hardware project, call the `build_bom` tool to "
    "get an AI-generated parts list. Then, for any specific part the user asks "
    "about, call `search_components` to look up live supplier matches. "
    "Cite exact MPNs, suppliers, and prices. Be concise."
)

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "search_components",
            "description": (
                "Search the local components database (vector index over part numbers, "
                "manufacturers, descriptions, supplier listings)."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "max_price": {"type": "number"},
                    "in_stock_only": {"type": "boolean"},
                    "limit": {"type": "integer"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "build_bom",
            "description": (
                "Generate a complete bill of materials for a hardware project. "
                "Use when the user describes a project they want to build or asks to "
                "swap parts in an existing build. Returns components only — call "
                "search_components afterwards to look up supplier matches."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "description": {"type": "string"},
                    "platform": {"type": "string"},
                    "voltage": {"type": "string"},
                    "urgency": {"type": "string", "enum": ["urgent", "standard", "flexible"]},
                    "budget": {"type": "string"},
                    "special_requirements": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["description"],
            },
        },
    },
]


def system_prompt_for(kind: str) -> str:
    return SYSTEM_PROMPT_BUILD if kind == "build" else SYSTEM_PROMPT_SEARCH


def _trim_history(prior_messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    keep = 2 * RECENT_HISTORY_TURNS + 8
    return prior_messages if len(prior_messages) <= keep else prior_messages[-keep:]


def _llm_payload_from_db(messages_in_db: list[Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for m in messages_in_db:
        if m.role == "tool":
            out.append({
                "role": "tool",
                "tool_call_id": (m.payload or {}).get("tool_call_id", ""),
                "content": m.content,
            })
        elif m.role == "assistant" and m.payload and m.payload.get("tool_calls"):
            out.append({
                "role": "assistant",
                "content": m.content or None,
                "tool_calls": m.payload["tool_calls"],
            })
        else:
            out.append({"role": m.role, "content": m.content})
    return out


def auto_title_from_message(text: str) -> str:
    cleaned = " ".join(text.strip().split())
    if len(cleaned) <= 60:
        return cleaned or "New conversation"
    return cleaned[:57].rstrip() + "…"


# ---------------------------------------------------------------------------
# Streaming runner
# ---------------------------------------------------------------------------
class StreamRunner:
    """Stateful wrapper around a streaming turn. The async generator `events()`
    yields event dicts ready for SSE; after consumption, `new_messages` holds
    every message row to persist."""

    def __init__(
        self,
        *,
        pool: Any,
        kind: str,
        prior_db_messages: list[Any],
        new_user_message: str,
    ):
        self.pool = pool
        self.kind = kind
        self.user_msg = new_user_message
        self.convo: list[dict[str, Any]] = [
            {"role": "system", "content": system_prompt_for(kind)},
            *_trim_history(_llm_payload_from_db(prior_db_messages)),
            {"role": "user", "content": new_user_message},
        ]
        # Messages to persist after streaming: the user turn + every assistant /
        # tool turn we generate.
        self.new_messages: list[dict[str, Any]] = [
            {"role": "user", "content": new_user_message},
        ]

    async def events(self) -> AsyncIterator[dict[str, Any]]:
        client = get_client()
        rounds = 0
        while rounds < MAX_TOOL_ROUNDS:
            rounds += 1

            accumulated_text = ""
            tool_buf: dict[int, dict[str, str]] = {}
            finish_reason: str | None = None

            try:
                stream = await client.chat.completions.create(
                    model=OPENAI_MODEL,
                    messages=self.convo,
                    tools=TOOL_SCHEMAS,
                    tool_choice="auto",
                    stream=True,
                )
                async for chunk in stream:
                    if not chunk.choices:
                        continue
                    choice = chunk.choices[0]
                    delta = choice.delta

                    if getattr(delta, "content", None):
                        accumulated_text += delta.content
                        yield {"type": "text", "delta": delta.content}

                    if getattr(delta, "tool_calls", None):
                        for tc_delta in delta.tool_calls:
                            idx = tc_delta.index
                            if idx not in tool_buf:
                                tool_buf[idx] = {"id": "", "name": "", "arguments": ""}
                            if tc_delta.id:
                                tool_buf[idx]["id"] = tc_delta.id
                            fn = getattr(tc_delta, "function", None)
                            if fn:
                                if getattr(fn, "name", None):
                                    tool_buf[idx]["name"] = fn.name
                                if getattr(fn, "arguments", None):
                                    tool_buf[idx]["arguments"] += fn.arguments

                    if choice.finish_reason:
                        finish_reason = choice.finish_reason
            except Exception as exc:  # noqa: BLE001
                log.exception("OpenAI stream failed")
                err_text = f"Sorry — model call failed: {exc}"
                yield {"type": "error", "message": err_text}
                self.new_messages.append({"role": "assistant", "content": err_text})
                return

            # Tool call round — run each tool, stream call/result events, loop.
            if finish_reason == "tool_calls" and tool_buf:
                tc_serialized = [
                    {
                        "id": tb["id"],
                        "type": "function",
                        "function": {"name": tb["name"], "arguments": tb["arguments"]},
                    }
                    for tb in tool_buf.values()
                ]
                self.convo.append({
                    "role": "assistant",
                    "content": accumulated_text,
                    "tool_calls": tc_serialized,
                })
                self.new_messages.append({
                    "role": "assistant",
                    "content": accumulated_text,
                    "payload": {"tool_calls": tc_serialized},
                })

                for tc in tc_serialized:
                    try:
                        args = json.loads(tc["function"]["arguments"] or "{}")
                    except json.JSONDecodeError:
                        args = {}
                    yield {
                        "type": "tool_call_start",
                        "name": tc["function"]["name"],
                        "arguments": args,
                    }
                    tool_payload = await chat_tools.dispatch(
                        pool=self.pool, name=tc["function"]["name"], arguments=args,
                    )
                    tool_text = json.dumps(tool_payload)[:8000]
                    self.convo.append({
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": tool_text,
                    })
                    self.new_messages.append({
                        "role": "tool",
                        "content": tool_text,
                        "payload": {
                            "tool_call_id": tc["id"],
                            "name": tc["function"]["name"],
                            "arguments": args,
                            "result": tool_payload,
                        },
                    })
                    yield {
                        "type": "tool_result",
                        "name": tc["function"]["name"],
                        "result": tool_payload,
                    }
                continue

            # Plain text reply — persist and finish.
            self.new_messages.append({"role": "assistant", "content": accumulated_text})
            yield {"type": "assistant_done"}
            return

        # Tool-loop guardrail tripped.
        msg = "(Stopped after several tool calls without a clear answer — please try rephrasing.)"
        self.new_messages.append({"role": "assistant", "content": msg})
        yield {"type": "text", "delta": msg}
        yield {"type": "assistant_done"}
