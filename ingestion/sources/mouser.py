"""Mouser API source for component data."""
import re

import httpx

from ingestion.config import MOUSER_API_KEY

_SEARCH_URL = "https://api.mouser.com/api/v1/search/keyword"
_MAX_RECORDS_PER_CALL = 50


async def search_by_keyword(
    keyword: str, offset: int, limit: int, _token: str | None = None
) -> list[dict]:
    records = min(limit, _MAX_RECORDS_PER_CALL)
    body = {
        "SearchByKeywordRequest": {
            "keyword": keyword,
            "records": records,
            "startingRecord": offset,
            "searchOptions": "InStock",
            "searchWithYourSignUpLanguage": "",
            "mouserPaysCustomsAndDuties": False,
        }
    }
    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.post(
            f"{_SEARCH_URL}?apiKey={MOUSER_API_KEY}",
            json=body,
            headers={"Content-Type": "application/json"},
        )
        if resp.status_code == 400:
            return []
        resp.raise_for_status()
        data = resp.json()

    if data.get("Errors"):
        return []
    return data.get("SearchResults", {}).get("Parts", []) or []


def _parse_stock(availability: str | None) -> int | None:
    if not availability:
        return None
    match = re.search(r"(\d[\d,]*)", availability)
    return int(match.group(1).replace(",", "")) if match else None


def _parse_price(part: dict) -> tuple[float | None, int | None]:
    breaks = part.get("PriceBreaks") or []
    if not breaks:
        return None, None
    first = breaks[0]
    raw = first.get("Price", "") or ""
    qty_raw = first.get("Quantity")
    moq = int(qty_raw) if isinstance(qty_raw, (int, float)) and qty_raw > 0 else 1
    numeric = re.sub(r"[^\d.]", "", raw)
    try:
        price = float(numeric) if numeric else None
    except ValueError:
        price = None
    return price, moq


def _parse_lead_time(lead_time: str | None) -> int | None:
    if not lead_time:
        return None
    match = re.search(r"(\d+)", lead_time)
    return int(match.group(1)) if match else None


def normalize(raw: dict) -> dict:
    price, moq = _parse_price(raw)

    specs: dict[str, str] = {}
    for attr in raw.get("ProductAttributes") or []:
        name = (attr.get("AttributeName") or "").strip()
        value = (attr.get("AttributeValue") or "").strip()
        if name and value:
            specs[name] = value

    category = (raw.get("Category") or "").strip() or None
    description = (raw.get("Description") or "").strip() or None

    return {
        "mpn": (raw.get("ManufacturerPartNumber") or "").strip() or None,
        "manufacturer": (raw.get("Manufacturer") or "").strip() or None,
        "description": description,
        "category": category,
        "datasheet_url": raw.get("DataSheetUrl") or None,
        "specs": specs,
        "listing": {
            "supplier": "mouser",
            "supplier_pn": (raw.get("MouserPartNumber") or "").strip() or None,
            "unit_price": price,
            "stock_qty": _parse_stock(raw.get("Availability")),
            "min_order_qty": moq,
            "lead_time_days": _parse_lead_time(raw.get("LeadTime")),
            "image_url": (raw.get("ImagePath") or "").strip() or None,
            "product_url": (raw.get("ProductDetailUrl") or "").strip() or None,
        },
    }
