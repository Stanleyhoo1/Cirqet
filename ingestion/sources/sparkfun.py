"""SparkFun GraphQL source for component data.

SparkFun retired their old /products.json endpoint when they migrated to
Magento 2; the live catalog is now exposed via an unauthenticated GraphQL
endpoint at /graphql. This module paginates the full catalog and resolves
the manufacturer attribute (returned as a Magento attribute_option id) to
its label using customAttributeMetadata.

SparkFun's GraphQL schema does not expose a true manufacturer-part-number
field — only their internal SKU (DEV-12345, SEN-21231, etc). We use the
SKU as both mpn and supplier_pn. As a result, SparkFun rows will not
cross-dedupe with DigiKey/Mouser rows for the same physical part — an
unavoidable consequence of SparkFun not surfacing MPNs.
"""
import asyncio
import logging
import re

import httpx

_GRAPHQL_URL = "https://www.sparkfun.com/graphql"
_PRODUCT_URL_BASE = "https://www.sparkfun.com/"
_TIMEOUT = httpx.Timeout(60.0, connect=15.0)
_PAGE_SIZE = 100
_RETRIES = 4
_BACKOFF = 1.5
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")

log = logging.getLogger(__name__)


_PRODUCTS_QUERY = """
query GetProducts($pageSize: Int!, $currentPage: Int!) {
  products(filter: {}, pageSize: $pageSize, currentPage: $currentPage) {
    total_count
    page_info { total_pages current_page page_size }
    items {
      sku
      name
      url_key
      url_suffix
      stock_status
      only_x_left_in_stock
      manufacturer
      short_description { html }
      description { html }
      categories { name }
      price_range { minimum_price { regular_price { value currency } } }
      image { url }
    }
  }
}
""".strip()


_MANUFACTURERS_QUERY = """
{
  customAttributeMetadata(attributes:[
    {attribute_code: "manufacturer", entity_type: "catalog_product"}
  ]) {
    items { attribute_code attribute_options { value label } }
  }
}
""".strip()


async def _post_with_retry(client: httpx.AsyncClient, payload: dict) -> dict:
    last_exc: Exception | None = None
    for attempt in range(_RETRIES):
        try:
            resp = await client.post(_GRAPHQL_URL, json=payload)
            resp.raise_for_status()
            data = resp.json()
            if data.get("errors"):
                raise RuntimeError(f"sparkfun graphql errors: {data['errors']}")
            return data.get("data") or {}
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            wait = _BACKOFF ** attempt
            log.warning(
                "sparkfun graphql failed (%s); retry %d/%d in %.1fs",
                exc.__class__.__name__, attempt + 1, _RETRIES, wait,
            )
            await asyncio.sleep(wait)
    assert last_exc is not None
    raise last_exc


async def fetch_manufacturer_map() -> dict[int, str]:
    """Resolve Magento manufacturer attribute_option ids to their labels.

    Magento returns the manufacturer field as an integer option id, not a
    string. We fetch the option list once at ingest start and look up the
    label per product."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        data = await _post_with_retry(client, {"query": _MANUFACTURERS_QUERY})
    items = (data.get("customAttributeMetadata") or {}).get("items") or []
    out: dict[int, str] = {}
    for it in items:
        for opt in it.get("attribute_options") or []:
            try:
                out[int(opt["value"])] = opt["label"]
            except (KeyError, TypeError, ValueError):
                continue
    return out


async def fetch_all_products() -> list[dict]:
    products: list[dict] = []
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        page = 1
        total_pages: int | None = None
        while True:
            data = await _post_with_retry(client, {
                "query": _PRODUCTS_QUERY,
                "variables": {"pageSize": _PAGE_SIZE, "currentPage": page},
            })
            block = data.get("products") or {}
            items = block.get("items") or []
            products.extend(items)
            page_info = block.get("page_info") or {}
            total_pages = page_info.get("total_pages") or total_pages
            if not items or (total_pages is not None and page >= total_pages):
                break
            page += 1
    return products


def _strip_html(html: str | None) -> str | None:
    if not html:
        return None
    text = _HTML_TAG_RE.sub(" ", html)
    text = _WS_RE.sub(" ", text).strip()
    return text or None


def _stock(raw: dict) -> int | None:
    """Map SparkFun stock_status / only_x_left_in_stock to numeric qty.

    Magento exposes exact qty only when stock is low (only_x_left_in_stock).
    For OUT_OF_STOCK we report 0; for IN_STOCK without a low-stock count we
    return None (unknown but available) so search ranking treats it as
    'no count' rather than zero."""
    only_x = raw.get("only_x_left_in_stock")
    if isinstance(only_x, (int, float)) and only_x >= 0:
        return int(only_x)
    if (raw.get("stock_status") or "").upper() == "OUT_OF_STOCK":
        return 0
    return None


def _price(raw: dict) -> float | None:
    try:
        value = raw["price_range"]["minimum_price"]["regular_price"]["value"]
        return float(value)
    except (KeyError, TypeError, ValueError):
        return None


def _product_url(raw: dict) -> str | None:
    url_key = (raw.get("url_key") or "").strip()
    if not url_key:
        return None
    suffix = raw.get("url_suffix") or ""
    return f"{_PRODUCT_URL_BASE}{url_key}{suffix}"


def _category(raw: dict) -> str | None:
    for c in raw.get("categories") or []:
        name = (c.get("name") or "").strip()
        if name and name.lower() not in ("all products", "new products"):
            return name
    return None


def normalize(raw: dict, manufacturer_map: dict[int, str] | None = None) -> dict:
    sku = (raw.get("sku") or "").strip() or None

    raw_mfr = raw.get("manufacturer")
    manufacturer: str | None = None
    if isinstance(raw_mfr, int) and manufacturer_map:
        manufacturer = manufacturer_map.get(raw_mfr)
    if not manufacturer:
        manufacturer = "SparkFun"

    name = (raw.get("name") or "").strip() or None
    description = _strip_html(
        (raw.get("short_description") or {}).get("html")
        or (raw.get("description") or {}).get("html")
    ) or name

    return {
        "mpn": sku,
        "manufacturer": manufacturer,
        "description": description,
        "category": _category(raw),
        "datasheet_url": None,
        "specs": {},
        "listing": {
            "supplier": "sparkfun",
            "supplier_pn": sku,
            "unit_price": _price(raw),
            "stock_qty": _stock(raw),
            "min_order_qty": 1,
            "lead_time_days": None,
            "image_url": (raw.get("image") or {}).get("url"),
            "product_url": _product_url(raw),
        },
    }
