"""OpenAI integration for the chat feature.

`StreamRunner.events()` is an async generator that yields SSE-ready event
dicts for one chat turn. The OpenAI request itself is non-streaming — we
make a single completion call per round, surface the full response, then
optionally loop to dispatch tools. The route handler wraps each event in
`data: {...}\n\n` and pipes them to the client.
"""
from __future__ import annotations

import asyncio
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

# Hard ceiling so a misbehaving tool can never wedge the chat stream — the
# frontend would sit on "Searching components…" forever otherwise.
TOOL_DISPATCH_TIMEOUT_SECONDS = 90.0

# Per-call timeout on each OpenAI request. Without this the SDK falls back
# to its 600 s default, so a stalled connection feels like a permanent hang
# to the user.
OPENAI_STREAM_TIMEOUT_SECONDS = 60.0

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
    "You are CirqetAI, an electronics project assistant.\n\n"

    "TOOL CHOICE — read the user's message carefully. Picking wrong wastes ~30s.\n\n"

    "USE `search_components` (FAST — one semantic DB search) for ANY question "
    "about a SINGLE part, even with constraints, even mid-project.\n"
    "Triggers (this list is binding — match these patterns even if prior turns "
    "discussed a project):\n"
    "  • 'I want a [part]…', 'find a [part]', 'cheapest [part]', 'show me [parts]'\n"
    "  • 'something smaller than X', 'fits in Y', 'under N volts', 'rated for Z amps'\n"
    "  • Swapping or refining one component already mentioned\n"
    "  • Any size/price/spec constraint on a single component type\n\n"

    "USE `build_bom` ONLY when the user describes a NEW multi-component "
    "project to design from scratch, e.g.:\n"
    "  • 'I want to build a BLE bike tracker'\n"
    "  • 'design a solar weather station with LoRa'\n"
    "  • 'generate a BOM for my air-quality monitor'\n"
    "If the user already has a project in context and asks about ONE part, "
    "still use search_components — do NOT regenerate the BOM.\n\n"

    "RESOLVING REAL-WORLD CONSTRAINTS:\n"
    "When the user references a familiar object as a size/spec proxy "
    "(e.g. 'smaller than an AirPods case', 'fits a coin-cell holder', "
    "'tiny like a SOT-23'), use your own knowledge to translate that into "
    "approximate numeric dimensions or specs and bake them into the "
    "`search_components` query string. Examples:\n"
    "  • 'DC motor smaller than an AirPods case' → query: "
    "'small compact DC motor under 50x40x20mm brushed mini'\n"
    "  • 'BLE module that fits a CR2032' → query: "
    "'low-power BLE module under 12mm coin-cell'\n"
    "Never ask the user to clarify a dimension you can reasonably infer.\n\n"

    "REPLY FORMAT:\n"
    "The frontend renders the tool result as interactive cards on its own — "
    "you do not get a chance to reply after the tool runs. Just call the "
    "right tool with a focused query. Any text you emit alongside the "
    "tool call is shown above the cards, so keep it to AT MOST one short "
    "sentence (or omit entirely). DO NOT list MPNs, specs, or prices — the "
    "cards already show them."
)

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "search_components",
            "description": (
                "Search the local components database. The tool extracts keywords "
                "from your query and runs a text/trigram match against part numbers, "
                "manufacturers, descriptions, and categories."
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
                "Generate a generic bill of materials (component types + roles + "
                "quantities + reasoning) for a hardware project. Use when the user "
                "describes a project they want to build or asks to swap parts in an "
                "existing build. Sourcing real supplier listings is a separate "
                "step the user runs from the Project Builder UI; do not call "
                "search_components for the same parts here."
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
    """Quick fallback title — used as a placeholder while the LLM-based
    title resolves, and as the final title if that call fails. Truncates
    on a word boundary, no trailing ellipsis (the ellipsis looked cut off)."""
    cleaned = " ".join(text.strip().split())
    if not cleaned:
        return "New conversation"
    if len(cleaned) <= 40:
        return cleaned
    out = ""
    for w in cleaned.split():
        if len(out) + len(w) + 1 > 40:
            break
        out = (out + " " + w).strip()
    return out or cleaned[:40].rstrip()


_TITLE_SYSTEM_PROMPT = (
    "Generate a short 2-5 word title for a chat about hardware / "
    "electronics. Use Title Case. No quotes, no trailing punctuation, "
    "no emoji. Examples: 'BLE Bike Tracker', 'Solar Weather Station', "
    "'10k 0805 Resistor', 'ESP32 Modules Under $5'. Reply with just "
    "the title."
)


async def suggest_session_title(message: str) -> str:
    """Compress a chat-opening message into a short title via the LLM.
    Used by both search and build kinds. Falls back to
    `auto_title_from_message` on any failure or suspicious output so a
    slow / down model never blocks session creation."""
    text = (message or "").strip()
    if not text:
        return "New conversation"
    try:
        client = get_client()
        resp = await client.chat.completions.create(
            model=OPENAI_MODEL,
            messages=[
                {"role": "system", "content": _TITLE_SYSTEM_PROMPT},
                {"role": "user", "content": text[:1500]},
            ],
            max_completion_tokens=20,
            timeout=OPENAI_STREAM_TIMEOUT_SECONDS,
        )
        raw = (resp.choices[0].message.content or "").strip()
        title = raw.strip().strip('"\'').rstrip(".!?:;").strip()
        if not title or len(title) > 60 or "\n" in title:
            return auto_title_from_message(message)
        return title
    except Exception:  # noqa: BLE001
        log.exception("suggest_session_title failed")
        return auto_title_from_message(message)


# ---------------------------------------------------------------------------
# Turn runner
# ---------------------------------------------------------------------------
class StreamRunner:
    """Stateful wrapper around one chat turn. The async generator `events()`
    yields event dicts for the SSE response; after consumption, `new_messages`
    holds every message row to persist.

    The OpenAI call is non-streaming — we wait for the full completion and
    emit a single `text` event with the whole reply. Streaming the model
    response produced no UX value here (text and tool calls arrive within
    the same request) and made stalls hard to bound in practice."""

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
        # Messages to persist after the turn: the user turn + every assistant
        # / tool turn we generate.
        self.new_messages: list[dict[str, Any]] = [
            {"role": "user", "content": new_user_message},
        ]

    async def events(self) -> AsyncIterator[dict[str, Any]]:
        client = get_client()
        rounds = 0
        while rounds < MAX_TOOL_ROUNDS:
            rounds += 1

            try:
                resp = await client.chat.completions.create(
                    model=OPENAI_MODEL,
                    messages=self.convo,
                    tools=TOOL_SCHEMAS,
                    tool_choice="auto",
                    timeout=OPENAI_STREAM_TIMEOUT_SECONDS,
                )
            except Exception as exc:  # noqa: BLE001
                log.exception("OpenAI call failed")
                err_text = f"Sorry — model call failed: {exc}"
                yield {"type": "error", "message": err_text}
                self.new_messages.append({"role": "assistant", "content": err_text})
                return

            choice = resp.choices[0]
            msg = choice.message
            accumulated_text = msg.content or ""
            finish_reason = choice.finish_reason
            tc_list = msg.tool_calls or []

            if accumulated_text:
                yield {"type": "text", "delta": accumulated_text}

            # Tool call round — run each tool, emit call/result events, loop.
            if finish_reason == "tool_calls" and tc_list:
                tc_serialized = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.function.name,
                            "arguments": tc.function.arguments or "",
                        },
                    }
                    for tc in tc_list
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
                    try:
                        tool_payload = await asyncio.wait_for(
                            chat_tools.dispatch(
                                pool=self.pool,
                                name=tc["function"]["name"],
                                arguments=args,
                            ),
                            timeout=TOOL_DISPATCH_TIMEOUT_SECONDS,
                        )
                    except asyncio.TimeoutError:
                        log.warning(
                            "tool dispatch timed out after %ss: name=%s args=%r",
                            TOOL_DISPATCH_TIMEOUT_SECONDS,
                            tc["function"]["name"],
                            args,
                        )
                        tool_payload = {
                            "error": (
                                f"{tc['function']['name']} timed out after "
                                f"{int(TOOL_DISPATCH_TIMEOUT_SECONDS)}s — try again or rephrase."
                            ),
                            "results": [],
                            "count": 0,
                        }
                    except Exception as exc:  # noqa: BLE001
                        log.exception(
                            "tool dispatch raised: name=%s",
                            tc["function"]["name"],
                        )
                        tool_payload = {
                            "error": f"tool error: {exc}",
                            "results": [],
                            "count": 0,
                        }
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

                # Build sessions: the frontend renders the tool result as
                # interactive cards, so a follow-up LLM text reply adds 5–30 s
                # (and historically hung indefinitely when the model stalled)
                # without giving the user new information. End the turn now.
                # Search sessions still loop so the model can quote prices /
                # MPNs alongside the cards in plain text.
                if self.kind == "build":
                    yield {"type": "assistant_done"}
                    return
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
