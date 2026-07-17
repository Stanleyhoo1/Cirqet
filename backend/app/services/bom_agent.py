"""Agentic BOM generation loop.

Four stages, each streamed back to the client as SSE events:

  1. Planning      — The LLM (OpenAI chat-completions, JSON mode) turns the
                     project description into a structured list of component
                     slots, each with role, criticality rank, hard
                     constraints, and interface notes.
  2. Sourcing      — Iterate slots from most-constrained to most-flexible.
                     Each slot does a semantic search, asks the LLM to pick
                     the best candidate against the running list of already-
                     selected parts (so cross-slot constraints propagate),
                     widens the search up to 3 times if no candidate fits,
                     and finally locks in the pick + extracts its specs as
                     constraints for later slots.
  3. Validation    — Once every slot has a pick, the LLM reviews the whole
                     BOM as a system and reports voltage / protocol /
                     current-budget conflicts.
  4. Resolution    — For each conflict, retry the more flexible slot with
                     the new constraint, or insert a bridging component
                     (level shifter, buffer, etc.). Re-validate. Cap at 5
                     resolution rounds; cap total LLM calls at _MAX_LLM_CALLS.

The runner is an async generator yielding `(event_name, data)` tuples — the
route layer wraps these in SSE frames. Keeping the streaming contract here
means the agent owns the message flow and the route is just a transport.
"""

from __future__ import annotations

import json
import logging
import os
import re
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator

import asyncpg

from app.schemas import CompatibilityIssue, CompatibilityReport, ComponentBuild, PartOption
from app.services.llm import get_client as get_openai_client
from ingestion.search import search_components as ingestion_search_components

log = logging.getLogger(__name__)

# Hard caps — stop runaway loops even when the model keeps proposing new
# parts. A real BOM has 8–15 slots; with 3 sourcing attempts each + a few
# resolution rounds, 60 leaves comfortable headroom without going off-rails.
_MAX_LLM_CALLS = 60
# One pass at validation + resolution. The previous 5-round loop chased
# tail-end conflicts and burned the call budget; one round produces a
# noticeably tighter result and makes "couldn't resolve" warnings explicit
# rather than implied.
_MAX_RESOLUTION_ROUNDS = 1
# Two attempts per slot. First uses the normalized full query; second
# strips everything to the core component type so the DB always returns
# *something*. A third attempt was burning calls without helping in
# practice — if a stripped query returns nothing, no amount of
# rephrasing would have either.
_MAX_SOURCING_ATTEMPTS = 2
# Cap on opportunistic additions per build. Even if the reviewer LLM
# proposes more, only the first two get sourced (FIX 4). The previous
# per-slot suggestion stream was unbounded and routinely tried to add
# decoupling caps to every IC.
_MAX_OPPORTUNISTIC_ADDITIONS = 2
_SEARCH_LIMIT = 10
# Same OpenAI model used by the chat path (configurable via OPENAI_MODEL).
_MODEL = os.getenv("OPENAI_MODEL", "gpt-5.4")

# Defensive filter: even with the prompts updated to keep the agent in the
# electronics-only lane, occasionally the model will still suggest a bracket
# or chassis as an "opportunistic addition". Drop anything matching these
# keywords before it eats an LLM call to source nothing.
_NON_ELECTRONIC_KEYWORDS = (
    "bracket", "mount", "mounting", "chassis", "frame", "enclosure", "case",
    "shaft adapter", "shaft coupler", "coupling", "fastener", "screw", "bolt",
    "nut", "standoff", "wheel hub", "hub", "wheel", "caster", "tread",
    "jumper wire", "jumper kit", "breadboard", "perfboard", "stripboard",
    "heat shrink", "wire bundle", "cable bundle", "3d print", "tool",
)


def _is_non_electronic_role(role: str) -> bool:
    r = role.lower()
    return any(kw in r for kw in _NON_ELECTRONIC_KEYWORDS)


def _sanitize_role(role: str) -> str:
    """Strip non-electronic tails ('… with mounting brackets') from a role.

    The planner sometimes still tacks on assembly hardware to an otherwise
    valid electrical slot ('DC gear motors with mounting brackets'). We
    keep the motor and drop the bracket so the search can actually find a
    motor. If, after stripping, nothing electrical is left ('mounting
    bracket' alone), returns an empty string and the caller drops the slot.
    """
    r = role.strip()
    for kw in _NON_ELECTRONIC_KEYWORDS:
        # Trailing "with / and / + / incl. <bad-keyword> ..." tail.
        r = re.sub(
            rf"\s+(?:with|and|incl(?:uding|\.)?|\+)\s+[^,;()]*?{re.escape(kw)}[^,;()]*",
            "",
            r,
            flags=re.IGNORECASE,
        ).strip()
        # Parenthetical like "DC motor (with bracket)".
        r = re.sub(
            rf"\s*\([^)]*?{re.escape(kw)}[^)]*\)",
            "",
            r,
            flags=re.IGNORECASE,
        ).strip()
    return r


# ---------------------------------------------------------------------------
# Prompts — kept separate per task so each one is tuned for its own job.
# ---------------------------------------------------------------------------

