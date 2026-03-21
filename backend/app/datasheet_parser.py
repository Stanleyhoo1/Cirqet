import re
from io import BytesIO
from typing import Any

from pypdf import PdfReader

# Known manufacturers for a lightweight first-pass identification.
KNOWN_MANUFACTURERS = [
    "Texas Instruments",
    "Analog Devices",
    "STMicroelectronics",
    "Microchip",
    "Infineon",
    "NXP",
    "Renesas",
    "onsemi",
    "Vishay",
    "ROHM",
    "ADI",
    "Maxim",
]


def parse_datasheet(pdf_bytes: bytes) -> dict[str, Any]:
    text = _extract_text(pdf_bytes)
    compact_text = _compact_whitespace(text)
    first_chunk = compact_text[:5000]

    part_number = _extract_part_number(first_chunk)
    manufacturer = _extract_manufacturer(first_chunk)
    summary = _extract_summary(compact_text)

    key_specs = {
        "supply_voltage": _find_pattern(
            compact_text,
            r"(?:supply voltage|operating voltage|vdd|vin)\D{0,30}(\d+(?:\.\d+)?\s*(?:to|-)\s*\d+(?:\.\d+)?\s*V|\d+(?:\.\d+)?\s*V)",
        ),
        "max_current": _find_pattern(
            compact_text,
            r"(?:max(?:imum)?\s+current|output current|io)\D{0,30}(\d+(?:\.\d+)?\s*(?:mA|A|uA))",
        ),
        "operating_temperature": _find_pattern(
            compact_text,
            r"(?:operating temperature|ambient temperature|ta)\D{0,30}(-?\d+\s*(?:to|-)\s*-?\d+\s*(?:°\s*)?C)",
        ),
        "clock_or_bandwidth": _find_pattern(
            compact_text,
            r"(?:max(?:imum)?\s+frequency|clock(?:\s+rate)?|bandwidth)\D{0,30}(\d+(?:\.\d+)?\s*(?:Hz|kHz|MHz|GHz))",
        ),
        "pin_count": _find_pattern(compact_text, r"(\d{1,3})\s*(?:-\s*)?pin"),
        "package": _find_pattern(
            compact_text,
            r"(?:package(?:\s+type)?|packages?)\D{0,30}([A-Z0-9][A-Za-z0-9\-]{2,30})",
        ),
        "interfaces": _find_interfaces(compact_text),
    }

    absolute_max = _extract_section_metrics(
        compact_text,
        ["absolute maximum ratings", "absolute maximum rating"],
    )
    electrical = _extract_section_metrics(
        compact_text,
        ["electrical characteristics", "electrical specification", "electrical specifications"],
    )

    return {
        "part_number": part_number,
        "manufacturer": manufacturer,
        "summary": summary,
        "key_specs": _drop_empty(key_specs),
        "absolute_maximum_ratings": absolute_max,
        "electrical_characteristics": electrical,
        "text_length": len(compact_text),
    }


def _extract_text(pdf_bytes: bytes) -> str:
    reader = PdfReader(BytesIO(pdf_bytes))
    chunks: list[str] = []
    for page in reader.pages[:25]:
        page_text = page.extract_text() or ""
        if page_text:
            chunks.append(page_text)
    return "\n".join(chunks)


def _compact_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _extract_part_number(text: str) -> str | None:
    patterns = [
        r"(?:part\s*(?:number|no\.?|#)\s*[:\-]?\s*)([A-Z0-9][A-Z0-9\-]{2,30})",
        r"\b([A-Z]{2,6}\d{2,6}[A-Z0-9\-]{0,12})\b",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            return match.group(1).upper()
    return None


def _extract_manufacturer(text: str) -> str | None:
    marker = re.search(
        r"(?:manufacturer|vendor|brand)\s*[:\-]\s*([A-Za-z0-9&.,\- ]{2,60})",
        text,
        flags=re.IGNORECASE,
    )
    if marker:
        return marker.group(1).strip()

    lowered = text.lower()
    for name in KNOWN_MANUFACTURERS:
        if name.lower() in lowered:
            return name
    return None


def _extract_summary(text: str) -> str:
    # Keep a concise first-sentence style summary when possible.
    snippet = text[:1200]
    sentence_match = re.search(r"([A-Z][^.]{30,220}\.)", snippet)
    if sentence_match:
        return sentence_match.group(1).strip()
    return snippet[:220].strip()


def _find_pattern(text: str, pattern: str) -> str | None:
    match = re.search(pattern, text, flags=re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return None


def _find_interfaces(text: str) -> str | None:
    interfaces = []
    for label in ("I2C", "SPI", "UART", "CAN", "USB", "SMBus", "LIN", "Ethernet"):
        if re.search(rf"\b{re.escape(label)}\b", text, flags=re.IGNORECASE):
            interfaces.append(label)
    if not interfaces:
        return None
    return ", ".join(interfaces)


def _extract_section_metrics(text: str, headings: list[str]) -> dict[str, str]:
    section_text = _extract_section_text(text, headings)
    if not section_text:
        return {}

    metrics: dict[str, str] = {}
    regex = re.compile(
        r"([A-Za-z][A-Za-z0-9 /().,_\-]{2,60})\s*(?:[:=]|\s)\s*"
        r"(-?\d+(?:\.\d+)?(?:\s*(?:to|-)\s*-?\d+(?:\.\d+)?)?\s*(?:V|mV|A|mA|uA|W|mW|Hz|kHz|MHz|GHz|%|°\s*C|C|ohm|kΩ|Ω)?)",
        flags=re.IGNORECASE,
    )

    for metric_name, metric_value in regex.findall(section_text):
        key = re.sub(r"\s+", " ", metric_name.strip().lower())
        value = re.sub(r"\s+", " ", metric_value.strip())
        if key and value and key not in metrics:
            metrics[key] = value
        if len(metrics) >= 30:
            break

    return metrics


def _extract_section_text(text: str, headings: list[str]) -> str | None:
    lowered = text.lower()
    start_idx = -1
    for heading in headings:
        idx = lowered.find(heading)
        if idx != -1:
            start_idx = idx
            break

    if start_idx == -1:
        return None

    # Grab a bounded chunk after the section heading.
    chunk = text[start_idx : start_idx + 3500]
    # Stop if another common section appears.
    stop_headings = [
        "pin configuration",
        "mechanical data",
        "ordering information",
        "application information",
        "typical characteristics",
    ]
    lowered_chunk = chunk.lower()
    end_idx = len(chunk)
    for stop in stop_headings:
        idx = lowered_chunk.find(stop)
        if idx > 100:
            end_idx = min(end_idx, idx)
    return chunk[:end_idx]


def _drop_empty(values: dict[str, str | None]) -> dict[str, str]:
    return {key: value for key, value in values.items() if value}
