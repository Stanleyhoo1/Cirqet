import json
import os
import re
from typing import Any

import anthropic

from app.scripts.build_components_list import SYSTEM_PROMPT, build_user_prompt


def _parse_json(text: str) -> Any:
    text = text.strip()
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if match:
        text = match.group(1).strip()
    return json.loads(text)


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
        model="claude-sonnet-4-5",
        max_tokens=8192,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": build_user_prompt(full_description)}],
    )
    if message.stop_reason == "max_tokens":
        raise ValueError("Claude response was truncated (too many components — try a simpler project description).")
    raw = message.content[0].text
    print("Claude raw response:", raw)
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
        model="claude-sonnet-4-5",
        max_tokens=4096,
        system=_KEYWORDS_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    raw = message.content[0].text
    result = _parse_json(raw)
    return result if isinstance(result, list) else []


_OPTIMIZE_SYSTEM_PROMPT = """You are an expert electronics engineer helping select optimal components for a hardware project.
Given candidate parts from supplier searches for each component slot, select the best option and up to 4 alternatives.

Consider in priority order:
1. Spec match — does it meet stated requirements (value, package, voltage, current, etc.)?
2. Stock availability — strongly prefer items with stock > 0
3. Price — prefer cost-effective options
4. Supplier reliability — DigiKey and Mouser are most reliable

IMPORTANT: If none of the candidates are a reasonable match for the component (wrong category, completely wrong specs, or no candidates at all), use "selected_idx": -1 and explain why in "reason". Never select a part that does not match the component type just to fill the slot.

Return ONLY a valid JSON array — no markdown, no explanation:
[{
  "component_index": <int>,
  "selected_idx": <int>,
  "alternative_idxs": [<int>, <int>, <int>, <int>],
  "reason": "<one sentence explaining the selection, or why no match was found if selected_idx is -1>"
}]

Return one entry per component. Indices refer to the candidate list for that component.""".strip()


def call_claude_optimize_build(
    components: list[dict],
    candidates_by_slot: list[list[dict]],
) -> list[dict]:
    lines = []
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
        model="claude-sonnet-4-5",
        max_tokens=2048,
        system=_OPTIMIZE_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    raw = message.content[0].text
    result = _parse_json(raw)
    return result if isinstance(result, list) else []
