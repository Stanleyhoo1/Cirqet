"""Tool implementations exposed to the LLM via tool-calling.

Each public coroutine matches the JSON schema declared in services.llm.TOOL_SCHEMAS
and returns a dict that gets JSON-serialized back to the model.

Keep payloads small: the model pays for every token it sees, and our context
window is precious. Trim to ~10 results, ~3 alternative listings each.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any

from ingestion.db import text_search_components

log = logging.getLogger(__name__)


_KEYWORD_SYSTEM_PROMPT = (
    "Extract concise search keywords from the user's natural-language "
    "request for an electronics component. Return JSON of the shape "
    "{\"keywords\": [\"...\"]} with 2-6 short tokens — component types, "
    "values, key specs. Lowercase. No prose. Skip filler words like "
    "'need', 'find', 'looking for'. Don't invent manufacturer brands.\n\n"
    "Examples:\n"
    "  'i need a 10k resistor in 0603' -> {\"keywords\": [\"10k\", \"resistor\", \"0603\"]}\n"
    "  'something to drive a stepper motor' -> {\"keywords\": [\"stepper\", \"motor\", \"driver\"]}\n"
    "  'cheap bluetooth module for arduino' -> {\"keywords\": [\"bluetooth\", \"module\"]}"
)

_KEYWORD_TIMEOUT_SECONDS = 10.0


def _fallback_keywords(query: str) -> list[str]:
    """Last-resort keyword extraction if the LLM call fails or returns junk.

    Splits on word characters, drops single-letter and obviously-noise tokens,
    keeps up to 6.
    """
    stop = {
        "i", "a", "the", "an", "to", "for", "of", "and", "or", "with", "on",
        "in", "is", "it", "at", "be", "by", "this", "that", "we", "my", "me",
        "need", "want", "find", "looking", "search", "please", "some", "any",
    }
    tokens = re.findall(r"[A-Za-z0-9.\-]{2,}", query.lower())
    out: list[str] = []
    for t in tokens:
        if t in stop:
            continue
        if t not in out:
            out.append(t)
        if len(out) >= 6:
            break
    return out


async def _extract_keywords(query: str) -> list[str]:
    """Quick LLM call → list of search terms. Falls back to local tokenizer."""
    from app.services.llm import OPENAI_MODEL, get_client

    client = get_client()
    try:
        resp = await asyncio.wait_for(
            client.chat.completions.create(
                model=OPENAI_MODEL,
                messages=[
                    {"role": "system", "content": _KEYWORD_SYSTEM_PROMPT},
                    {"role": "user", "content": query},
                ],
                response_format={"type": "json_object"},
            ),
            timeout=_KEYWORD_TIMEOUT_SECONDS,
        )
    except (asyncio.TimeoutError, Exception):  # noqa: BLE001
        log.exception("Keyword extraction failed; using fallback tokenizer")
        return _fallback_keywords(query)

    raw = resp.choices[0].message.content or "{}"
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return _fallback_keywords(query)

    kws = data.get("keywords") if isinstance(data, dict) else None
    if not isinstance(kws, list):
        return _fallback_keywords(query)

    out: list[str] = []
    for kw in kws:
        if not isinstance(kw, str):
            continue
        s = kw.strip().lower()
        if len(s) >= 2 and s not in out:
            out.append(s)
        if len(out) >= 6:
            break
    return out or _fallback_keywords(query)


def _price_to_float(v: Any) -> float | None:
    """Postgres NUMERIC comes back as Decimal, which `json.dumps` can't
    serialize. Coerce to float (or None) before the row hits the SSE writer."""
    if v is None:
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _best_listing(listings: list[dict]) -> dict | None:
    """Pick the cheapest in-stock listing (or cheapest overall if none in stock)."""
    if not listings:
        return None
    in_stock = [l for l in listings if (l.get("stock_qty") or 0) > 0]
    pool = sorted(
        in_stock or listings,
        key=lambda l: (l.get("unit_price") if l.get("unit_price") is not None else float("inf")),
    )
    l = pool[0]
    return {
        "supplier": l.get("supplier"),
        "supplier_pn": l.get("supplier_pn"),
        "price": _price_to_float(l.get("unit_price")),
        "stock": l.get("stock_qty"),
        "product_url": l.get("product_url"),
    }


def _trim_search_row(r: dict, *, listing_limit: int = 5) -> dict[str, Any]:
    """Compact a DB row into the shape the chat frontend expects."""
    listings = r.get("listings") or []
    return {
        "id": r.get("id"),
        "mpn": r.get("mpn"),
        "manufacturer": r.get("manufacturer"),
        "category": r.get("category"),
        "description": (r.get("description") or "")[:280],
        "datasheet_url": r.get("datasheet_url"),
        "image_url": r.get("image_url"),
        "best": _best_listing(listings),
        "listings": [
            {
                "supplier": l.get("supplier"),
                "supplier_pn": l.get("supplier_pn"),
                "price": _price_to_float(l.get("unit_price")),
                "stock": l.get("stock_qty"),
                "product_url": l.get("product_url"),
            }
            for l in listings[:listing_limit]
        ],
        "specs": r.get("specs") or {},
    }


async def search_components(
    *,
    pool: Any,
    query: str,
    max_price: float | None = None,
    in_stock_only: bool | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    """Lightweight chat-tool search.

    Pipeline: LLM keyword extraction → text/trigram DB query → trimmed rows.
    Embeddings used to be in the loop here but reliably wedged the chat
    stream (15s timeout × 2 retries on the OpenAI embeddings endpoint, plus
    a slow vector + trigram hybrid query). The user's spec for this tool is
    explicitly "quick API call to an LLM to get search terms, then a DB
    query using those terms" — keep it that way.
    """
    if not query or not query.strip():
        return {"error": "query is required", "results": [], "count": 0}

    raw_query = query.strip()
    keywords = await _extract_keywords(raw_query)
    if not keywords:
        return {"results": [], "count": 0, "keywords": []}

    try:
        rows = await text_search_components(
            pool,
            keywords,
            limit=min(int(limit or 10), 25),
            max_price=max_price,
            min_stock=1 if in_stock_only else None,
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("text_search_components failed in chat tool")
        return {"error": f"search failed: {exc}", "results": [], "count": 0}

    trimmed = [_trim_search_row(r) for r in rows]
    return {"results": trimmed, "count": len(trimmed), "keywords": keywords}


_BOM_SYSTEM_PROMPT = (
    "You are an electronics engineer compiling a generic Bill of Materials "
    "(BOM) for a hardware project.\n\n"
    "OUTPUT — return a single JSON object of the shape:\n"
    "{ \"components\": [ { \"type\", \"quantity\", \"role\", \"reasoning\" }, ... ] }\n\n"
    "RULES:\n"
    "- `type` is a GENERIC component type with rough specs when relevant. "
    "Examples: 'DC motor 6V 100mA', 'BLE SoC', '10kΩ 0603 resistor', "
    "'Lithium battery charger IC', 'I2C OLED 128x64'. "
    "DO NOT include manufacturer part numbers (no 'NRF52810-QFAA', no 'L298N'). "
    "DO NOT name suppliers. Stay generic so a separate sourcing step can "
    "search for matching real parts.\n"
    "- `quantity` is a positive integer.\n"
    "- `role` is a short label of what the part does in the project, "
    "e.g. 'Main MCU', 'Motor driver', 'Power regulator', 'Status LED'.\n"
    "- `reasoning` is 1-3 sentences explaining why this part is needed and "
    "what it specifically does in THIS project. Reference the user's "
    "constraints (platform, power, budget, special requirements) when relevant.\n"
    "- Include only components actually needed by this project. Don't pad with "
    "unrelated boilerplate. Adjust the list to the user's skill level if they "
    "mention one.\n"
    "- Reply with JSON only — no prose, no markdown."
)


def _format_constraints(
    *,
    platform: str | None,
    voltage: str | None,
    urgency: str,
    budget: str | None,
    special_requirements: list[str] | None,
) -> str:
    lines: list[str] = []
    if platform:
        lines.append(f"- Platform: {platform}")
    if voltage:
        lines.append(f"- Power source: {voltage}")
    if urgency and urgency != "standard":
        lines.append(f"- Urgency: {urgency}")
    if budget:
        lines.append(f"- Budget: {budget}")
    if special_requirements:
        lines.append(f"- Special requirements: {', '.join(special_requirements)}")
    return "\n".join(lines) if lines else "(no extra constraints)"


async def build_bom(
    *,
    pool: Any,  # noqa: ARG001 — kept for dispatcher signature symmetry
    description: str,
    platform: str | None = None,
    voltage: str | None = None,
    urgency: str = "standard",
    budget: str | None = None,
    special_requirements: list[str] | None = None,
) -> dict[str, Any]:
    """Generate a generic BOM (component types + roles + quantities + reasoning).

    Returns: { components: [ { type, quantity, role, reasoning, required, specs } ] }

    Sourcing real supplier listings is a separate step — the user runs
    `/api/find-parts` from the Project Builder UI, and that route persists
    a `find_parts` tool turn into the same chat session. The chat view
    renders both: this BOM summary on top, the find-parts PartCards below.
    """
    if not description or not description.strip():
        return {"error": "description is required", "components": [], "count": 0}

    # Local import — avoid a circular dep with services.llm.
    from app.services.llm import OPENAI_MODEL, OPENAI_STREAM_TIMEOUT_SECONDS, get_client

    client = get_client()
    constraints_text = _format_constraints(
        platform=platform,
        voltage=voltage,
        urgency=urgency,
        budget=budget,
        special_requirements=special_requirements,
    )
    user_msg = (
        f"Project description:\n{description.strip()}\n\n"
        f"Constraints:\n{constraints_text}"
    )

    t0 = asyncio.get_event_loop().time()
    try:
        resp = await client.chat.completions.create(
            model=OPENAI_MODEL,
            messages=[
                {"role": "system", "content": _BOM_SYSTEM_PROMPT},
                {"role": "user", "content": user_msg},
            ],
            response_format={"type": "json_object"},
            timeout=OPENAI_STREAM_TIMEOUT_SECONDS,
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("OpenAI build_bom call failed after %.1fs",
                      asyncio.get_event_loop().time() - t0)
        return {"error": f"BOM generation failed: {exc}", "components": []}
    log.info("build_bom: OpenAI generation took %.1fs",
             asyncio.get_event_loop().time() - t0)

    raw = resp.choices[0].message.content or "{}"
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        log.warning("build_bom: model returned invalid JSON: %r", raw[:200])
        return {"error": "Model returned invalid JSON", "components": []}

    raw_components = data.get("components") if isinstance(data, dict) else None
    if not isinstance(raw_components, list):
        return {"error": "Invalid components response", "components": []}

    components: list[dict[str, Any]] = []
    for c in raw_components:
        if not isinstance(c, dict):
            continue
        ctype = c.get("type")
        if not ctype or not str(ctype).strip():
            continue
        try:
            qty = int(c.get("quantity") or 1)
        except (TypeError, ValueError):
            qty = 1
        components.append({
            "type": str(ctype).strip(),
            "quantity": max(1, qty),
            "role": (c.get("role") or None) and str(c["role"]).strip(),
            "reasoning": (c.get("reasoning") or None) and str(c["reasoning"]).strip(),
            "required": True,
            "specs": {},
        })

    return {"components": components, "count": len(components)}


# ---------------------------------------------------------------------------
# Dispatcher
# ---------------------------------------------------------------------------
async def dispatch(*, pool: Any, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "search_components":
        return await search_components(pool=pool, **arguments)
    if name == "build_bom":
        return await build_bom(pool=pool, **arguments)
    return {"error": f"Unknown tool: {name}"}
