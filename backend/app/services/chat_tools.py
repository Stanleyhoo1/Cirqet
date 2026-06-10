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
    "{\"keywords\": [\"...\"]} with 2-8 short tokens — component types, "
    "values, key specs, AND any product-family designators (revision "
    "numbers like 'r1', model suffixes like 's3', '4b', wireless variants "
    "like 'wifi', 'ble', and role hints like 'main' / 'shield' / 'display' "
    "if present). Keep these designators because they're how we tell "
    "'Arduino GIGA R1 WiFi' apart from 'Arduino GIGA Display Shield'. "
    "Lowercase. No prose. Skip filler words like 'need', 'find', 'looking "
    "for'. Don't invent manufacturer brands.\n\n"
    "EXPANSION FOR SHORT BRAND/FAMILY QUERIES — IMPORTANT:\n"
    "When the user types a SHORT brand/product family name (1-3 tokens, no "
    "specific revision or variant given), expand it to the canonical "
    "FLAGSHIP part's tokens. Without this expansion the search ranks "
    "accessories (antennas, shields, breakouts) on equal footing with the "
    "actual main board because they share the same generic tokens. The "
    "user almost always means the flagship part. Examples below show the "
    "expanded form; produce that, not the bare query.\n\n"
    "Examples:\n"
    "  'i need a 10k resistor in 0603' -> {\"keywords\": [\"10k\", \"resistor\", \"0603\"]}\n"
    "  'something to drive a stepper motor' -> {\"keywords\": [\"stepper\", \"motor\", \"driver\"]}\n"
    "  'cheap bluetooth module for arduino' -> {\"keywords\": [\"bluetooth\", \"module\"]}\n"
    "  'arduino giga' -> {\"keywords\": [\"arduino\", \"giga\", \"r1\", \"wifi\", \"board\"]}\n"
    "  'Arduino GIGA R1 WiFi main board' -> {\"keywords\": [\"arduino\", \"giga\", \"r1\", \"wifi\", \"board\"]}\n"
    "  'esp32' -> {\"keywords\": [\"esp32\", \"wroom\", \"dev\", \"board\"]}\n"
    "  'esp32-s3 dev kit' -> {\"keywords\": [\"esp32\", \"s3\", \"dev\", \"kit\"]}\n"
    "  'raspberry pi' -> {\"keywords\": [\"raspberry\", \"pi\", \"5\", \"model\", \"b\"]}\n"
    "  'pi pico' -> {\"keywords\": [\"raspberry\", \"pi\", \"pico\", \"rp2040\"]}\n"
    "  'arduino uno' -> {\"keywords\": [\"arduino\", \"uno\", \"r3\", \"board\"]}\n"
    "  'teensy' -> {\"keywords\": [\"teensy\", \"4.1\", \"board\"]}\n"
    "  'Arduino GIGA Display Shield touchscreen' -> {\"keywords\": [\"arduino\", \"giga\", \"display\", \"shield\"]}"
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
        if len(out) >= 8:
            break
    return out


# Deterministic brand/family expansions. Applied AFTER (or in place of) the
# LLM call so even when the model forgets to expand — or the call times out
# and we fall back — short queries like "arduino giga" still rank the
# flagship board above accessories. Keys must be lowercase + space-collapsed.
_BRAND_EXPANSIONS: dict[str, list[str]] = {
    # Arduino
    "arduino giga":      ["arduino", "giga", "r1", "wifi", "board"],
    "arduino uno":       ["arduino", "uno", "r3", "board"],
    "arduino mega":      ["arduino", "mega", "2560", "board"],
    "arduino nano":      ["arduino", "nano", "every", "board"],
    "arduino due":       ["arduino", "due", "board"],
    "arduino leonardo":  ["arduino", "leonardo", "board"],
    "arduino zero":      ["arduino", "zero", "board"],
    "arduino portenta":  ["arduino", "portenta", "h7", "board"],
    # Espressif
    "esp32":             ["esp32", "wroom", "dev", "board"],
    "esp32-s3":          ["esp32", "s3", "dev", "board"],
    "esp32 s3":          ["esp32", "s3", "dev", "board"],
    "esp32-c3":          ["esp32", "c3", "dev", "board"],
    "esp32 c3":          ["esp32", "c3", "dev", "board"],
    "esp8266":           ["esp8266", "nodemcu", "dev", "board"],
    # Raspberry Pi
    "raspberry pi":      ["raspberry", "pi", "5", "model", "b"],
    "raspberry pi 5":    ["raspberry", "pi", "5", "model", "b"],
    "raspberry pi 4":    ["raspberry", "pi", "4", "model", "b"],
    "pi pico":           ["raspberry", "pi", "pico", "rp2040"],
    "raspberry pi pico": ["raspberry", "pi", "pico", "rp2040"],
    # Other popular boards
    "teensy":            ["teensy", "4.1", "board"],
    "stm32 nucleo":      ["stm32", "nucleo", "board"],
    "stm32 discovery":   ["stm32", "discovery", "board"],
    "feather":           ["adafruit", "feather", "board"],
    "metro":             ["adafruit", "metro", "board"],
    "qt py":             ["adafruit", "qt", "py", "board"],
}


