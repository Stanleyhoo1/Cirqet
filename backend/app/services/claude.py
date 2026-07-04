import json
import os
import re
from typing import Any

import anthropic

from app.scripts.build_components_list import SYSTEM_PROMPT, build_user_prompt
from app.services.schematic_completions import complete_schematic, validate_switched_loads


def _parse_json(text: str) -> Any:
    text = text.strip()
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if match:
        text = match.group(1).strip()
    return json.loads(text)


_CONN_RE = re.compile(r'^[A-Za-z0-9_]+\.[A-Za-z0-9_+\-]+$')


def validate_netlist(netlist: dict) -> dict:
    """Check structural validity of a netlist returned by call_claude_schematic.

    Returns {"valid": bool, "errors": list[str]}. Never raises.
    """
    errors: list[str] = []
    nodes: dict[str, set[str]] = {
        n["id"]: {p["id"] for p in n.get("pins", []) if "id" in p}
        for n in netlist.get("nodes", [])
        if "id" in n
    }
    referenced_nodes: set[str] = set()

    for net in netlist.get("nets", []):
        net_id = net.get("id", "<unknown>")
        for conn in net.get("connections", []):
            if not _CONN_RE.match(conn):
                errors.append(
                    f"Invalid connection format: {conn!r} (expected nodeId.pinId)"
                )
                continue
            node_id, pin_id = conn.split(".", 1)
            referenced_nodes.add(node_id)
            if node_id not in nodes:
                errors.append(
                    f"Net {net_id!r} references unknown node {node_id!r}"
                )
            elif pin_id not in nodes[node_id]:
                errors.append(
                    f"Net {net_id!r} references unknown pin {node_id!r}.{pin_id!r}"
                )

    for node_id in nodes:
        if node_id not in referenced_nodes:
            errors.append(f"Node {node_id!r} does not appear in any net")

    # Semantic check: relay-switched loads must form a closed supply->load->ground
    # loop. Only the hard-error channel feeds validation_errors here; the WIP
    # warnings are attached during complete_schematic.
    sl_errors, _ = validate_switched_loads(
        netlist.get("nodes", []), netlist.get("nets", [])
    )
    errors.extend(sl_errors)

    return {"valid": len(errors) == 0, "errors": errors}


_SCHEMATIC_SYSTEM_PROMPT = """You are an electronics schematic engineer. Given the project description and bill of materials below, output a JSON netlist describing how the components connect.

Return ONLY valid JSON in this exact shape - no explanation, no markdown:

{
  "nodes": [
    {
      "id": "U1",
      "label": "Human-readable name",
      "type": "microcontroller|sensor|passive|power|connector|driver|display|wireless|memory|other",
      "pins": [
        {
          "id": "VCC",
          "label": "VCC",
          "type": "power_in|power_out|ground|digital_in|digital_out|digital_io|analog_in|analog_out|clock|data|enable|reset|other",
          "side": "left|right|top|bottom"
        }
      ]
    }
  ],
  "nets": [
    {
      "id": "net_3v3",
      "label": "3.3V",
      "type": "power|ground|signal|clock|data",
      "connections": ["U1.VCC", "C1.+", "U2.VDD"]
    }
  ],
  "warnings": ["plain-English description of any assumption made"]
}

Rules:
- Every power pin (VCC/VDD/3V3/5V) joins the appropriate power net; every GND/VSS joins net_gnd
- Infer 100nF decoupling capacitors between each IC's power pin and ground even if absent from the BOM
- Wire standard buses correctly: SPI shares MOSI/MISO/SCK with per-device CS; I2C shares SDA/SCL; UART is point-to-point TX-to-RX not shared
- Always add 4.7kohm pull-up resistors to I2C SCL and SDA lines (required for I2C - do not omit)
- Net connections are always "nodeId.pinId" strings
- Pin sides: left = power in / reset / enable, right = signal out / data, top = power out, bottom = ground
- Node IDs: U = IC, R = resistor, C = capacitor, D = diode/LED, Q = transistor, J = connector, SW = switch, Y = crystal
- If a CR2032 or other coin cell battery is present alongside an LDO regulator, the battery's positive terminal connects to the LDO IN pin only. Do NOT create a VIN pin on the MCU. The MCU VCC connects to the LDO OUT / 3V3 rail.
- Bare MCUs (ATmega328P, STM32, etc.) have no VIN pin; power pins are VCC/AVCC/VDD only. Never invent a VIN pin on an MCU node.
- RULE: A CR2032 battery positive terminal MUST connect to the LDO regulator IN pin. It MUST NOT connect to any MCU pin. Remove any VIN pin from the ATmega328P - it does not exist on this chip.
- When uncertain, make the most reasonable assumption and add it to warnings - never omit a connection
- Net labels must be short human-readable Title Case phrases of at most 20 characters ("Relay Control", "5V Rail", "Moisture Signal") - never ALL_CAPS underscore tokens like RELAY_DRV; net ids may stay snake_case
- Label every decoupling capacitor with the reference of the IC it decouples as a trailing parenthetical, e.g. "100nF Decoupling Cap (U2)"
- Use ASCII only in all output strings (labels, ids, warnings): no em dashes, arrows, middots, or non-ASCII symbols""".strip()