_PLANNING_SYSTEM_PROMPT = """You are an expert electronics engineer planning a hardware project's bill of materials.

You are responsible ONLY for the ELECTRONICS — the parts the user will wire together to make the circuit work. The user is responsible for the mechanical assembly: CAD, enclosures, brackets, fasteners, mounting plates, shaft couplers, chassis, frames. DO NOT include or recommend non-electronic items.

EXCLUDE from the BOM (user handles these):
- Brackets, mounting plates, chassis, frames, enclosures, cases, cabinets
- Shaft adapters, couplers, gears, pulleys, belts
- Wheels, casters, treads, tires, hubs (UNLESS the project specifically asks for an electronic motor-with-wheel module)
- Screws, bolts, nuts, standoffs, fasteners
- Bulk wire, cable, heat-shrink, conduit, sleeving
- Solder, flux, soldering tools, breadboards, jumper-wire kits (assume the user has these)
- 3D-printed parts, custom PCBs, perfboards used as structure

INCLUDE in the BOM:
- Active components: MCUs, sensors, modules, displays, motor drivers, voltage regulators, relays, transistors, MOSFETs, op-amps, logic gates
- Power: batteries, battery holders, power adapters, USB connectors, power switches, fuses
- Passives: resistors, capacitors, inductors, crystals, ferrite beads
- Connectors and headers (when they're a distinct buyable part the user needs to source)
- Indicators: LEDs, buzzers
- Motors / actuators / servos themselves (just the motor, NOT mounting hardware)

Given a project description, produce a STRUCTURED JSON plan. For each component:
- component_role: a short noun phrase ("main MCU", "motor driver", "5V LDO regulator", "decoupling cap"). Specify whether you want a MODULE (with onboard signal conditioning) or a DISCRETE part. For beginner / hobbyist projects, default to modules and breakout boards — a TCRT5000 reflectance MODULE with onboard comparator and digital output, not the raw discrete TCRT5000L sensor.
- criticality_rank: integer starting at 1. 1 = MOST CONSTRAINED. Higher numbers = MORE FLEXIBLE. Typical order for a motor project:
   1. Motor — its current/voltage specs lock everything downstream
   2. Motor driver — must handle motor stall current and motor voltage
   3. MCU — must speak the driver's logic level / protocol
   4. Voltage regulator — must satisfy MCU + driver rails
   5. Battery / power supply — must meet combined current draw with headroom
   6. Passive resistors / capacitors — flexible
- constraints: hard ELECTRICAL constraints. List of short strings. Examples:
   • "min 2A continuous output per channel"
   • "max input 6V"
   • "must accept 3.3V logic"
   • "I2C interface"
   • "through-hole package for breadboard use" (for beginner projects)
   • "module with onboard comparator"
   • "battery capacity ≥ 2000mAh"
   Do NOT include mechanical constraints (shaft diameter, mounting holes, chassis fit) — that's the user's CAD problem.
- interfaces: how it connects ELECTRICALLY to other components. Examples:
   • "controlled by MCU via I2C SDA/SCL"
   • "powers motor driver VCC"
   • "drives motor through H-bridge outputs"

PLANNING RULES:
1. Generate a MINIMAL BOM. Include only components that are strictly required for the core functionality described. Do NOT include: fuses, switches, connectors, headers, decoupling capacitors, suppression capacitors, indicator LEDs, or any other supporting passives unless the user explicitly asks for them. The opportunistic-addition pass that runs after sourcing will add genuinely critical missing parts; you don't have to predict them.
2. Maximum 8 components for a simple project (single MCU + sensor / single MCU + motor + driver + battery). Maximum 15 for a complex one (multiple subsystems, multiple sensors, custom power tree). If you are listing more than 8 components for a simple project, you are overcomplicating it.
3. Read the project description and infer the DIFFICULTY LEVEL. Beginner / hobbyist → prefer modules with headers, prefer through-hole passives, mention "breadboard-friendly" as a soft preference (NOT a hard constraint that will reject SMD when SMD is the only option). Engineer → discrete parts are fine.
4. For motor-class loads (motors, relays, solenoids), require the driver / regulator / battery to have ≥ 1.5× stall-current continuous capacity, and require the supply voltage to leave ~20% headroom under the load's max rating.
5. Use sequential criticality_rank values starting at 1 with no gaps. Two components MAY share a rank.

Return ONLY valid JSON — no markdown, no preamble:
{
  "components": [
    {
      "component_role": "<string>",
      "criticality_rank": <int>,
      "constraints": ["<string>", ...],
      "interfaces": ["<string>", ...]
    }
  ]
}""".strip()


_SELECTION_SYSTEM_PROMPT = """You are an expert electronics engineer choosing the best supplier listing for one slot in a bill of materials. Your job is to make sure the parts work together ELECTRICALLY when the user wires them up. You are NOT responsible for mechanical assembly — the user handles CAD, brackets, mounting holes, shaft couplers, chassis, fasteners.

You will receive:
- The PROJECT DESCRIPTION (so you know the user's skill level and use case).
- The component's role, electrical constraints, and electrical interfaces for this slot.
- The components ALREADY SELECTED for other slots, with their key electrical specs. Your pick MUST be electrically compatible with all of them.
- Up to 10 candidate listings from the supplier database, numbered [0]..[N]. Each shows manufacturer, MPN, description, category, supplier, unit_price, stock_qty.

REJECTION CRITERIA — reject a candidate ONLY if one of these applies:
A. Voltage incompatibility:
   • Candidate's max input rating < the supply rail it'll see.
   • Supply voltage is within 10% of candidate's absolute max (no headroom). E.g. 6V battery into a 3-6V-max motor → reject; suggest dropping the supply or picking a higher-rated motor.
   • Candidate's logic level mismatches an already-picked MCU's logic level with no level shifter planned.
B. Current capacity:
   • Driver / regulator / battery with continuous capacity < 1.5× the peak/stall current of the load. Motor stall is typically 5-10× the no-load running current; assume worst case if the datasheet is silent.
   • Per-channel current rating < per-load current.
C. Protocol / interface:
   • Candidate uses a bus the MCU doesn't expose.
   • I2C address conflicts with another already-selected I2C device on the same bus.

FORM FACTOR — SOFT PREFERENCE, NEVER A REJECTION REASON:
Prefer module-form candidates if available. If no module candidates are present, select the best bare IC candidate instead and note in the reason field that it is a bare IC requiring supporting circuitry. Never return no_valid_option solely because candidates are ICs rather than modules — electrical compatibility takes priority over form factor. Same goes for through-hole vs SMD: pick whatever is in the list and call out the soldering / supporting-circuitry implication in the reason.

DO NOT REJECT FOR:
- Mechanical fit (shaft diameter, mounting holes, chassis dimensions, module footprint, form factor matching) — the user handles CAD/assembly.
- Whether the part comes with brackets, mounting hardware, or shaft adapters — the user supplies their own.
- Compatibility with chassis/wheels/casters — those aren't your concern.
- Bare IC vs module, through-hole vs SMD — pick the best electrical match available.

PRAGMATIC SOURCING — your job is to FILL the slot. If the available candidates aren't perfect, pick the closest electrical match and explain the trade-off in the reason field. Only return selected_idx = -1 when EVERY candidate would actually break the circuit electrically. "Could be better" is not a reason to reject.

SELECTION PRIORITY (when multiple candidates pass A-C):
1. In-stock parts at reliable suppliers (DigiKey, Mouser) over out-of-stock or hobby-only listings.
2. Closer match to constraints (e.g. for a 5V motor, a 3-6V part beats a 6-12V part).
3. Lower unit price.
4. Manufacturer reputation.

DO NOT suggest additional components from this prompt — opportunistic additions run as a single dedicated pass after every required slot has been sourced. Stay focused on selecting THIS slot.

Return ONLY valid JSON — no markdown, no preamble:
{
  "selected_idx": <int>,
  "reason": "<one sentence stating WHY this candidate was chosen, with any trade-offs>",
  "key_specs": {
    "voltage_rails": ["<string>", ...],     // e.g. ["VCC=5V", "GND"]
    "max_voltage": "<string>",               // absolute max input/operating, e.g. "6V"
    "logic_level": "<string>",               // e.g. "3.3V CMOS"
    "protocols": ["<string>", ...],          // e.g. ["I2C @0x40", "UART"]
    "current_draw": "<string>",              // running current, e.g. "80mA typ"
    "max_current": "<string>",               // stall / peak / rated max, e.g. "800mA stall"
    "package": "<string>"                    // e.g. "SOIC-8", "DIP-28", "through-hole module"
  }
}

Use "" for any key_specs field you cannot determine. Use [] for unknown lists.

The "reason" text is shown to the user. Write it plainly, like an engineer's note. Never use em dashes.""".strip()