def _maybe_brand_expand(query: str, current: list[str]) -> list[str]:
    """If `query` matches a known short brand/family pattern, ensure the
    canonical flagship tokens are present. Merge rather than replace so any
    extra tokens the LLM extracted ('8mb', '0603', '5v') survive.
    """
    key = " ".join(query.lower().strip().split())
    expansion = _BRAND_EXPANSIONS.get(key)
    if not expansion:
        return current
    seen = {kw.lower() for kw in current}
    merged = list(current)
    for kw in expansion:
        if kw.lower() not in seen:
            merged.append(kw)
            seen.add(kw.lower())
    return merged[:8]


async def _extract_keywords(query: str) -> list[str]:
    """Quick LLM call → list of search terms. Falls back to local tokenizer.

    For known short brand/family queries (e.g. 'arduino giga'), a
    deterministic expansion is applied after the LLM step so the flagship
    tokens are always present even if the model returned just the bare
    tokens. This stops antennas / accessories outranking the actual main
    board on tied match_count.
    """
    # Fast path: if the query is exactly a known brand/family pattern,
    # skip the LLM round-trip entirely and use the canonical tokens.
    # The LLM was unreliable here anyway (sometimes expanded, sometimes
    # not) and this saves ~1-2 s on the most common short-query case.
    expansion_key = " ".join(query.lower().strip().split())
    if expansion_key in _BRAND_EXPANSIONS:
        return list(_BRAND_EXPANSIONS[expansion_key])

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
        return _maybe_brand_expand(query, _fallback_keywords(query))

    raw = resp.choices[0].message.content or "{}"
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return _maybe_brand_expand(query, _fallback_keywords(query))

    kws = data.get("keywords") if isinstance(data, dict) else None
    if not isinstance(kws, list):
        return _maybe_brand_expand(query, _fallback_keywords(query))

    out: list[str] = []
    for kw in kws:
        if not isinstance(kw, str):
            continue
        s = kw.strip().lower()
        if len(s) >= 2 and s not in out:
            out.append(s)
        if len(out) >= 8:
            break
    return _maybe_brand_expand(query, out or _fallback_keywords(query))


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
    except Exception:  # noqa: BLE001
        log.exception("text_search_components failed in chat tool")
        return {"error": "search failed — try again or rephrase.", "results": [], "count": 0}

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
    "- GROUP IDENTICAL PARTS. If the project needs N copies of the same "
    "physical component for symmetric or repeated roles (e.g. left + right "
    "drive motors, four LEDs of the same color, pull-up resistors on three "
    "lines), emit ONE entry with `quantity`=N and a unified `role` "
    "describing the combined purpose. Examples:\n"
    "    - WRONG: two entries `'DC motor 6V'` quantity 1, role 'Left wheel' "
    "and `'DC motor 6V'` quantity 1, role 'Right wheel'.\n"
    "    - RIGHT: one entry `'DC motor 6V'` quantity 2, role 'Drive both "
    "wheels'.\n"
    "  Only split into separate entries when the parts genuinely differ "
    "(different specs, different package, different supplier role).\n"
    "- Include only components actually needed by this project. Don't pad with "
    "unrelated boilerplate. Adjust the list to the user's skill level if they "
    "mention one.\n"
    "- ASSUME the user already has ubiquitous workshop / desk-drawer items "
    "and DO NOT include them. Examples to skip by default:\n"
    "    - USB-A/USB-C/micro-USB cables, generic power cords, wall-warts\n"
    "    - jumper wires, breadboards, header pins, hookup wire, solder\n"
    "    - common alkaline cells (AA, AAA, 9V) and standard battery "
    "holders, unless the project specifically calls for an unusual cell "
    "(LiPo, CR2032, 18650) or a custom holder\n"
    "    - hand tools and consumables (multimeters, soldering irons, "
    "heat-shrink, electrical tape)\n"
    "  Only include one of these if the user explicitly asked for it OR if "
    "the project genuinely depends on a non-generic variant (e.g. a "
    "specific USB-PD cable rated for 100W, a specific JST-PH 2-pin "
    "battery connector, a 9V→barrel-jack power adapter at a particular "
    "polarity).\n"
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
    except Exception:  # noqa: BLE001
        log.exception("OpenAI build_bom call failed after %.1fs",
                      asyncio.get_event_loop().time() - t0)
        return {"error": "BOM generation failed — please try again.", "components": []}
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
# finalize_build — render the current full component list with chosen / suggested matches
# ---------------------------------------------------------------------------
async def _lookup_chosen_part(pool: Any, mpn: str) -> dict[str, Any] | None:
    """Find a specific part the user has previously chosen.

    Tries exact MPN match first (case-insensitive), then falls back to a
    text search using the MPN as a keyword. Returns the trimmed search-row
    shape so the frontend can reuse the same card component.
    """
    if not mpn or not mpn.strip():
        return None
    rows = await text_search_components(pool, [mpn.strip()], limit=4)
    if not rows:
        return None
    # Prefer an exact (case-insensitive) MPN match if one exists in the
    # candidate pool — text search ranks by trigram similarity, which can
    # demote the exact match below a near-miss with a richer description.
    target = mpn.strip().lower()
    for r in rows:
        row_mpn = (r.get("mpn") or "").strip().lower()
        if row_mpn == target:
            return _trim_search_row(r, listing_limit=5)
    return _trim_search_row(rows[0], listing_limit=5)


