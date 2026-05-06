"""LCSC Electronics source for component data.

Uses Playwright to load the LCSC search page, intercept the XHR response
from the v2/global endpoint. Maintains a persistent browser context across
searches to avoid the ~10s startup cost per query.
"""
import asyncio
import json
import logging
import random
import re

_SEARCH_URL = "https://www.lcsc.com/search?q={keyword}"

log = logging.getLogger(__name__)

_USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
]


# ── Persistent browser manager ──────────────────────────────────────────────

class _BrowserManager:
    """Manages a persistent Playwright browser + context for reuse."""

    def __init__(self):
        self._playwright = None
        self._browser = None
        self._context = None
        self._lock = asyncio.Lock()

    async def _ensure_browser(self):
        """Launch browser if not already running."""
        if self._browser and self._browser.is_connected():
            return
        from playwright.async_api import async_playwright
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        self._context = await self._browser.new_context(
            user_agent=random.choice(_USER_AGENTS),
            viewport={"width": 1920, "height": 1080},
            locale="en-US",
        )
        log.info("LCSC browser started")

    async def search(self, keyword: str, page_num: int = 1) -> list[dict]:
        """Run a search using the persistent browser context."""
        async with self._lock:
            await self._ensure_browser()

            url = _SEARCH_URL.format(keyword=keyword.replace(" ", "+"))
            if page_num > 1:
                url += f"&page={page_num}"

            page = await self._context.new_page()
            products = []
            try:
                captured = {}

                async def handle_response(response):
                    if "v2/global" in response.url or "search/third" in response.url:
                        try:
                            body = await response.json()
                            if body.get("code") == 200 and body.get("result"):
                                result = body["result"]
                                pl = (
                                    result.get("productSearchResultVO", {}).get("productList")
                                    or result.get("tipProductListResultVO", {}).get("productList")
                                )
                                if pl and isinstance(pl, list):
                                    captured["products"] = pl
                        except Exception:
                            pass

                page.on("response", handle_response)

                try:
                    await page.goto(url, wait_until="domcontentloaded", timeout=15000)
                except Exception:
                    pass
                
                # Wait up to 10 seconds for the API response to be intercepted
                for _ in range(20):
                    if "products" in captured:
                        break
                    await asyncio.sleep(0.5)

                products = captured.get("products", [])
            except Exception as exc:
                log.warning("LCSC search failed for '%s': %s", keyword, exc)
            finally:
                await page.close()

            return products

    async def close(self):
        """Shut down the persistent browser."""
        if self._context:
            try:
                await self._context.close()
            except Exception:
                pass
        if self._browser:
            try:
                await self._browser.close()
            except Exception:
                pass
        if self._playwright:
            try:
                await self._playwright.stop()
            except Exception:
                pass
        self._context = self._browser = self._playwright = None


# Module-level singleton
_manager = _BrowserManager()


async def search_by_keyword(
    keyword: str, offset: int, limit: int, _token: str | None = None
) -> list[dict]:
    """Search LCSC by intercepting XHR from the persistent browser."""
    try:
        from playwright.async_api import async_playwright  # noqa: F401 — import check
    except ImportError:
        log.error("playwright not installed; run: pip install playwright && playwright install chromium")
        return []

    page_num = (offset // max(limit, 1)) + 1
    products = await _manager.search(keyword, page_num)
    return products[:limit]


async def close():
    """Shut down the persistent browser (call at end of ingest run)."""
    await _manager.close()


# ── Normalization ────────────────────────────────────────────────────────────

def _parse_price(raw: dict) -> float | None:
    """Extract Qty-1 unit price from the price list."""
    price_list = raw.get("productPriceList") or []
    if not price_list:
        for key in ("price", "productPrice"):
            val = raw.get(key)
            if val is not None:
                try:
                    return float(val)
                except (TypeError, ValueError):
                    pass
        return None

    best_price: float | None = None
    best_qty: int = 999999999
    for tier in price_list:
        if not isinstance(tier, dict):
            continue
        qty = tier.get("startNumber") or tier.get("ladder") or tier.get("startPurchasedNumber") or 1
        price_val = tier.get("productPrice") or tier.get("price") or tier.get("usdPrice")
        try:
            qty_int = int(qty)
            price_f = float(price_val)
        except (TypeError, ValueError):
            continue
        if qty_int < best_qty and price_f > 0:
            best_qty = qty_int
            best_price = price_f
    return best_price


def _parse_stock(raw: dict) -> int | None:
    for key in ("stockNumber", "stockCount", "stockJs", "stock"):
        val = raw.get(key)
        if isinstance(val, int):
            return val
        if isinstance(val, float):
            return int(val)
        if isinstance(val, str):
            digits = re.sub(r"[^0-9]", "", val)
            if digits:
                return int(digits)
    return None


def normalize(raw: dict) -> dict:
    mpn = (raw.get("productModel") or "").strip() or None
    manufacturer = (raw.get("brandNameEn") or raw.get("brandName") or "").strip() or None
    description = (raw.get("productIntroEn") or raw.get("productIntro") or "").strip() or None
    category = (
        raw.get("catalogNameEn") or raw.get("parentCatalogName")
        or raw.get("wmCatalogNameEn") or ""
    ).strip() or None
    product_code = (raw.get("productCode") or "").strip() or None

    product_url = raw.get("url") or None
    if not product_url and product_code:
        product_url = f"https://www.lcsc.com/product-detail/{product_code}.html"

    image_url = (raw.get("productImageUrl") or raw.get("productImage") or "").strip() or None
    if image_url and not image_url.startswith("http"):
        image_url = f"https:{image_url}"

    datasheet_url = (raw.get("pdfUrl") or raw.get("pdfLinkUrl") or "").strip() or None
    if datasheet_url and not datasheet_url.startswith("http"):
        datasheet_url = f"https:{datasheet_url}"

    specs: dict[str, str] = {}
    encap = (raw.get("encapStandard") or "").strip()
    if encap:
        specs["Package"] = encap
    for param in raw.get("paramVOList") or []:
        if isinstance(param, dict):
            n = (param.get("paramNameEn") or param.get("paramName") or "").strip()
            v = (param.get("paramValueEn") or param.get("paramValue") or "").strip()
            if n and v:
                specs[n] = v

    return {
        "mpn": mpn,
        "manufacturer": manufacturer,
        "description": description,
        "category": category,
        "datasheet_url": datasheet_url,
        "specs": specs,
        "listing": {
            "supplier": "lcsc",
            "supplier_pn": product_code,
            "unit_price": _parse_price(raw),
            "stock_qty": _parse_stock(raw),
            "min_order_qty": raw.get("minBuyNumber") or raw.get("minPacketNumber") or 1,
            "lead_time_days": None,
            "image_url": image_url,
            "product_url": product_url,
        },
    }