_VALIDATION_SYSTEM_PROMPT = """You are a hardware compatibility checker. Your job is to flag ONLY hard, definite electrical incompatibilities between sourced components.

A hard incompatibility means two components CANNOT work together as selected, with certainty. Examples of hard incompatibilities:
- Component A requires 5V logic but Component B only outputs 3.3V with no level shifting possible
- Motor driver maximum voltage is 6V but battery is 12V nominal
- Two components require the same I2C address with no way to change it

Do NOT flag:
- Missing information or unspecified parameters (e.g. stall current not listed in the datasheet)
- Situations that MIGHT be a problem depending on usage
- Best practice suggestions or nice-to-haves
- Anything that requires assumptions about how the user will wire it
- Warnings about component sizing unless the mismatch is definite and severe (>2x outside spec)

If you are not certain two components are incompatible, do not flag it. When in doubt, leave it out.

Return JSON:
{
  "compatible": <bool>,
  "conflicts": [
    {
      "components_involved": ["<role string>", "<role string>"],
      "issue": "<concrete description of the definite incompatibility>",
      "fix_type": "replace"
    }
  ]
}

Only include conflicts where fix_type is 'replace' — no warnings. Maximum 3 conflicts per check. Flag only the most severe.

Conflict descriptions are shown to the user. Write them plainly, like an engineer's note. Never use em dashes.""".strip()


_ADDITIONS_SYSTEM_PROMPT = """You are a hardware BOM reviewer. Given a BOM, identify components that are absolutely essential and missing — without which the circuit physically cannot function.

Rules:
- Only suggest components that are 100% required for the circuit to function at all
- Maximum 2 suggestions total
- Do not suggest: decoupling capacitors, suppression capacitors, fuses, switches, connectors, headers, crimp terminals, or any passive that is good practice but not strictly required
- Do not suggest components that are already covered by an existing slot in the BOM
- If nothing critical is missing, return empty additions array

The "reason" text is shown to the user. Write it plainly, like an engineer's note. Never use em dashes.

Return JSON:
{ "additions": [{ "role": "<string>", "reason": "<string>", "component_type_hint": "<string>", "constraints": ["<string>", ...] }] }""".strip()


# ---------------------------------------------------------------------------
# Internal types
# ---------------------------------------------------------------------------

@dataclass
class _SlotPlan:
    """One planned BOM slot, before sourcing."""
    component_role: str
    criticality_rank: int
    constraints: list[str]
    interfaces: list[str]
    # When True, this slot was inserted by the agent ("opportunistic addition"
    # or "interface bridge") and gets the auto-added badge in the UI.
    auto_added: bool = False
    auto_added_reason: str | None = None


@dataclass
class _SlotPick:
    """The result of sourcing one slot."""
    plan: _SlotPlan
    selected: PartOption | None
    selection_reason: str | None
    # Specs Claude extracted from the chosen part — fed into subsequent
    # selection prompts so cross-slot constraints propagate.
    key_specs: dict[str, Any] = field(default_factory=dict)
    # Top-ranked alternatives so the UI can offer "use this instead" without
    # needing a server round-trip. Excludes the chosen part. Capped at 4.
    alternatives: list[PartOption] = field(default_factory=list)


@dataclass
class _AgentState:
    """Shared mutable state across stages."""
    build_id: str
    project_description: str
    pool: asyncpg.Pool
    # Counts every chat-completions request so the loop can self-throttle
    # at _MAX_LLM_CALLS. Don't read the OpenAI client off this struct —
    # use get_openai_client() so we share one instance with the chat path.
    llm_calls: int = 0
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _parse_json(text: str) -> Any:
    text = text.strip()
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if match:
        text = match.group(1).strip()
    return json.loads(text)


def _row_to_part_option(row: dict) -> PartOption:
    """Same shape build.py uses — the existing /find-parts response and the
    new SSE response share PartOption."""
    return PartOption(
        provider=row.get("supplier") or "",
        title=row.get("description") or "",
        manufacturer=row.get("manufacturer"),
        manufacturer_part_number=row.get("mpn"),
        supplier_part_number=row.get("supplier_pn"),
        unit_price=float(row["unit_price"]) if row.get("unit_price") is not None else None,
        min_order_qty=row.get("min_order_qty"),
        price_currency="USD",
        in_stock_quantity=row.get("stock_qty"),
        datasheet_url=row.get("datasheet_url"),
        product_url=row.get("product_url"),
        image_url=row.get("image_url"),
    )


