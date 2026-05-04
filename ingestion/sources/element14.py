"""Element14 (Farnell) API source for component data."""
import re

import httpx

from ingestion.config import ELEMENT14_API_KEY, ELEMENT14_STORE_ID

_SEARCH_URL = "https://api.element14.com/catalog/products"
_MAX_RECORDS_PER_CALL = 100


async def search_by_keyword(
    keyword: str, offset: int, limit: int, _token: str | None = None
) -> list[dict]:
    params = {
        "callInfo.responseDataFormat": "JSON",
        "callInfo.apiKey": ELEMENT14_API_KEY,
        "term": f"any:{keyword}",
        "storeInfo.id": ELEMENT14_STORE_ID,
        "resultsSettings.offset": offset,
        "resultsSettings.numberOfResults": min(limit, _MAX_RECORDS_PER_CALL),
        "resultsSettings.refinements.filters": "inStock",
        "resultsSettings.responseGroup": "large",
    }
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(_SEARCH_URL, params=params)
        if resp.status_code == 400:
            return []
        resp.raise_for_status()
        payload = resp.json()

    if not isinstance(payload, dict):
        return []

    keyword_return = payload.get("keywordSearchReturn")
    if isinstance(keyword_return, dict) and isinstance(keyword_return.get("products"), list):
        return [p for p in keyword_return["products"] if isinstance(p, dict)]

    if isinstance(payload.get("products"), list):
        return [p for p in payload["products"] if isinstance(p, dict)]

    for value in payload.values():
        if isinstance(value, dict) and isinstance(value.get("products"), list):
            return [p for p in value["products"] if isinstance(p, dict)]
    return []


def _extract_price(product: dict, moq: int) -> float | None:
    prices = product.get("prices")
    if not isinstance(prices, list) or not prices:
        return None
    for pb in prices:
        if not isinstance(pb, dict):
            continue
        from_qty = pb.get("from", 0)
        to_qty = pb.get("to", float("inf"))
        if from_qty <= moq <= to_qty:
            value = pb.get("cost") or pb.get("price")
            if isinstance(value, (int, float)) and value >= 0.01:
                return float(value)
    first = prices[0]
    if isinstance(first, dict):
        value = first.get("cost") or first.get("price")
        if isinstance(value, (int, float)) and value >= 0.01:
            return float(value)
    return None


def _parse_stock(product: dict) -> int | None:
    stock = product.get("stock")
    if isinstance(stock, dict):
        for nested_key in ("level", "inv"):
            nested_value = stock.get(nested_key)
            if isinstance(nested_value, int):
                return nested_value
            if isinstance(nested_value, float):
                return int(nested_value)
            if isinstance(nested_value, str):
                digits = re.sub(r"[^0-9]", "", nested_value)
                if digits:
                    return int(digits)
    for key in ("inv", "inventory", "stock", "stockLevel"):
        value = product.get(key)
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value)
        if isinstance(value, str):
            digits = re.sub(r"[^0-9]", "", value)
            if digits:
                return int(digits)
    return None


def _build_image_url(product: dict) -> str | None:
    image = product.get("image")
    if not isinstance(image, dict):
        return None
    base_name = image.get("baseName")
    if not isinstance(base_name, str) or not base_name:
        return None
    locale = "en_US" if image.get("vrntPath", "") == "nio/" else "en_GB"
    return (
        f"https://{ELEMENT14_STORE_ID}/productimages/standard/"
        f"{locale}/{base_name.lstrip('/')}"
    )


def _extract_datasheet_url(product: dict) -> str | None:
    datasheets = product.get("datasheets")
    if not isinstance(datasheets, list):
        return None
    for ds in datasheets:
        if isinstance(ds, dict) and isinstance(ds.get("url"), str):
            return ds["url"]
    return None


def normalize(raw: dict) -> dict:
    moq_raw = raw.get("translatedMinimumOrderQuality") or raw.get("packSize") or 1
    try:
        moq = int(moq_raw) if float(moq_raw) > 0 else 1
    except (TypeError, ValueError):
        moq = 1

    specs: dict[str, str] = {}
    for attr in raw.get("attributes") or []:
        if not isinstance(attr, dict):
            continue
        name = (attr.get("attributeLabel") or "").strip()
        value = (attr.get("attributeValue") or "").strip()
        unit = (attr.get("attributeUnit") or "").strip()
        if name and value:
            specs[name] = f"{value} {unit}".strip() if unit else value

    description = (raw.get("displayName") or raw.get("translatedDisplayName") or "").strip() or None

    category = None
    cat_hier = raw.get("categoryHierarchy")
    if isinstance(cat_hier, list) and cat_hier:
        last = cat_hier[-1]
        if isinstance(last, dict):
            category = (last.get("name") or "").strip() or None
        elif isinstance(last, str):
            category = last.strip() or None
    if not category:
        category = (raw.get("category") or "").strip() or None or (
            (raw.get("vcpCategoryName") or "").strip() or None
        )

    sku = str(raw.get("sku") or "").strip() or None
    product_url = f"https://{ELEMENT14_STORE_ID}/p/{sku}" if sku else None

    return {
        "mpn": (
            raw.get("translatedManufacturerPartNumber")
            or raw.get("manufacturerPartNumber")
            or ""
        ).strip() or None,
        "manufacturer": (raw.get("brandName") or raw.get("vendorName") or "").strip() or None,
        "description": description,
        "category": category,
        "datasheet_url": _extract_datasheet_url(raw),
        "specs": specs,
        "listing": {
            "supplier": "element14",
            "supplier_pn": sku,
            "unit_price": _extract_price(raw, moq),
            "stock_qty": _parse_stock(raw),
            "min_order_qty": moq,
            "lead_time_days": None,
            "image_url": _build_image_url(raw),
            "product_url": product_url,
        },
    }
