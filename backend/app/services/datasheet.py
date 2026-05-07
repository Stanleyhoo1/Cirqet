import ipaddress
import re
import socket
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO
from threading import Lock
from typing import Any
from urllib.parse import urlparse

import requests
from pypdf import PdfReader

from app.config import (
    DATASHEET_CACHE_TTL_SECONDS,
    DATASHEET_ENRICH_MAX_ITEMS,
    DATASHEET_ENRICH_MAX_WORKERS,
    DATASHEET_HTTP_TIMEOUT_SECONDS,
)
from app.schemas import AggregatedSearchItem, DatasheetParseResponse

# Cap how much we'll download for any single datasheet. Real datasheets top
# out at a few MB; anything bigger is either misclassified content or an
# attempted DoS. Mirrors the upload limit in /datasheets/parse-file.
_MAX_DATASHEET_BYTES = 20 * 1024 * 1024


class UnsafeDatasheetUrlError(ValueError):
    """Raised when a requested URL would resolve to a private / loopback IP
    or otherwise looks like an SSRF probe. Raised before any HTTP call so
    we don't leak whether the internal target exists."""

# ---------------------------------------------------------------------------
# PDF parsing
# ---------------------------------------------------------------------------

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
    return ", ".join(interfaces) if interfaces else None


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

    chunk = text[start_idx : start_idx + 3500]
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


# ---------------------------------------------------------------------------
# Datasheet cache + URL/bytes helpers
# ---------------------------------------------------------------------------

_datasheet_cache: dict[str, tuple[float, DatasheetParseResponse]] = {}
_datasheet_cache_lock = Lock()


def _datasheet_cache_get(cache_key: str) -> DatasheetParseResponse | None:
    with _datasheet_cache_lock:
        entry = _datasheet_cache.get(cache_key)
        if entry is None:
            return None
        cached_at, cached_payload = entry
        if time.time() - cached_at > DATASHEET_CACHE_TTL_SECONDS:
            del _datasheet_cache[cache_key]
            return None
        return cached_payload


def _datasheet_cache_set(cache_key: str, payload: DatasheetParseResponse) -> None:
    with _datasheet_cache_lock:
        _datasheet_cache[cache_key] = (time.time(), payload)


def parse_datasheet_bytes(pdf_bytes: bytes, source: str, cache_key: str) -> DatasheetParseResponse:
    cached = _datasheet_cache_get(cache_key)
    if cached is not None:
        return cached.model_copy(update={"cache_hit": True})

    parsed = parse_datasheet(pdf_bytes)
    response = DatasheetParseResponse(
        part_number=parsed.get("part_number"),
        manufacturer=parsed.get("manufacturer"),
        summary=parsed.get("summary") or "",
        key_specs=parsed.get("key_specs") or {},
        absolute_maximum_ratings=parsed.get("absolute_maximum_ratings") or {},
        electrical_characteristics=parsed.get("electrical_characteristics") or {},
        text_length=int(parsed.get("text_length") or 0),
        cache_hit=False,
        source=source,
    )
    _datasheet_cache_set(cache_key, response)
    return response


def looks_like_pdf(content: bytes) -> bool:
    return content[:1024].lstrip().startswith(b"%PDF-")


