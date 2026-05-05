"""Pololu API source for component data.

Pololu serves a real JSON:API v2 at https://www.pololu.com/api/v2/. Auth is
HTTP Basic with the API key as username and blank password.

We paginate /product.json with `include=brand,main_picture,main_category`
so the related entities arrive in the same response (one round trip per
page) and resolve them through the JSON:API `included` array.

Pololu's catalog uses internal product IDs (e.g. 5001, 3102) — they don't
surface the original maker's MPN. As with SparkFun/Seeed/Adafruit, we use
the Pololu ID as both mpn and supplier_pn, and pull the brand name from
the related brand resource. Pololu items reselling another maker's board
will not cross-dedupe with that maker's own listing in our DB.
"""
import asyncio
import logging
import re

import httpx

from ingestion.config import POLOLU_API_KEY

_BASE_URL = "https://www.pololu.com/api/v2"
_LIST_URL = f"{_BASE_URL}/product.json"
_TIMEOUT = httpx.Timeout(60.0, connect=15.0)
_PAGE_SIZE = 100
_RETRIES = 4
_BACKOFF = 1.5
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_DATASHEET_RE = re.compile(r"datasheet|data\s*sheet|spec\s*sheet", re.I)

# Sparse fieldsets keep payloads small. JSON:API treats relationships as
# fields too — if we list only attribute names here, the response strips
# the relationship pointers and `include=` has nothing to follow. So we
# explicitly list the relationships we want resolved.
_PRODUCT_FIELDS = ",".join([
    "name",
    "short_description",
    "url",
    "prices",
    "stock_available",
    "discontinued",
    "for_sale",
    "status",
    "brand",
    "main_picture",
    "main_category",
    "resources",
])
_PARAMS_BASE: dict[str, str | int] = {
    "include": "brand,main_picture,main_category,resources",
    "fields[product]": _PRODUCT_FIELDS,
    "fields[brand]": "name",
    "fields[picture]": "url",
    "fields[category]": "name",
    "fields[resource]": "name,url,download_url",
    "page[limit]": _PAGE_SIZE,
}

log = logging.getLogger(__name__)


async def _get_with_retry(client: httpx.AsyncClient, url: str, params: dict | None = None) -> dict:
    last_exc: Exception | None = None
    for attempt in range(_RETRIES):
        try:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            return resp.json()
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            wait = _BACKOFF ** attempt
            log.warning(
                "pololu GET failed (%s); retry %d/%d in %.1fs",
                exc.__class__.__name__, attempt + 1, _RETRIES, wait,
            )
            await asyncio.sleep(wait)
    assert last_exc is not None
    raise last_exc


async def fetch_all_products() -> tuple[list[dict], dict[tuple[str, str], dict]]:
    """Paginate the full Pololu product catalog.

    Returns (products, included_index) where included_index maps
    (type, id) -> attributes so the caller can resolve relationships
    without N+1 follow-up requests.
    """
    products: list[dict] = []
    included_index: dict[tuple[str, str], dict] = {}
    auth = (POLOLU_API_KEY, "")

    async with httpx.AsyncClient(timeout=_TIMEOUT, auth=auth) as client:
        url = _LIST_URL
        params: dict | None = dict(_PARAMS_BASE)
        page_no = 0
        while url:
            payload = await _get_with_retry(client, url, params=params)
            data = payload.get("data") or []
            products.extend(data)
            for inc in payload.get("included") or []:
                t, i = inc.get("type"), inc.get("id")
                if t and i:
                    included_index[(t, i)] = inc
            page_no += 1
            log.info(
                "pololu fetched page %d: +%d products (total %d)",
                page_no, len(data), len(products),
            )
            # JSON:API pagination — follow `links.next` if present. After the
            # first hop the URL already encodes the page state so we drop the
            # initial param dict to avoid duplication.
            next_url = (payload.get("links") or {}).get("next")
            url = next_url
            params = None
    return products, included_index


def _strip_html(html: str | None) -> str | None:
    if not html:
        return None
    text = _HTML_TAG_RE.sub(" ", html)
    text = _WS_RE.sub(" ", text).strip()
    return text or None


def _price(attrs: dict) -> float | None:
    """Pololu returns a price ladder; the qty=1 row is the unit price."""
    prices = attrs.get("prices") or []
    if not prices:
        return None
    # Find the qty=1 entry; fall back to the lowest-qty entry if the ladder
    # starts above 1 (rare).
    best_qty = float("inf")
    best_price: float | None = None
    for p in prices:
        if not isinstance(p, dict):
            continue
        qty = p.get("quantity")
        price = p.get("regular_price")
        if not isinstance(qty, (int, float)) or not isinstance(price, (int, float)):
            continue
        if qty == 1:
            return float(price)
        if qty < best_qty:
            best_qty = qty
            best_price = float(price)
    return best_price


def _stock(attrs: dict) -> int | None:
    value = attrs.get("stock_available")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    return None


def _resolve(included_index: dict[tuple[str, str], dict], rel: dict | None) -> dict | None:
    """Look up a related resource via JSON:API relationship pointer."""
    if not rel or not isinstance(rel, dict):
        return None
    data = rel.get("data")
    if not isinstance(data, dict):
        return None
    return included_index.get((data.get("type"), data.get("id")))


def _datasheet_url(
    raw: dict, included_index: dict[tuple[str, str], dict]
) -> str | None:
    """Pick the first resource whose name looks like a datasheet."""
    refs = ((raw.get("relationships") or {}).get("resources") or {}).get("data") or []
    if not isinstance(refs, list):
        return None
    for ref in refs:
        if not isinstance(ref, dict):
            continue
        node = included_index.get((ref.get("type"), ref.get("id")))
        if not node:
            continue
        attrs = node.get("attributes") or {}
        name = attrs.get("name") or ""
        if _DATASHEET_RE.search(name):
            return attrs.get("download_url") or attrs.get("url") or None
    return None


def normalize(raw: dict, included_index: dict[tuple[str, str], dict]) -> dict | None:
    """Convert one Pololu product envelope to our standard component shape.

    Returns None for items that aren't actually purchasable (for_sale=false),
    so the caller can skip them cleanly.
    """
    attrs = raw.get("attributes") or {}
    if attrs.get("for_sale") is False:
        return None

    pid = str(raw.get("id") or "").strip() or None
    if not pid:
        return None

    name = (attrs.get("name") or "").strip() or None
    description = _strip_html(attrs.get("short_description")) or name

    rels = raw.get("relationships") or {}
    brand_node = _resolve(included_index, rels.get("brand"))
    manufacturer = (
        ((brand_node or {}).get("attributes") or {}).get("name", "").strip()
        or "Pololu"
    )

    picture_node = _resolve(included_index, rels.get("main_picture"))
    image_url = ((picture_node or {}).get("attributes") or {}).get("url") or None

    category_node = _resolve(included_index, rels.get("main_category"))
    category = ((category_node or {}).get("attributes") or {}).get("name") or None

    return {
        "mpn": pid,
        "manufacturer": manufacturer,
        "description": description,
        "category": category,
        "datasheet_url": _datasheet_url(raw, included_index),
        "specs": {},
        "listing": {
            "supplier": "pololu",
            "supplier_pn": pid,
            "unit_price": _price(attrs),
            "stock_qty": _stock(attrs),
            "min_order_qty": 1,
            "lead_time_days": None,
            "image_url": image_url,
            "product_url": (attrs.get("url") or "").strip() or None,
        },
    }