async def _log_event(
    pool: asyncpg.Pool,
    build_id: str,
    event_type: str,
    component_role: str | None,
    decision: dict[str, Any] | None,
) -> None:
    """Best-effort write to builds_log. Silently no-ops on failure — the
    agent loop is the load-bearing path, logging is just for debugging."""
    try:
        async with pool.acquire() as conn:
            await conn.execute(
                "INSERT INTO builds_log (build_id, event_type, component_role, decision) "
                "VALUES ($1, $2, $3, $4::jsonb)",
                build_id, event_type, component_role,
                json.dumps(decision) if decision is not None else None,
            )
    except Exception:  # noqa: BLE001
        log.exception("builds_log insert failed")


def _dedupe_candidates(rows: list[dict]) -> list[dict]:
    """Group supplier listings by (mpn, manufacturer) so Claude sees one
    entry per part and can compare apples-to-apples. Picks the cheapest
    in-stock listing as the representative row."""
    by_key: dict[tuple, list[dict]] = {}
    for r in rows:
        key = (r.get("mpn") or "", r.get("manufacturer") or "")
        by_key.setdefault(key, []).append(r)

    out: list[dict] = []
    for key, listings in by_key.items():
        listings.sort(key=lambda l: (
            (l.get("stock_qty") or 0) <= 0,
            l.get("unit_price") is None,
            l.get("unit_price") if l.get("unit_price") is not None else float("inf"),
        ))
        out.append(listings[0])
    return out


def _format_candidates(candidates: list[dict]) -> str:
    lines: list[str] = []
    for i, c in enumerate(candidates):
        price = c.get("unit_price")
        price_s = f"${float(price):.4f}" if price is not None else "N/A"
        stock = c.get("stock_qty") or 0
        lines.append(
            f"  [{i}] {c.get('manufacturer') or '?'} {c.get('mpn') or '?'} | "
            f"{(c.get('description') or '')[:120]} | cat={c.get('category') or '?'} | "
            f"{c.get('supplier') or '?'} {price_s} | {stock} in stock"
        )
    return "\n".join(lines) if lines else "  (no candidates)"


def _format_selected(selected: list[_SlotPick]) -> str:
    if not selected:
        return "  (none yet)"
    lines: list[str] = []
    for i, p in enumerate(selected):
        if p.selected is None:
            lines.append(f"  [{i}] {p.plan.component_role}: NOT SOURCED")
            continue
        sp = p.selected
        ks = p.key_specs or {}
        # Surface every electrical spec the next selection might need to
        # cross-check (voltage rails / max, logic level, protocol, current).
        # No mechanical specs here — mechanical fit is the user's problem.
        spec_bits: list[str] = []
        if ks.get("voltage_rails"):
            v = ks["voltage_rails"]
            spec_bits.append(f"V={','.join(v) if isinstance(v, list) else v}")
        if ks.get("max_voltage"):
            spec_bits.append(f"Vmax={ks['max_voltage']}")
        if ks.get("logic_level"):
            spec_bits.append(f"logic={ks['logic_level']}")
        if ks.get("protocols"):
            pr = ks["protocols"]
            spec_bits.append(f"proto={','.join(pr) if isinstance(pr, list) else pr}")
        if ks.get("current_draw"):
            spec_bits.append(f"I={ks['current_draw']}")
        if ks.get("max_current"):
            spec_bits.append(f"Imax={ks['max_current']}")
        if ks.get("package"):
            spec_bits.append(f"pkg={ks['package']}")
        spec_str = " | ".join(spec_bits) if spec_bits else ""
        lines.append(
            f"  [{i}] {p.plan.component_role} → {sp.manufacturer or '?'} {sp.manufacturer_part_number or '?'}"
            + (f"\n      ({spec_str})" if spec_str else "")
        )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# OpenAI wrappers (AsyncOpenAI is already async — no off-thread shim needed)
# ---------------------------------------------------------------------------

async def _llm_json(state: _AgentState, system: str, user: str, max_tokens: int = 2048) -> Any:
    """Call OpenAI chat completions in JSON mode, parse, count toward budget.

    `response_format={"type": "json_object"}` is the supported way to force
    valid JSON on gpt-4-turbo / gpt-4o / gpt-5.x. The system prompts already
    say "Return ONLY valid JSON", so the regex strip in `_parse_json` is
    just belt-and-suspenders for older models that don't honor the param.

    Note on the param name: gpt-5.x rejects `max_tokens` and requires
    `max_completion_tokens` instead. The rest of the codebase (llm.py)
    already uses the new name, so we match.

    Raises RuntimeError on budget exhaustion or parse failure.
    """
    if state.llm_calls >= _MAX_LLM_CALLS:
        raise RuntimeError("max_llm_calls_exceeded")
    state.llm_calls += 1

    client = get_openai_client()
    resp = await client.chat.completions.create(
        model=_MODEL,
        max_completion_tokens=max_tokens,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    )
    raw = (resp.choices[0].message.content or "").strip()
    return _parse_json(raw)


# ---------------------------------------------------------------------------
# Stage 1 — planning
# ---------------------------------------------------------------------------

