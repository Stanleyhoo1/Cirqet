"""Query expansion for component search.

Bridges the gap between equivalent ways a user might describe a value:
"10k resistor", "10kΩ", "10kohm", and "10000 ohm resistor" should all hit the
same parts. We expand the input into:

  * `expanded_text` — the original query with synonym variants appended.
    Used as the embedding input and as the trigram comparison string so any
    spelling that suppliers use shows up under at least one signal.
  * `token_groups` — list of synonym groups for the strict ILIKE filter.
    Within a group, ANY variant matching is enough; across groups, all groups
    must match. So strict filtering on "10k" accepts a row whose description
    says "10kΩ" OR "10000 ohm" but still drops rows that don't mention the
    value at all.
  * `has_value_token` — True when at least one resistor value was detected.
    Used downstream to enable the assortment-kit penalty.

Only resistor values (with k/M/G prefixes, optional Ω/ohm suffix) are handled.
Capacitors and inductors can be added the same way later.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


# Match a resistor value. Examples:
#   10k, 10K, 10kΩ, 10kohm, 4.7M, 220 (only when ohm/Ω is present elsewhere)
# Captures (number, prefix, unit). The unit is optional — a bare "10k" is
# fine, but a bare "100" is ambiguous and only treated as ohms when the rest
# of the query mentions resistors.
_VALUE_RE = re.compile(
    r"(?<![\w.])(\d+(?:\.\d+)?)\s*([kKMG])?\s*(Ω|ohms?)?(?!\w)",
    re.IGNORECASE,
)

# Words elsewhere in the query that confirm "this is a resistor question",
# letting us treat bare numbers ("220") as ohm values.
_RESISTOR_HINT_RE = re.compile(
    r"\b(resistor|resistors|resistance|Ω|ohm|ohms)\b",
    re.IGNORECASE,
)

# Tokens that don't add meaning to a value query but disrupt tokenization.
_TOKEN_SPLIT = re.compile(r"[\s\-/_,;()\[\]]+")

# Prefix → multiplier in ohms.
_PREFIX_MULT = {"": 1, "k": 1_000, "m": 1_000_000, "g": 1_000_000_000}


@dataclass
class ExpandedQuery:
    expanded_text: str
    token_groups: list[list[str]]
    has_value_token: bool


def _fmt_number(n: float) -> str:
    if n == int(n):
        return str(int(n))
    # Strip trailing zeros from a fractional value: 4.70 → 4.7
    s = f"{n:.6f}".rstrip("0").rstrip(".")
    return s


def _resistor_synonyms(num_str: str, prefix: str, unit: str | None) -> list[str]:
    """Generate equivalent forms for a single matched resistor value."""
    try:
        num = float(num_str)
    except ValueError:
        return []
    mult = _PREFIX_MULT[prefix.lower()] if prefix else 1
    ohms = num * mult

    forms: set[str] = set()
    num_fmt = _fmt_number(num)

    if prefix:
        # Abbreviated forms keep the prefix.
        p = prefix
        forms.add(f"{num_fmt}{p}")
        forms.add(f"{num_fmt}{p}Ω")
        forms.add(f"{num_fmt}{p}ohm")

    # Full numeric ohm form.
    full = _fmt_number(ohms)
    forms.add(full)
    forms.add(f"{full}Ω")
    forms.add(f"{full}ohm")

    # Always include the original token so the user's literal spelling is
    # preferred when it happens to match.
    if unit:
        forms.add(f"{num_fmt}{prefix}{unit}".strip())

    return [f for f in forms if f]


def expand_query(query: str) -> ExpandedQuery:
    text = query.strip()
    if not text:
        return ExpandedQuery(expanded_text="", token_groups=[], has_value_token=False)

    has_resistor_hint = bool(_RESISTOR_HINT_RE.search(text))

    extra_terms: list[str] = []
    token_groups: list[list[str]] = []
    has_value = False
    consumed_spans: list[tuple[int, int]] = []

    for m in _VALUE_RE.finditer(text):
        num_str, prefix, unit = m.group(1), m.group(2) or "", m.group(3)
        literal = text[m.start() : m.end()].strip()

        # Decide whether this match should be expanded as an ohm value or kept
        # as a literal token (so e.g. "0805" stays as a strict-filter group
        # without growing into "805 ohm" synonyms).
        skip_expansion = False
        if not prefix and not unit and not has_resistor_hint:
            skip_expansion = True
        elif not prefix and not unit and float(num_str) < 10:
            skip_expansion = True
        elif (
            not prefix
            and not unit
            and num_str.startswith("0")
            and "." not in num_str
            and len(num_str) == 4
        ):
            # SMD package code (0402, 0603, 0805) — keep as literal.
            skip_expansion = True

        if skip_expansion:
            # Only mark the span consumed if we're emitting a literal token
            # group for it; otherwise let the regular tokenizer pick up the
            # surrounding text (handles cases like "1%" where the regex
            # matched the bare "1" but we want "1%" to remain as a token).
            if literal and len(literal) >= 2:
                consumed_spans.append((m.start(), m.end()))
                token_groups.append([literal.lower()])
            continue

        synonyms = _resistor_synonyms(num_str, prefix, unit)
        consumed_spans.append((m.start(), m.end()))
        if not synonyms:
            if literal and len(literal) >= 2:
                token_groups.append([literal.lower()])
            continue
        has_value = True
        token_groups.append(synonyms)
        extra_terms.extend(synonyms)

    # Strict-filter token groups for non-value words (e.g. "resistor", "1%",
    # "0805"). Skip anything inside a consumed value span.
    def _in_consumed(pos: int) -> bool:
        return any(s <= pos < e for s, e in consumed_spans)

    # Naive token split for the rest of the query.
    cursor = 0
    for match in _TOKEN_SPLIT.finditer(text):
        if cursor < match.start():
            tok = text[cursor : match.start()]
            tok_pos = cursor
            cursor = match.end()
            if _in_consumed(tok_pos):
                continue
            tok_clean = tok.strip().lower()
            if len(tok_clean) >= 2 and not _is_value_like(tok_clean):
                token_groups.append([tok_clean])
    if cursor < len(text):
        tok = text[cursor:]
        if not _in_consumed(cursor):
            tok_clean = tok.strip().lower()
            if len(tok_clean) >= 2 and not _is_value_like(tok_clean):
                token_groups.append([tok_clean])

    expanded_text = text
    if extra_terms:
        # Dedupe while preserving order.
        seen: set[str] = set()
        ordered: list[str] = []
        for t in extra_terms:
            tl = t.lower()
            if tl in seen:
                continue
            seen.add(tl)
            ordered.append(t)
        expanded_text = f"{text} {' '.join(ordered)}"

    return ExpandedQuery(
        expanded_text=expanded_text,
        token_groups=token_groups,
        has_value_token=has_value,
    )


def _is_value_like(tok: str) -> bool:
    """Heuristic to skip tokens that look like values we already handled."""
    return bool(_VALUE_RE.fullmatch(tok))
