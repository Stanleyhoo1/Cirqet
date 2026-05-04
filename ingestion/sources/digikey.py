import asyncio
import logging

import httpx

from ingestion.config import DIGIKEY_CLIENT_ID, DIGIKEY_CLIENT_SECRET

_TOKEN_URL = "https://api.digikey.com/v1/oauth2/token"
_SEARCH_URL = "https://api.digikey.com/products/v4/search/keyword"
_TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0)
_RETRIES = 4
_BACKOFF = 1.5

log = logging.getLogger(__name__)


async def _post_with_retry(client: httpx.AsyncClient, url: str, **kwargs) -> httpx.Response:
    last_exc: Exception | None = None
    for attempt in range(_RETRIES):
        try:
            return await client.post(url, **kwargs)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            wait = _BACKOFF ** attempt
            log.warning("digikey POST %s failed (%s); retry %d/%d in %.1fs",
                        url, exc.__class__.__name__, attempt + 1, _RETRIES, wait)
            await asyncio.sleep(wait)
    assert last_exc is not None
    raise last_exc


async def fetch_oauth_token() -> str:
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await _post_with_retry(
            client,
            _TOKEN_URL,
            data={
                "grant_type": "client_credentials",
                "client_id": DIGIKEY_CLIENT_ID,
                "client_secret": DIGIKEY_CLIENT_SECRET,
            },
        )
        resp.raise_for_status()
        return resp.json()["access_token"]


def _headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "X-DIGIKEY-Client-Id": DIGIKEY_CLIENT_ID,
        "X-DIGIKEY-Locale-Site": "US",
        "X-DIGIKEY-Locale-Language": "en",
        "X-DIGIKEY-Locale-Currency": "USD",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }


async def search_by_category(
    category_id: str, offset: int, limit: int, token: str
) -> list[dict]:
    body = {
        "Keywords": "",
        "Limit": limit,
        "Offset": offset,
        "FilterOptionsRequest": {
            "CategoryFilter": [{"Id": category_id}],
            "MarketPlaceFilter": "NoFilter",
        },
        "SortOptions": {
            "Field": "None",
            "SortOrder": "Ascending",
        },
    }
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await _post_with_retry(client, _SEARCH_URL, headers=_headers(token), json=body)
        if resp.status_code == 400:
            return []
        resp.raise_for_status()
        return resp.json().get("Products", [])


async def search_by_keyword(
    keyword: str, offset: int, limit: int, token: str
) -> list[dict]:
    body = {
        "Keywords": keyword,
        "Limit": limit,
        "Offset": offset,
        "FilterOptionsRequest": {
            "MarketPlaceFilter": "NoFilter",
        },
        "SortOptions": {
            "Field": "None",
            "SortOrder": "Ascending",
        },
    }
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await _post_with_retry(client, _SEARCH_URL, headers=_headers(token), json=body)
        if resp.status_code == 400:
            return []
        resp.raise_for_status()
        return resp.json().get("Products", [])


def normalize(raw: dict) -> dict:
    variations = raw.get("ProductVariations") or []
    first_variation = variations[0] if variations and isinstance(variations[0], dict) else {}

    try:
        pricing = first_variation.get("StandardPricing") or []
        unit_price = float(pricing[0]["UnitPrice"]) if pricing else float(raw["UnitPrice"])
    except (KeyError, IndexError, TypeError, ValueError):
        unit_price = None

    try:
        stock_qty = int(raw["QuantityAvailable"])
    except (KeyError, TypeError, ValueError):
        stock_qty = None

    try:
        min_order_qty = int(
            first_variation.get("MinimumOrderQuantity")
            or raw.get("MinimumOrderQuantity")
            or 0
        ) or None
    except (TypeError, ValueError):
        min_order_qty = None

    supplier_pn = (
        first_variation.get("DigiKeyProductNumber")
        or raw.get("DigiKeyPartNumber")
        or None
    )

    specs = {
        p["ParameterText"]: p["ValueText"]
        for p in raw.get("Parameters") or []
        if p.get("ParameterText") and p.get("ValueText")
    }

    desc = raw.get("Description") or {}
    description = (
        desc.get("DetailedDescription") or desc.get("ProductDescription")
        if isinstance(desc, dict) else str(desc)
    ) or None

    product_url = (
        raw.get("ProductUrl")
        or raw.get("ProductURL")
        or first_variation.get("ProductUrl")
        or (
            f"https://www.digikey.com/en/products/result?keywords={supplier_pn}"
            if supplier_pn
            else None
        )
    )

    return {
        "mpn": raw.get("ManufacturerProductNumber") or raw.get("ManufacturerPartNumber"),
        "manufacturer": (raw.get("Manufacturer") or {}).get("Name"),
        "description": description,
        "category": (raw.get("Category") or {}).get("Name"),
        "datasheet_url": raw.get("DatasheetUrl") or None,
        "specs": specs,
        "listing": {
            "supplier": "digikey",
            "supplier_pn": supplier_pn,
            "unit_price": unit_price,
            "stock_qty": stock_qty,
            "min_order_qty": min_order_qty,
            "lead_time_days": None,
            "image_url": raw.get("PhotoUrl") or None,
            "product_url": product_url,
        },
    }