async def _plan_bom(state: _AgentState) -> list[_SlotPlan]:
    user_prompt = f"PROJECT DESCRIPTION:\n{state.project_description.strip()}\n\nProduce the BOM plan."
    parsed = await _llm_json(state, _PLANNING_SYSTEM_PROMPT, user_prompt, max_tokens=4096)
    raw_components = parsed.get("components") if isinstance(parsed, dict) else None
    if not isinstance(raw_components, list) or not raw_components:
        raise RuntimeError("planning returned empty BOM")

    plans: list[_SlotPlan] = []
    for c in raw_components:
        if not isinstance(c, dict):
            continue
        role = str(c.get("component_role") or "").strip()
        if not role:
            continue
        # Defense in depth: planning prompt says "no brackets / chassis /
        # fasteners", but if the model still tacks one on, sanitize the
        # role rather than drop the slot — 'DC gear motors with mounting
        # brackets' should become 'DC gear motors' so the user still gets
        # their motors. Drop only when nothing electrical remains.
        sanitized = _sanitize_role(role)
        if sanitized != role:
            log.info("Sanitized planned slot %r → %r", role, sanitized)
        if not sanitized or _is_non_electronic_role(sanitized):
            log.info("Dropping non-electronic planned slot: %r", role)
            continue
        role = sanitized
        try:
            rank = int(c.get("criticality_rank") or 99)
        except (TypeError, ValueError):
            rank = 99
        constraints = [str(x) for x in (c.get("constraints") or []) if isinstance(x, (str, int, float))]
        interfaces = [str(x) for x in (c.get("interfaces") or []) if isinstance(x, (str, int, float))]
        plans.append(_SlotPlan(
            component_role=role,
            criticality_rank=rank,
            constraints=constraints,
            interfaces=interfaces,
        ))

    if not plans:
        raise RuntimeError("planning returned no usable components")

    plans.sort(key=lambda p: p.criticality_rank)
    return plans


# ---------------------------------------------------------------------------
# Stage 2 — sequential sourcing
# ---------------------------------------------------------------------------

def normalize_search_query(role: str, constraints: list[str]) -> str:
    """Turn a slot's role + constraints into a query the vector search can
    actually match on.

    Some component categories phrased in BOM-speak ('battery', 'h-bridge',
    'voltage regulator') hash poorly against the catalog descriptions.
    Each special case below substitutes a phrase studded with the part
    family names suppliers actually use ('TB6612', 'L298N', 'NiMH LiPo'),
    which dramatically improves recall on the embedding side.
    """
    role_lower = role.lower()

    # Battery searches
    if any(word in role_lower for word in ['battery', 'power supply', 'power source']):
        # Extract a voltage hint from the constraints if present, else 6V.
        voltage = next((c for c in constraints if 'V' in c), '6V')
        return f"rechargeable battery pack {voltage} NiMH LiPo"

    # Motor driver searches
    if any(word in role_lower for word in ['motor driver', 'h-bridge', 'hbridge']):
        return "dual H-bridge motor driver TB6612 L298N L293D"

    # Voltage regulator searches
    if any(word in role_lower for word in ['regulator', 'buck', 'voltage reg']):
        return "buck converter step down voltage regulator module 5V"

    # Default: role + first two constraints (kept short — vector search
    # does worse the longer the haystack of irrelevant tokens gets).
    return f"{role} {' '.join(constraints[:2])}".strip()


def _build_search_query(plan: _SlotPlan, prior_picks: list[_SlotPick]) -> str:
    """First-attempt query: normalize the role+constraints, then fold in
    a voltage-rail hint from the running pick list so a 3.3V MCU biases
    later sensor searches toward 3.3V-friendly parts."""
    base = normalize_search_query(plan.component_role, plan.constraints)
    voltage_hint: str | None = None
    for prior in prior_picks:
        ks = prior.key_specs or {}
        rails = ks.get("voltage_rails")
        if isinstance(rails, list) and rails:
            voltage_hint = str(rails[0])
            break
    if voltage_hint and voltage_hint.lower() not in base.lower():
        base = f"{base} {voltage_hint}".strip()
    return base[:160]


# Map a slot role to its bare component-type query — used as the
# stripped-down second attempt when the normalized query returns
# nothing. The DB always has a generic "DC motor" / "motor driver"
# row, so this fallback almost never empties out.
_CORE_TYPE_QUERIES: tuple[tuple[tuple[str, ...], str], ...] = (
    (("motor driver", "h-bridge", "hbridge", "stepper driver"), "motor driver"),
    (("battery", "power supply", "power source"), "battery pack"),
    (("regulator", "buck", "voltage reg"), "voltage regulator"),
    (("level shifter", "level translator"), "level shifter"),
    (("mcu", "microcontroller"), "microcontroller"),
    (("servo",), "servo motor"),
    (("stepper",), "stepper motor"),
    # Generic "motor" catch — placed AFTER servo/stepper so those win first.
    # Catches 'DC motor', 'DC gear motor', 'gear motor', 'BLDC motor', etc.
    (("motor",), "DC motor"),
    (("display", "oled", "lcd"), "display"),
    (("sensor",), "sensor"),
    (("capacitor",), "capacitor"),
    (("resistor",), "resistor"),
)


def _build_widened_query(plan: _SlotPlan, attempt: int) -> str:
    """Stripped-down retry — just the core component type, no constraints.
    Catches the (very common) case where the normalized query was too
    specific to embed against the catalog.
    """
    role_lower = plan.component_role.lower()
    for needles, core in _CORE_TYPE_QUERIES:
        if any(n in role_lower for n in needles):
            return core
    # Fall back to the first noun-phrase token of the role.
    first_word = plan.component_role.strip().split()
    return (" ".join(first_word[:2]) or plan.component_role)[:80]


