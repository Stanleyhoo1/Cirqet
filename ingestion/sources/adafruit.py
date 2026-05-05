"""Adafruit API source for component data.

Adafruit exposes its full product catalog at /api/products with no auth, and a
companion /api/categories endpoint that maps products to human-readable category
names. There is no per-product specs payload, so component_specs is left empty.
"""
import httpx

_PRODUCTS_URL = "https://www.adafruit.com/api/products"
_CATEGORIES_URL = "https://www.adafruit.com/api/categories"
_TIMEOUT = httpx.Timeout(60.0, connect=15.0)


async def fetch_all_products() -> list[dict]:
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await client.get(_PRODUCTS_URL)
        resp.raise_for_status()
        return resp.json()


async def fetch_category_map() -> dict[str, str]:
    """Return product_id -> first category_name. Skips ambiguous Clearance bucket."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await client.get(_CATEGORIES_URL)
        resp.raise_for_status()
        categories = resp.json()

    mapping: dict[str, str] = {}
    for cat in categories:
        name = (cat.get("category_name") or "").strip()
        if not name or name == "Clearance Sale":
            continue
        for p in cat.get("products") or []:
            pid = str(p.get("product_id")) if isinstance(p, dict) else str(p)
            mapping.setdefault(pid, name)
    return mapping


def _parse_float(value) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _parse_int(value) -> int | None:
    if value in (None, ""):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            return int(float(value))
        except (TypeError, ValueError):
            return None


def _parse_moq(discount_pricing) -> int | None:
    if not discount_pricing:
        return 1
    try:
        first = discount_pricing[0]
        qty = _parse_int(first.get("min_qty"))
        return qty or 1
    except (AttributeError, IndexError, TypeError):
        return 1


def _extract_adafruit_datasheet(raw: dict) -> str | None:
    """The Adafruit catalog API doesn't expose a dedicated datasheet field on
    the product list endpoint, but a few fields can carry one if present."""
    for key in ("datasheet_url", "datasheet", "datasheetUrl", "pdf_url"):
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def normalize(raw: dict, category_map: dict[str, str] | None = None) -> dict:
    product_id = str(raw.get("product_id") or "").strip() or None
    mpn = (raw.get("product_mpn") or "").strip() or None
    manufacturer = (raw.get("product_manufacturer") or "").strip() or "Adafruit"
    name = (raw.get("product_name") or "").strip() or None
    model = (raw.get("product_model") or "").strip()
    description = f"{name} ({model})" if name and model else name

    category = None
    if category_map and product_id:
        category = category_map.get(product_id)

    return {
        "mpn": mpn,
        "manufacturer": manufacturer,
        "description": description,
        "category": category,
        "datasheet_url": _extract_adafruit_datasheet(raw),
        "specs": {},
        "listing": {
            "supplier": "adafruit",
            "supplier_pn": product_id,
            "unit_price": _parse_float(raw.get("product_price")),
            "stock_qty": _parse_int(raw.get("product_stock")),
            "min_order_qty": _parse_moq(raw.get("discount_pricing")),
            "lead_time_days": None,
            "image_url": (raw.get("product_image") or "").strip() or None,
            "product_url": (raw.get("product_url") or "").strip() or None,
        },
    }