def _norm(s: Any) -> str:
    """Lowercase + strip + collapse whitespace, for stable dict keys."""
    if not isinstance(s, str):
        return ""
    return " ".join(s.lower().split())


def _extract_prior_chosen_map(prior_messages: list[Any]) -> dict[str, str]:
    """Walk prior messages and extract the most-recent chosen MPN per
    component slot. The slot key is `type|role` (lowercased) — same key
    we'll use to match against the current call's components.

    Latest wins: walking forward and overwriting means the most recent
    `finalize_build` (or `search_components` follow-up) for a given slot
    is the one that sticks. If the user swaps the MCU, the new MPN
    overrides the old one.

    Sources scanned (in order, all are forward-walked):
      - `finalize_build` tool results — every chosen/suggested match.
      - `search_components` tool results — the TOP result is treated as
        the de-facto pick if the model later references that turn.
        (We're permissive: the model still controls explicit override
        via `chosen_mpn`, so picking up a search_components top result
        only matters when the model leaves chosen_mpn blank for a slot
        that has no prior finalize_build entry.)
    """
    chosen: dict[str, str] = {}
    if not prior_messages:
        return chosen
    for m in prior_messages:
        # DB-shaped messages: have `.role`, `.payload` attrs (SQLAlchemy
        # rows). Dict-shaped (this_turn_messages) have ['role'], ['payload'].
        role = getattr(m, "role", None) if not isinstance(m, dict) else m.get("role")
        payload = getattr(m, "payload", None) if not isinstance(m, dict) else m.get("payload")
        if role != "tool" or not isinstance(payload, dict):
            continue
        name = payload.get("name")
        result = payload.get("result")
        if not isinstance(result, dict):
            continue
        if name == "finalize_build":
            for c in (result.get("components") or []):
                if not isinstance(c, dict):
                    continue
                ctype = _norm(c.get("type"))
                crole = _norm(c.get("role"))
                if not ctype:
                    continue
                key = f"{ctype}|{crole}"
                # Prefer chosen_mpn the model passed; fall back to the
                # match's mpn so an inherited 'chosen' row keeps its
                # identity even if chosen_mpn wasn't echoed back.
                mpn = c.get("chosen_mpn")
                if not mpn:
                    match = c.get("match") or {}
                    if isinstance(match, dict):
                        mpn = match.get("mpn")
                if isinstance(mpn, str) and mpn.strip():
                    chosen[key] = mpn.strip()
    return chosen