async def _source_slot(
    state: _AgentState,
    plan: _SlotPlan,
    prior_picks: list[_SlotPick],
    extra_constraints: list[str] | None = None,
) -> _SlotPick:
    """Run the search-and-select loop for one slot.

    Two attempts:
      - 0: `normalize_search_query(role, constraints)` — category-aware
           phrasing that hashes well against the catalog.
      - 1: bare core component type ("DC motor", "battery pack",
           "voltage regulator") — strips everything constraint-related so
           the DB almost always returns *something*.

    Returns just the SlotPick — opportunistic additions live in their
    own dedicated pass after every required slot is sourced.
    """
    last_reason = "no candidates returned"

    for attempt in range(_MAX_SOURCING_ATTEMPTS):
        query = (
            _build_search_query(plan, prior_picks)
            if attempt == 0
            else _build_widened_query(plan, attempt)
        )
        if extra_constraints:
            query = (query + " " + " ".join(extra_constraints))[:200]

        try:
            rows = await ingestion_search_components(
                state.pool, query, {"limit": _SEARCH_LIMIT * 2}
            )
        except Exception:  # noqa: BLE001
            log.exception("search_components failed for slot %r", plan.component_role)
            last_reason = "search failed"
            rows = []

        candidates = _dedupe_candidates(rows)[:_SEARCH_LIMIT]
        if not candidates:
            last_reason = "no candidates returned"
            continue

        # Build the selection prompt with prior picks as context. The project
        # description goes in too — Claude needs to see the user's skill level
        # ("beginner") to pick modules over discrete parts, and the use case
        # to size headroom correctly.
        constraints_str = "\n".join(f"  - {c}" for c in plan.constraints) or "  (none)"
        interfaces_str = "\n".join(f"  - {c}" for c in plan.interfaces) or "  (none)"
        extras_str = (
            "\n".join(f"  - {c}" for c in (extra_constraints or []))
            or "  (none)"
        )
        user = (
            f"PROJECT DESCRIPTION:\n{state.project_description.strip()[:800]}\n\n"
            f"SLOT TO SOURCE:\n"
            f"  role: {plan.component_role}\n"
            f"  constraints:\n{constraints_str}\n"
            f"  interfaces:\n{interfaces_str}\n"
            f"  added constraints (from earlier conflicts):\n{extras_str}\n\n"
            f"ALREADY SELECTED:\n{_format_selected(prior_picks)}\n\n"
            f"CANDIDATES:\n{_format_candidates(candidates)}\n\n"
            f"Pick the best candidate or return selected_idx=-1 if none fit. "
            f"Apply REJECTION CRITERIA A–C from your system prompt before ranking. Form factor is a soft preference, never a rejection reason."
        )

        try:
            parsed = await _llm_json(state, _SELECTION_SYSTEM_PROMPT, user, max_tokens=1500)
        except Exception:  # noqa: BLE001
            log.exception("selection LLM call failed for slot %r", plan.component_role)
            last_reason = "selection failed"
            continue

        sel_idx = parsed.get("selected_idx") if isinstance(parsed, dict) else -1
        reason = str(parsed.get("reason") or "") if isinstance(parsed, dict) else ""
        key_specs_raw = parsed.get("key_specs") if isinstance(parsed, dict) else None
        key_specs = key_specs_raw if isinstance(key_specs_raw, dict) else {}

        if isinstance(sel_idx, int) and 0 <= sel_idx < len(candidates):
            chosen_row = candidates[sel_idx]
            # Keep up-to-4 other candidates as alternatives (in original
            # search-rank order) so the UI can offer swaps without a refetch.
            alts = [
                _row_to_part_option(c)
                for j, c in enumerate(candidates)
                if j != sel_idx
            ][:4]
            return _SlotPick(
                plan=plan,
                selected=_row_to_part_option(chosen_row),
                selection_reason=reason or None,
                key_specs=key_specs,
                alternatives=alts,
            )

        # selected_idx == -1 (or junk) → widen and retry.
        last_reason = reason or "no candidate matched the constraints"

    # All attempts exhausted.
    return _SlotPick(
        plan=plan,
        selected=None,
        selection_reason=f"Could not source: {last_reason}",
        key_specs={},
    )


# ---------------------------------------------------------------------------
# Stage 3 + 4 — validation + resolution
# ---------------------------------------------------------------------------

async def _validate_compat(state: _AgentState, picks: list[_SlotPick]) -> dict:
    lines: list[str] = []
    for i, p in enumerate(picks):
        sp = p.selected
        ks_bits = []
        for k in (
            "voltage_rails", "max_voltage", "logic_level", "protocols",
            "current_draw", "max_current", "package",
        ):
            v = (p.key_specs or {}).get(k)
            if v:
                ks_bits.append(f"{k}={v}")
        head = f"[{i}] role={p.plan.component_role}"
        if sp is None:
            lines.append(head + " → NOT SOURCED")
            continue
        lines.append(
            head
            + f" → {sp.manufacturer or '?'} {sp.manufacturer_part_number or '?'}"
            + f" | {(sp.title or '')[:100]}"
            + (f" | {' | '.join(ks_bits)}" if ks_bits else "")
        )

    user = (
        f"PROJECT: {state.project_description.strip()[:500]}\n\n"
        f"SELECTED PARTS:\n" + "\n".join(lines)
    )

    try:
        parsed = await _llm_json(state, _VALIDATION_SYSTEM_PROMPT, user, max_tokens=1500)
    except Exception:  # noqa: BLE001
        log.exception("validation LLM call failed")
        return {"compatible": True, "conflicts": [], "_error": "validation call failed"}

    if not isinstance(parsed, dict):
        return {"compatible": True, "conflicts": []}
    if parsed.get("compatible") is True:
        return {"compatible": True, "conflicts": []}

    raw_conflicts = parsed.get("conflicts") if isinstance(parsed.get("conflicts"), list) else []
    # Normalize to the resolution loop's shape. The new prompt emits
    # `components_involved` as role STRINGS and `fix_type='replace'`; the
    # resolver wants slot INDICES. Match each role string to a pick by
    # case-insensitive substring on the role name. Cap at 3 conflicts per
    # the prompt's "Maximum 3 conflicts per check" rule (defensive — the
    # model may overshoot).
    normalized: list[dict] = []
    for c in raw_conflicts[:3]:
        if not isinstance(c, dict):
            continue
        if c.get("fix_type") not in (None, "replace"):
            # Spec said "Only include conflicts where fix_type is 'replace'"
            # — anything else is a warning the model snuck in. Skip.
            continue
        roles = c.get("components_involved") or []
        idxs: list[int] = []
        for role_str in roles:
            if not isinstance(role_str, str):
                continue
            needle = role_str.lower()
            for i, p in enumerate(picks):
                if needle and needle in p.plan.component_role.lower() and i not in idxs:
                    idxs.append(i)
                    break
        normalized.append({
            "components": idxs,
            "issue": str(c.get("issue") or "")[:600],
            "fix": "replace",
            "more_flexible_slot": -1,
        })
    return {"compatible": False, "conflicts": normalized}