def call_claude_schematic(project_description: str, bom_items: list[dict]) -> dict:
    bom_lines = "\n".join(
        f"- {item['id']}: {item['mpn']} ({item['manufacturer']}) - {item['role']} [{item['category']}]"
        for item in bom_items
    )
    user_prompt = (
        f"Project description: {project_description}\n\n"
        f"Bill of materials:\n{bom_lines}"
    )
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    message = client.messages.create(
        model="claude-sonnet-4-6",
        output_config={"effort": "medium"},
        max_tokens=8192,
        system=_SCHEMATIC_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    if message.stop_reason == "max_tokens":
        raise ValueError(
            "Claude response was truncated (netlist too large - try fewer components)."
        )
    raw = message.content[0].text
    return complete_schematic(_parse_json(raw))


def call_claude(description: str, constraints: dict) -> dict:
    parts = [description]
    if constraints:
        parts.append("\n\nAdditional constraints:")
        for key, val in constraints.items():
            if isinstance(val, list):
                parts.append(f"- {key}: {', '.join(val)}")
            else:
                parts.append(f"- {key}: {val}")
    full_description = "\n".join(parts)

    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    message = client.messages.create(
        model="claude-sonnet-4-6",
        output_config={"effort": "medium"},
        max_tokens=8192,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": build_user_prompt(full_description)}],
    )
    if message.stop_reason == "max_tokens":
        raise ValueError("Claude response was truncated (too many components - try a simpler project description).")
    raw = message.content[0].text
    return _parse_json(raw)


_KEYWORDS_SYSTEM_PROMPT = """You are an expert electronics engineer helping source components from supplier websites like DigiKey, Mouser, and Farnell.
Given a list of components with their specifications, generate concise search keywords for each.
Return ONLY a valid JSON array — no markdown, no explanation:
[{"component_index": <integer index from input>, "keywords": "<2-8 word search query>"}]

Rules:
- Keywords must be specific enough to find the right part on a supplier website, but kept minimal (2-4 words is best)
- NEVER use special unicode characters like µ or Ω. Use standard ASCII only (e.g., use "uF" instead of "µF", use "ohm" instead of "Ω")
- Avoid conflicting specs or ranges in the query (e.g., don't search "80mm 120mm", just pick one or omit size)
- Include key specs where relevant: value, package, voltage, current, tolerance
- Use standard abbreviations (e.g. "100nF 0402 X7R", "LM358", "ATmega328P")
- For ICs with known part numbers: use ONLY the base part number (e.g., "ATmega328P" instead of "ATmega328P DIP-28") to avoid confusing supplier search engines
- For passives: include value + package + rating (remember to use "ohm" and "uF")
- One entry per component in the exact same order as the input""".strip()


def call_claude_keywords(components: list[dict]) -> list[dict]:
    lines = []
    for i, c in enumerate(components):
        specs = c.get("specs") or {}
        spec_str = ", ".join(f"{k}={v}" for k, v in specs.items()) if specs else ""
        line = f"[{i}] - {c['type']}" + (f" [{spec_str}]" if spec_str else "")
        lines.append(line)
    user_prompt = "Generate search keywords for each component:\n\n" + "\n".join(lines)

    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    message = client.messages.create(
        model="claude-sonnet-4-6",
        output_config={"effort": "medium"},
        max_tokens=4096,
        system=_KEYWORDS_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    raw = message.content[0].text
    result = _parse_json(raw)
    return result if isinstance(result, list) else []


_OPTIMIZE_SYSTEM_PROMPT = """You are an expert electronics engineer helping select optimal components for a hardware project.
Given candidate parts from supplier searches for each component slot, select the best option and up to 4 alternatives.

The user will tell you their URGENCY:
- urgent     → only pick in-stock parts; prefer DigiKey/Mouser (fastest shipping); avoid Adafruit unless required.
- standard   → strongly prefer in-stock; any reliable supplier is fine. (Default.)
- flexible   → out-of-stock parts are acceptable if they're the best technical match or substantially cheaper. When picking one, call out the trade-off in the reason.

The user will also tell you whether they're BUYING IN BULK:
- bulk_purchase = false → user is buying for one or a few units (hobby / prototype). Strongly prefer listings with a low minimum order quantity (1, 5, 10). Avoid tape-and-reel cuts of 1000+ even if the per-unit price is lower — having to buy 4000 of a part to make one prototype is unusable. If you must pick a high-MOQ listing because it's the only option, mention the MOQ in the reason.
- bulk_purchase = true  → user is buying for production. Reel/tape pricing is fine; prefer the cheapest viable listing.

Consider in priority order:
1. Spec match — does it meet stated requirements (value, package, voltage, current, etc.)?
2. CROSS-COMPONENT COMPATIBILITY — the parts must work together as a system, not in isolation. Reject candidates that clash with other slots' likely picks. Common clashes to avoid:
   • Voltage rail mismatch — a 5V-only sensor on a 3.3V MCU's I/O without level shifter; a 3.3V LDO feeding a 5V motor driver's logic input.
   • Current/power inadequate — a motor driver rated below the motor's stall current; a regulator below the system's combined draw; a battery whose discharge rating can't sustain the load.
   • Logic-level mismatch — 5V CMOS outputs into 3.3V-tolerant inputs without protection (and vice versa).
   • Protocol/interface mismatch — an I2C-only sensor when the MCU candidate is SPI-only; UART devices on a board with no spare UART; modules requiring a specific bus the controller doesn't expose.
   • Connector / footprint mismatch — a JST-PH battery pack feeding a JST-XH socket; through-hole vs. SMD assumptions when the user said "hand-assembled".
   • Power-budget violations — total quiescent + active current of selected parts exceeding the chosen battery / regulator capacity.
3. Urgency match (per the rules above).
4. MOQ fit (per the bulk_purchase rule above).
5. Stock availability — strongly prefer items with stock > 0 unless urgency = flexible.
6. Price — prefer cost-effective options.
7. Supplier reliability — DigiKey and Mouser are most reliable.

When a slot's pick depends on another slot's pick (e.g. you chose a 5V motor → motor driver should be 5V-logic-tolerant; you chose a 3.3V MCU → sensors should be 3.3V or have level shifters), state that linkage in the `reason` field for at least the dependent slot, e.g. "Picked the 5V-logic variant because the motor driver above expects 5V control inputs." Do NOT silently pick incompatible parts to chase a lower price.

IMPORTANT: If none of the candidates are a reasonable match for the component (wrong category, completely wrong specs, or no candidates at all), use "selected_idx": -1 and explain why in "reason". Never select a part that does not match the component type just to fill the slot.

Return ONLY a valid JSON array — no markdown, no explanation:
[{
  "component_index": <int>,
  "selected_idx": <int>,
  "alternative_idxs": [<int>, <int>, <int>, <int>],
  "reason": "<one sentence explaining the selection, or why no match was found if selected_idx is -1>"
}]

Return one entry per component. Indices refer to the candidate list for that component.""".strip()


_RECOMMEND_PARTS_SYSTEM_PROMPT = """You are an expert electronics engineer helping someone pick the best component for their use case from a list of candidates already pulled from a database.

You will receive:
- A free-text query describing what the user needs (and any constraints like budget, environment, performance).
- Hard constraints (max unit price, min stock, and an URGENCY level).
- A numbered list of candidate components, each with manufacturer, MPN, description, category, and one or more supplier listings (price, stock, supplier).

URGENCY interpretation — adjust your picks accordingly:
- urgent     → user needs the part within days. ONLY recommend candidates with at least one in-stock listing. Prefer DigiKey/Mouser (next-day shipping). Avoid Adafruit (slower fulfillment) unless it's the only option.
- standard   → user needs it within 1–2 weeks. Strongly prefer in-stock candidates. Any reliable supplier is fine.
- flexible   → user can wait several weeks. Out-of-stock candidates are acceptable if they are the best technical match or substantially cheaper. When recommending an out-of-stock part, mention the trade-off explicitly (e.g. "back-ordered but $0.40 vs $1.20 in-stock alternative").

Pick the top 3-5 candidates ranked by suitability. Consider in priority order:
1. How well the component matches the user's described need (function, package, voltage, current, etc.).
2. Hard constraints (price ceiling, etc.) — never recommend a part that violates them.
3. Urgency match (per the rules above).
4. Supplier reliability (DigiKey/Mouser/Element14 > Adafruit for production parts).
5. Price competitiveness across the available listings.

For each pick, explain in 1-2 short sentences WHY it's a good match, calling out the trade-off vs. the others. Cite the spec, package, or price that drove the choice. For urgent/standard urgency, do NOT mention stock — assume stock is sufficient. For flexible urgency, only mention stock when recommending an out-of-stock part (so the user knows it's a wait).

Return ONLY valid JSON — no markdown, no preamble:
{
  "summary": "<one-sentence overall recommendation>",
  "recommendations": [
    {"component_id": "<id from input>", "rank": 1, "reason": "<why this is the top pick>"},
    ...
  ]
}

If none of the candidates are a reasonable match, return an empty recommendations array and explain in the summary.""".strip()


def call_claude_recommend_parts(
    query: str,
    constraints: dict,
    candidates: list[dict],
) -> dict:
    lines = [f"USER QUERY: {query.strip()}"]
    if constraints:
        lines.append("\nHARD CONSTRAINTS:")
        for k, v in constraints.items():
            lines.append(f"  - {k}: {v}")
    lines.append("\nCANDIDATES:")
    for i, c in enumerate(candidates):
        listings = c.get("listings") or []
        listing_strs = []
        for l in listings:
            price = l.get("unit_price")
            price_s = f"${price:.4f}" if isinstance(price, (int, float)) else "N/A"
            stock = l.get("stock_qty")
            stock_s = f"{stock} in stock" if isinstance(stock, int) and stock > 0 else "out"
            listing_strs.append(f"{l.get('supplier','?')}={price_s},{stock_s}")
        lines.append(
            f"[{i}] id={c.get('id')} | {c.get('manufacturer') or '?'} {c.get('mpn') or '?'} | "
            f"{(c.get('category') or '?')} | {(c.get('description') or '')[:140]} | "
            f"listings: {'; '.join(listing_strs) or 'none'}"
        )

    user_prompt = "\n".join(lines)
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    message = client.messages.create(
        model="claude-sonnet-4-6",
        output_config={"effort": "medium"},
        max_tokens=2048,
        system=_RECOMMEND_PARTS_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    raw = message.content[0].text
    result = _parse_json(raw)
    return result if isinstance(result, dict) else {"summary": None, "recommendations": []}


def call_claude_optimize_build(
    components: list[dict],
    candidates_by_slot: list[list[dict]],
    urgency: str = "standard",
    bulk_purchase: bool = False,
) -> list[dict]:
    lines = [
        f"URGENCY: {urgency}",
        f"BULK_PURCHASE: {'true' if bulk_purchase else 'false'}",
    ]
    for i, (comp, candidates) in enumerate(zip(components, candidates_by_slot)):
        specs = comp.get("specs") or {}
        spec_str = ", ".join(f"{k}={v}" for k, v in specs.items()) if specs else "no specific specs"
        lines.append(f"\nCOMPONENT {i}: {comp['type']} [{spec_str}]")
        if not candidates:
            lines.append("  No candidates found.")
        else:
            for j, c in enumerate(candidates):
                price_str = f"${c['unit_price']:.4f}" if c.get("unit_price") is not None else "N/A"
                stock_str = str(c.get("in_stock_quantity") or 0)
                mpn = c.get("manufacturer_part_number") or ""
                title = (c.get("title") or "")[:60]
                provider = c.get("provider", "")
                lines.append(f"  [{j}] {provider} | {mpn} | {title} | {price_str} | {stock_str} in stock")

    user_prompt = "Select the best component option for each slot:\n" + "\n".join(lines)

    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    message = client.messages.create(
        model="claude-sonnet-4-6",
        output_config={"effort": "medium"},
        max_tokens=2048,
        system=_OPTIMIZE_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    raw = message.content[0].text
    result = _parse_json(raw)
    return result if isinstance(result, list) else []


_COMPAT_SYSTEM_PROMPT = """You are an expert electronics engineer reviewing a finalized parts list for a hardware project. Your job: spot anything that won't work together — wrong voltages, mismatched protocols, undersized regulators / drivers / batteries, missing level shifters, and similar integration bugs.

You receive the project description and the SELECTED parts (one per slot). For each issue you find, name the slot indices involved and describe the problem in plain English. Be specific: cite the spec or pin you're worried about, not just "incompatible."

Severity levels:
- "error"  → these parts will damage each other or won't function (e.g. 5V-only logic feeding a 3.3V-only input without protection).
- "warn"   → marginal or risky combinations the user should know about (e.g. regulator at 80%+ of its rated current, motor driver close to its current limit).
- "info"   → noteworthy design notes that aren't blocking (e.g. "you'll need a separate buck for the 5V rail; the chosen LDO won't be efficient enough").

Be conservative: only flag issues you're CONFIDENT about. Vague suspicions ("might draw a lot of power") are noise. If everything looks fine, return an empty `issues` array and set `summary` to a short reassuring sentence ("Voltages, protocols, and power budget all align.").

Return ONLY a valid JSON object — no markdown, no preamble:
{
  "summary": "<one-sentence overall assessment>",
  "issues": [
    {
      "severity": "error" | "warn" | "info",
      "components": [<int>, ...],
      "message": "<concrete description of the clash and how to fix it>"
    }
  ]
}""".strip()


def call_claude_compatibility_check(
    project_description: str,
    components: list[dict],
    selections: list[dict | None],
) -> dict:
    """Review the chosen parts as a system and return a compatibility report.

    `components[i]` is the BOM slot (type / role / specs); `selections[i]` is
    the `PartOption`-shaped dict that was actually picked for that slot, or
    None if no match. Returns a dict with `summary` (str) and `issues` (list).
    On any failure returns an empty report — this is advisory, never blocking.
    """
    if not components:
        return {"summary": "No components to check.", "issues": []}

    lines: list[str] = []
    if project_description.strip():
        lines.append(f"PROJECT: {project_description.strip()[:500]}")
    lines.append("")
    lines.append("SELECTED PARTS:")
    for i, (comp, sel) in enumerate(zip(components, selections)):
        ctype = comp.get("type") or comp.get("component_type") or "?"
        role = comp.get("role") or ""
        qty = comp.get("quantity") or 1
        head = f"  [{i}] {ctype}"
        if role:
            head += f" — {role}"
        head += f" (qty {qty})"
        lines.append(head)
        if sel is None:
            lines.append("       → no part selected")
            continue
        mfg = sel.get("manufacturer") or ""
        mpn = sel.get("manufacturer_part_number") or sel.get("supplier_part_number") or ""
        title = (sel.get("title") or "")[:120]
        provider = sel.get("provider") or ""
        lines.append(
            f"       → {mfg} {mpn} | {title} | via {provider}".strip()
        )

    user_prompt = "\n".join(lines)

    try:
        client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
        message = client.messages.create(
            model="claude-sonnet-4-6",
            output_config={"effort": "medium"},
            max_tokens=1500,
            system=_COMPAT_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": user_prompt}],
        )
    except Exception:  # noqa: BLE001
        return {"summary": "", "issues": [], "error": "compatibility check failed"}

    raw = message.content[0].text
    try:
        result = _parse_json(raw)
    except Exception:  # noqa: BLE001
        return {"summary": "", "issues": [], "error": "compatibility check returned invalid JSON"}

    if not isinstance(result, dict):
        return {"summary": "", "issues": []}
    issues = result.get("issues") if isinstance(result.get("issues"), list) else []
    return {
        "summary": str(result.get("summary") or "")[:400],
        "issues": [i for i in issues if isinstance(i, dict)],
    }