async def _resolve_finalize_component(
    pool: Any,
    item: dict[str, Any],
    *,
    prior_chosen: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Resolve one finalize_build component.

    Selection precedence (first match wins):
      1. `chosen_mpn` set on this call          → the model is explicitly
                                                  choosing/changing the part.
      2. `prior_chosen[type|role]` exists       → user already locked in a
                                                  pick on a previous turn —
                                                  carry it forward so the
                                                  list stays stable.
      3. `search_query` set                     → model wants a fresh search.
      4. fallback to type+role text search.

    Outcomes: status ∈ {'chosen', 'suggested', 'missing'}.
    """
    ctype = (item.get("type") or "").strip()
    role = (item.get("role") or "").strip() or None
    reasoning = (item.get("reasoning") or "").strip() or None
    try:
        qty = int(item.get("quantity") or 1)
    except (TypeError, ValueError):
        qty = 1
    qty = max(1, qty)

    chosen_mpn = (item.get("chosen_mpn") or "").strip() or None
    search_query = (item.get("search_query") or "").strip() or None

    # Inherit a previously-locked choice when the model didn't explicitly
    # set one. This keeps the list stable across calls — the user's first
    # pick stays locked unless overridden.
    inherited = False
    if not chosen_mpn and prior_chosen:
        slot_key = f"{_norm(ctype)}|{_norm(role)}"
        prior_mpn = prior_chosen.get(slot_key)
        if prior_mpn:
            chosen_mpn = prior_mpn
            inherited = True

    base = {
        "type": ctype or "—",
        "role": role,
        "quantity": qty,
        "reasoning": reasoning,
        "chosen_mpn": chosen_mpn,
        "inherited": inherited,
    }

    if chosen_mpn:
        match = await _lookup_chosen_part(pool, chosen_mpn)
        if match is not None:
            return {**base, "status": "chosen", "match": match}
        # Fall through to a context search — the user said they picked it,
        # but we don't have it in our DB; surface the closest alternative
        # rather than leaving the row empty.

    query_text = search_query or " ".join(p for p in [ctype, role] if p)
    if not query_text.strip():
        return {**base, "status": "missing", "match": None}

    keywords = _fallback_keywords(query_text)
    if not keywords:
        return {**base, "status": "missing", "match": None}

    try:
        rows = await text_search_components(pool, keywords, limit=6)
    except Exception:  # noqa: BLE001
        log.exception("finalize_build: text search failed for %r", query_text)
        rows = []

    if not rows:
        return {**base, "status": "missing", "match": None}

    return {
        **base,
        "status": "suggested",
        "match": _trim_search_row(rows[0], listing_limit=5),
    }


def _merge_role(existing: str | None, addition: str | None) -> str | None:
    """Combine two role labels for grouped duplicates. Drops exact dupes
    (case-insensitive) and joins distinct labels with ' / '."""
    e = (existing or "").strip()
    a = (addition or "").strip()
    if not e:
        return a or None
    if not a:
        return e or None
    if e.lower() == a.lower():
        return e
    # Avoid pathological growth — cap at three labels joined.
    parts = [p.strip() for p in e.split(" / ") if p.strip()]
    if a.lower() not in {p.lower() for p in parts}:
        parts.append(a)
    return " / ".join(parts[:3])


def _dedup_resolved(resolved: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group resolved components that resolve to the same physical part.

    Two cards merge when:
      - both have a match and the matched MPN is the same (case-insensitive)
        — the user's left-wheel motor and right-wheel motor settle on the
        same part, so render one card with quantity=2 and roles joined.
      - both are 'missing' for the same (type, role) — pathological case
        where the model duplicated an unfilled slot.

    We preserve the FIRST occurrence's status/match/reasoning so the
    answer is deterministic; quantity is summed, role labels are merged.
    """
    out: list[dict[str, Any]] = []
    by_key: dict[str, int] = {}  # group key → index in `out`
    for r in resolved:
        match = r.get("match") if isinstance(r.get("match"), dict) else None
        match_mpn = _norm((match or {}).get("mpn")) if match else ""
        if match_mpn:
            key = f"mpn:{match_mpn}"
        else:
            key = f"slot:{_norm(r.get('type'))}|{_norm(r.get('role'))}"

        if key in by_key:
            target = out[by_key[key]]
            target["quantity"] = int(target.get("quantity") or 1) + int(r.get("quantity") or 1)
            target["role"] = _merge_role(target.get("role"), r.get("role"))
            # Keep the first reasoning (model writes its primary rationale on
            # the first instance); only adopt the second if the first was empty.
            if not target.get("reasoning") and r.get("reasoning"):
                target["reasoning"] = r["reasoning"]
        else:
            by_key[key] = len(out)
            out.append(dict(r))
    return out


async def finalize_build(
    *,
    pool: Any,
    components: list[dict[str, Any]] | None = None,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Render the user's current finalized component list.

    For each entry:
      - `chosen_mpn` set → look the part up and display it (chosen).
      - `chosen_mpn` blank but a previous turn already locked this slot →
        inherit that MPN (chosen). This is what keeps the list stable
        across repeated 'show me the final list' asks.
      - `chosen_mpn` blank with `search_query` set → run a search.
      - fallback → text search over type+role.

    Then dedup: components that resolve to the same physical part are
    grouped (quantities summed, roles merged) so two motors driving
    left/right wheels render as one card with qty=2.
    """
    if not isinstance(components, list) or not components:
        return {"error": "components is required", "components": [], "count": 0}

    items = [c for c in components if isinstance(c, dict)][:24]
    if not items:
        return {"error": "no valid components", "components": [], "count": 0}

    prior_messages: list[Any] = []
    if isinstance(context, dict):
        pm = context.get("prior_messages")
        if isinstance(pm, list):
            prior_messages.extend(pm)
        ttm = context.get("this_turn_messages")
        if isinstance(ttm, list):
            prior_messages.extend(ttm)
    prior_chosen = _extract_prior_chosen_map(prior_messages)

    resolved = await asyncio.gather(
        *(_resolve_finalize_component(pool, it, prior_chosen=prior_chosen) for it in items),
        return_exceptions=False,
    )

    deduped = _dedup_resolved(list(resolved))
    return {"components": deduped, "count": len(deduped)}


# ---------------------------------------------------------------------------
# Dispatcher
# ---------------------------------------------------------------------------
# Whitelist the kwargs each tool accepts so a model that hallucinates an
# extra field can't pass it through to the Python function. Without this, a
# rogue or compromised model output could try to slip in keys like `pool=`
# (already passed) or trigger TypeErrors that surface as 500s.
_TOOL_ALLOWED_ARGS: dict[str, set[str]] = {
    "search_components": {"query", "max_price", "in_stock_only", "limit"},
    "build_bom": {
        "description", "platform", "voltage", "urgency", "budget", "special_requirements",
    },
    "finalize_build": {"components"},
}


def _filter_args(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    allowed = _TOOL_ALLOWED_ARGS.get(name, set())
    if not isinstance(arguments, dict):
        return {}
    return {k: v for k, v in arguments.items() if k in allowed}


async def dispatch(
    *,
    pool: Any,
    name: str,
    arguments: dict[str, Any],
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    safe_args = _filter_args(name, arguments)
    if name == "search_components":
        return await search_components(pool=pool, **safe_args)
    if name == "build_bom":
        return await build_bom(pool=pool, **safe_args)
    if name == "finalize_build":
        return await finalize_build(pool=pool, context=context, **safe_args)
    return {"error": f"Unknown tool: {name}"}