def _validate_public_url(url: str) -> str:
    """Reject URLs that would let the server-side fetch hit internal targets.

    SSRF guards:
      - Scheme must be http/https — `file://`, `gopher://`, etc. are out.
      - Host must resolve to a public, routable IP. Private (RFC1918),
        loopback, link-local, multicast, reserved ranges all rejected.
      - Cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`)
        fall out of the link-local block by IP and the explicit hostname check
        below catches the DNS form.

    We DNS-resolve here, then trust `requests` to connect to that same
    resolution moments later. There's a TOCTOU window where a hostile DNS
    could flip the answer between the check and the fetch (DNS rebinding);
    closing that fully would require pinning the connection to the resolved
    IP. For a datasheet fetch it's acceptable risk — the response still has
    to be a parseable PDF, which kills most rebinding payloads.
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise UnsafeDatasheetUrlError("Datasheet URL must use http or https.")
    host = parsed.hostname
    if not host:
        raise UnsafeDatasheetUrlError("Datasheet URL is missing a host.")

    blocked_hosts = {"localhost", "metadata.google.internal", "metadata"}
    if host.lower() in blocked_hosts or host.lower().endswith(".internal"):
        raise UnsafeDatasheetUrlError("Datasheet URL host is not allowed.")

    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise UnsafeDatasheetUrlError("Datasheet URL host could not be resolved.") from exc

    for info in infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise UnsafeDatasheetUrlError("Datasheet URL resolves to a non-public address.")
    return url


def _download_with_cap(url: str, max_bytes: int = _MAX_DATASHEET_BYTES) -> tuple[bytes, str]:
    """Stream a URL into memory but stop once we've read `max_bytes`.

    Returns (body, content_type). Raises ValueError when the upstream
    advertises (or actually delivers) more than the cap — guards against a
    malicious URL that would otherwise OOM the worker.
    """
    with requests.get(url, timeout=DATASHEET_HTTP_TIMEOUT_SECONDS, stream=True) as response:
        response.raise_for_status()
        declared = response.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > max_bytes:
            raise ValueError(f"Datasheet exceeds {max_bytes} byte limit.")
        chunks: list[bytes] = []
        total = 0
        for chunk in response.iter_content(chunk_size=64 * 1024):
            if not chunk:
                continue
            total += len(chunk)
            if total > max_bytes:
                raise ValueError(f"Datasheet exceeds {max_bytes} byte limit.")
            chunks.append(chunk)
        return b"".join(chunks), response.headers.get("content-type", "").lower()


def parse_datasheet_from_url(url: str) -> DatasheetParseResponse:
    normalized_url = url.strip()
    cache_key = f"url:{normalized_url.lower()}"
    cached = _datasheet_cache_get(cache_key)
    if cached is not None:
        return cached.model_copy(update={"cache_hit": True})

    _validate_public_url(normalized_url)
    body, content_type = _download_with_cap(normalized_url)

    if "pdf" not in content_type and not normalized_url.lower().endswith(".pdf"):
        raise ValueError("URL does not appear to point to a PDF datasheet.")

    if not looks_like_pdf(body):
        raise ValueError("Datasheet URL did not return valid PDF content.")

    return parse_datasheet_bytes(body, source=normalized_url, cache_key=cache_key)


def enrich_with_datasheet_details(items: list[AggregatedSearchItem]) -> None:
    candidates = [item for item in items if item.datasheet_url]
    if not candidates:
        return

    to_parse = candidates[:DATASHEET_ENRICH_MAX_ITEMS]
    for item in candidates[DATASHEET_ENRICH_MAX_ITEMS:]:
        item.datasheet_parse_error = "Skipped due to datasheet parsing latency budget."

    def enrich_one(
        item: AggregatedSearchItem,
    ) -> tuple[AggregatedSearchItem, DatasheetParseResponse | None, str | None]:
        try:
            parsed = parse_datasheet_from_url(item.datasheet_url or "")
            return item, parsed, None
        except UnsafeDatasheetUrlError:
            # Supplier-supplied URLs that resolve internally are almost
            # certainly junk metadata, not exploit attempts — treat as a
            # benign skip rather than surfacing the SSRF wording to users.
            return item, None, "Datasheet URL skipped (non-public host)."
        except requests.RequestException as exc:
            return item, None, f"Failed to download datasheet: {exc}"
        except Exception as exc:
            return item, None, f"Failed to parse datasheet: {exc}"

    with ThreadPoolExecutor(max_workers=DATASHEET_ENRICH_MAX_WORKERS) as executor:
        futures = [executor.submit(enrich_one, item) for item in to_parse]
        for future in as_completed(futures):
            item, parsed, error = future.result()
            if parsed is not None:
                item.datasheet_summary = parsed.summary
                item.datasheet_key_specs = parsed.key_specs
                item.datasheet_absolute_maximum_ratings = parsed.absolute_maximum_ratings
                item.datasheet_electrical_characteristics = parsed.electrical_characteristics
                item.datasheet_parse_error = None
            else:
                item.datasheet_parse_error = error