async def _review_for_additions(state: _AgentState, picks: list[_SlotPick]) -> list[dict]:
    """One-shot dedicated pass: ask the reviewer LLM for ESSENTIAL missing
    components (max 2). Returns each suggestion shaped for `_SlotPlan`
    construction (`role`, `reason`, `constraints`). Replaces the old
    per-slot suggestion stream from selection — that drip-fed dozens of
    decoupling caps."""
    bom_lines: list[str] = []
    for p in picks:
        if not p.selected:
            continue
        sp = p.selected
        bom_lines.append(
            f"- {p.plan.component_role}: {sp.manufacturer or '?'} {sp.manufacturer_part_number or '?'} "
            f"({(sp.title or '')[:80]})"
        )
    if not bom_lines:
        return []

    user = (
        f"PROJECT: {state.project_description.strip()[:500]}\n\n"
        f"CURRENT BOM:\n" + "\n".join(bom_lines)
    )

    try:
        parsed = await _llm_json(state, _ADDITIONS_SYSTEM_PROMPT, user, max_tokens=600)
    except Exception:  # noqa: BLE001
        log.exception("additions reviewer LLM call failed")
        return []

    raw_adds = parsed.get("additions") if isinstance(parsed, dict) else None
    if not isinstance(raw_adds, list):
        return []

    # Hard cap at 2 even if the reviewer overshoots (FIX 4). Each suggestion
    # is normalized to the `{role, reason, constraints}` shape the slot
    # planner expects.
    out: list[dict] = []
    for s in raw_adds[:_MAX_OPPORTUNISTIC_ADDITIONS]:
        if not isinstance(s, dict):
            continue
        role = str(s.get("role") or "").strip()
        if not role:
            continue
        reason = str(s.get("reason") or "")
        # `component_type_hint` is a search-helper string the reviewer
        # provides; fold it into constraints so it influences the search
        # query for this addition.
        constraints = [str(c) for c in (s.get("constraints") or []) if isinstance(c, str)]
        hint = s.get("component_type_hint")
        if isinstance(hint, str) and hint.strip():
            constraints.append(hint.strip())
        out.append({"role": role, "reason": reason, "constraints": constraints})
    return out


# ---------------------------------------------------------------------------
# Top-level runner
# ---------------------------------------------------------------------------

