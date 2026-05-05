"""Seeed Studio GraphQL source for component data.

Seeed runs on Magento 2, same as SparkFun, with an unauthenticated GraphQL
endpoint at /graphql. Two relevant differences from SparkFun:

  * Seeed's `manufacturer` attribute is unused — its option list contains
    placeholder fashion brands ("Adidas", "Nike") and the field is null on
    actual products. We default manufacturer to "Seeed Studio".
  * Seeed's category data is sparsely populated; we keep it when present.

As with SparkFun, Seeed's GraphQL schema does not expose a true MPN field,
so the SKU stands in for both mpn and supplier_pn. Cross-supplier dedupe
against DigiKey/Mouser will therefore not match (Seeed rows live as their
own components keyed by SKU).
"""
import asyncio
import logging
import re

import httpx

_GRAPHQL_URL = "https://www.seeedstudio.com/graphql"
_PRODUCT_URL_BASE = "https://www.seeedstudio.com/"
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
      short_description { html }
      description { html }
      categories { name }
      price_range { minimum_price { regular_price { value currency } } }
      image { url }
    }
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
                raise RuntimeError(f"seeed graphql errors: {data['errors']}")
            return data.get("data") or {}
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            wait = _BACKOFF ** attempt
            log.warning(
                "seeed graphql failed (%s); retry %d/%d in %.1fs",
                exc.__class__.__name__, attempt + 1, _RETRIES, wait,
            )
            await asyncio.sleep(wait)
    assert last_exc is not None
    raise last_exc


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
    only_x = raw.get("only_x_left_in_stock")
    if isinstance(only_x, (int, float)) and only_x >= 0:
        return int(only_x)
    if (raw.get("stock_status") or "").upper() == "OUT_OF_STOCK":
        return 0
    return None


def _price(raw: dict) -> float | None:
    try:
        return float(raw["price_range"]["minimum_price"]["regular_price"]["value"])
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


def normalize(raw: dict) -> dict:
    sku = (raw.get("sku") or "").strip() or None
    name = (raw.get("name") or "").strip() or None
    description = _strip_html(
        (raw.get("short_description") or {}).get("html")
        or (raw.get("description") or {}).get("html")
    ) or name

    return {
        "mpn": sku,
        "manufacturer": "Seeed Studio",
        "description": description,
        "category": _category(raw),
        "datasheet_url": None,
        "specs": {},
        "listing": {
            "supplier": "seeed",
            "supplier_pn": sku,
            "unit_price": _price(raw),
            "stock_qty": _stock(raw),
            "min_order_qty": 1,
            "lead_time_days": None,
            "image_url": (raw.get("image") or {}).get("url"),
            "product_url": _product_url(raw),
        },
    }