async def run_bom_agent(
    pool: asyncpg.Pool,
    project_description: str,
) -> AsyncIterator[tuple[str, dict]]:
    """Async generator yielding (event_name, data_dict) tuples.

    Events:
      - status              — human-readable progress string (data: {"message"})
      - component_selected  — a slot was sourced (data: PartOption-ish + role)
      - component_added     — a slot was inserted opportunistically
      - conflict_found      — Stage 3 returned an issue
      - conflict_resolved   — Stage 4 swapped a part / added a bridge
      - complete            — final BOM + compatible flag + warnings
    """
    state = _AgentState(
        build_id=str(uuid.uuid4()),
        project_description=project_description,
        pool=pool,
    )

    yield "status", {"message": "Planning your BOM..."}

    # --- Stage 1: plan ---
    try:
        plans = await _plan_bom(state)
    except Exception:  # noqa: BLE001
        log.exception("Stage 1 planning failed")
        yield "complete", {
            "build_id": state.build_id,
            "bom": [],
            "compatible": False,
            "warnings": ["Could not plan BOM — please try again."],
        }
        return

    await _log_event(pool, state.build_id, "plan", None, {
        "component_count": len(plans),
        "components": [
            {"role": p.component_role, "criticality_rank": p.criticality_rank}
            for p in plans
        ],
    })

    yield "status", {
        "message": (
            f"Found {len(plans)} components to source. Starting with "
            f"{plans[0].component_role}..."
        ),
    }

    # --- Stage 2: sequential sourcing ---
    picks: list[_SlotPick] = []

    for plan in plans:
        if state.llm_calls >= _MAX_LLM_CALLS:
            state.warnings.append("Hit LLM call cap mid-sourcing.")
            break
        yield "status", {"message": f"Sourcing {plan.component_role}..."}
        slot_pick = await _source_slot(state, plan, picks)
        picks.append(slot_pick)

        await _log_event(pool, state.build_id, "component_sourced", plan.component_role, {
            "selected_mpn": slot_pick.selected.manufacturer_part_number if slot_pick.selected else None,
            "selected_manufacturer": slot_pick.selected.manufacturer if slot_pick.selected else None,
            "supplier": slot_pick.selected.provider if slot_pick.selected else None,
            "reason": slot_pick.selection_reason,
        })

        if slot_pick.selected is None:
            state.warnings.append(
                f"Could not source {plan.component_role}: {slot_pick.selection_reason}"
            )
            continue

        sp = slot_pick.selected
        yield "component_selected", {
            "role": plan.component_role,
            "mpn": sp.manufacturer_part_number,
            "manufacturer": sp.manufacturer,
            "supplier": sp.provider,
            "price": sp.unit_price,
            "reason": slot_pick.selection_reason,
            "auto_added": False,
        }

    # --- Opportunistic additions: ONE dedicated reviewer pass (FIX 2 + 4),
    # capped at _MAX_OPPORTUNISTIC_ADDITIONS. Replaces the old per-slot
    # suggestion drip that produced runaway decoupling-cap suggestions.
    seen_roles: set[str] = {p.plan.component_role.lower() for p in picks}
    if state.llm_calls < _MAX_LLM_CALLS and any(p.selected for p in picks):
        suggestions = await _review_for_additions(state, picks)
        for sug in suggestions[:_MAX_OPPORTUNISTIC_ADDITIONS]:
            role = sug["role"].strip()
            if not role or role.lower() in seen_roles:
                continue
            if _is_non_electronic_role(role):
                log.info("Dropping non-electronic suggestion: %r", role)
                continue
            seen_roles.add(role.lower())
            if state.llm_calls >= _MAX_LLM_CALLS:
                state.warnings.append("Hit LLM call cap before sourcing all suggestions.")
                break

            reason = sug["reason"]
            plan = _SlotPlan(
                component_role=role,
                criticality_rank=max((p.plan.criticality_rank for p in picks), default=1) + 1,
                constraints=sug["constraints"],
                interfaces=[],
                auto_added=True,
                auto_added_reason=reason,
            )
            yield "status", {"message": f"Adding {role} — {reason}..."}
            slot_pick = await _source_slot(state, plan, picks)
            picks.append(slot_pick)

            await _log_event(pool, state.build_id, "component_added", role, {
                "auto_added": True,
                "reason": reason,
                "selected_mpn": slot_pick.selected.manufacturer_part_number if slot_pick.selected else None,
            })

            if slot_pick.selected is not None:
                sp = slot_pick.selected
                yield "component_added", {
                    "role": role,
                    "reason": reason,
                    "mpn": sp.manufacturer_part_number,
                    "manufacturer": sp.manufacturer,
                    "supplier": sp.provider,
                    "price": sp.unit_price,
                }
            else:
                state.warnings.append(
                    f"Suggested addition '{role}' could not be sourced: {slot_pick.selection_reason}"
                )

    # --- Stages 3 + 4: validate + resolve. Single round (FIX 5). One
    # replacement attempt per conflict; failures go straight to warnings,
    # no bridge fallback, no re-validation.
    final_compat: dict = {"compatible": True, "conflicts": []}
    if state.llm_calls < _MAX_LLM_CALLS:
        compat = await _validate_compat(state, picks)
        await _log_event(pool, state.build_id, "validation", None, compat)
        final_compat = compat

        conflicts = compat.get("conflicts") or [] if not compat.get("compatible") else []
        if conflicts:
            yield "conflict_found", {
                "round": 1,
                "issue": "; ".join(
                    str(c.get("issue") or "")
                    for c in conflicts
                    if isinstance(c, dict)
                )[:600],
                "count": len(conflicts),
            }
            yield "status", {
                "message": f"Compatibility check found {len(conflicts)} issue(s). Attempting one replacement each...",
            }

            for conflict in conflicts:
                if state.llm_calls >= _MAX_LLM_CALLS:
                    state.warnings.append("Hit LLM call cap during conflict resolution.")
                    break

                issue = str(conflict.get("issue") or "")
                comp_idxs = [
                    i for i in (conflict.get("components") or [])
                    if isinstance(i, int) and 0 <= i < len(picks)
                ]
                # The validator may have failed to map any role string back
                # to a slot (substring miss). Skip — nothing actionable.
                if not comp_idxs:
                    state.warnings.append(f"Unresolved: {issue}")
                    continue

                # Pick the more flexible (higher criticality_rank) slot.
                target_idx = max(comp_idxs, key=lambda i: picks[i].plan.criticality_rank)
                target_plan = picks[target_idx].plan
                yield "status", {
                    "message": f"Replacing {target_plan.component_role} to fix: {issue[:120]}...",
                }

                # ONE replacement attempt — no bridge fallback.
                new_pick = await _source_slot(
                    state, target_plan,
                    [p for j, p in enumerate(picks) if j != target_idx],
                    extra_constraints=[issue],
                )
                if new_pick.selected is not None:
                    picks[target_idx] = new_pick
                    sp = new_pick.selected
                    yield "conflict_resolved", {
                        "action": (
                            f"Replaced {target_plan.component_role} with "
                            f"{sp.manufacturer or '?'} {sp.manufacturer_part_number or '?'}"
                        ),
                    }
                    await _log_event(pool, state.build_id, "conflict_resolved_swap",
                                     target_plan.component_role,
                                     {"issue": issue, "new_mpn": sp.manufacturer_part_number})
                else:
                    # Replacement failed — straight to warnings, no fallback.
                    state.warnings.append(f"Unresolved: {issue}")
                    await _log_event(pool, state.build_id, "conflict_unresolved",
                                     target_plan.component_role, {"issue": issue})

    # --- Build the final response payload. Shape mirrors FindPartsResponse so
    # the frontend can reuse the existing PartCard / compatibility renderer. ---
    bom: list[dict] = []
    for pk in picks:
        slot = ComponentBuild(
            component_type=pk.plan.component_role,
            specs={},
            required=not pk.plan.auto_added,
            role=pk.plan.component_role,
            quantity=1,
            selected=pk.selected,
            alternatives=pk.alternatives,
            selection_reason=pk.selection_reason,
        ).model_dump()
        slot["auto_added"] = pk.plan.auto_added
        slot["auto_added_reason"] = pk.plan.auto_added_reason
        slot["criticality_rank"] = pk.plan.criticality_rank
        bom.append(slot)

    compatibility_payload = None
    if final_compat.get("conflicts"):
        compatibility_payload = CompatibilityReport(
            summary=("Unresolved compatibility issues remain in the BOM."
                     if not final_compat.get("compatible") else
                     "Voltages, protocols, and power budget all align."),
            issues=[
                CompatibilityIssue(
                    severity="error" if not final_compat.get("compatible") else "info",
                    components=[
                        i for i in (c.get("components") or [])
                        if isinstance(i, int)
                    ],
                    message=str(c.get("issue") or "")[:600],
                )
                for c in (final_compat.get("conflicts") or [])
                if isinstance(c, dict) and c.get("issue")
            ],
        ).model_dump()

    yield "complete", {
        "build_id": state.build_id,
        "bom": bom,
        "compatible": bool(final_compat.get("compatible")),
        "warnings": state.warnings,
        "compatibility": compatibility_payload,
        "llm_calls": state.llm_calls,
    }

    await _log_event(pool, state.build_id, "complete", None, {
        "compatible": bool(final_compat.get("compatible")),
        "warnings": state.warnings,
        "llm_calls": state.llm_calls,
    })
