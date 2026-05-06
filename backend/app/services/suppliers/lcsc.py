"""LCSC Electronics backend client for live product search.

Uses Playwright with a persistent browser to intercept XHR from the LCSC
search page. The browser stays alive for the lifetime of the client.
"""
import asyncio
import json
import logging
import random
import re
import threading

log = logging.getLogger(__name__)


class LCSCApiError(Exception):
    pass


_USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
]


class LCSCClient:
    """Synchronous LCSC client that maintains a persistent Playwright browser."""

    def __init__(self) -> None:
        self._pw = None
        self._browser = None
        self._context = None
        self._lock = threading.Lock()

    def _ensure_browser(self):
        """Launch browser if not already running (sync API)."""
        if self._browser and self._browser.is_connected():
            return
        from playwright.sync_api import sync_playwright
        self._pw = sync_playwright().start()
        self._browser = self._pw.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        self._context = self._browser.new_context(
            user_agent=random.choice(_USER_AGENTS),
            viewport={"width": 1920, "height": 1080},
            locale="en-US",
        )

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        query = keywords.strip()
        if not query:
            return []

        try:
            from playwright.sync_api import sync_playwright  # noqa: F401
        except ImportError:
            raise LCSCApiError(
                "playwright not installed; run: pip install playwright && playwright install chromium"
            )

        with self._lock:
            self._ensure_browser()
            url = f"https://www.lcsc.com/search?q={query.replace(' ', '+')}"

            page = self._context.new_page()
            products = []
            try:
                captured = {}

                def on_response(response):
                    if "v2/global" in response.url or "search/third" in response.url:
                        try:
                            body = response.json()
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

                page.on("response", on_response)
                try:
                    page.goto(url, wait_until="domcontentloaded", timeout=15000)
                except Exception:
                    pass

                for _ in range(20):
                    if "products" in captured:
                        break
                    page.wait_for_timeout(500)

                products = captured.get("products", [])
            except Exception as exc:
                log.warning("LCSC search failed: %s", exc)
            finally:
                page.close()

        ranked = []
        for item in products:
            row = self._normalize(item)
            if not row.get("manufacturer_part_number"):
                continue
            score = self._score(query, row)
            ranked.append((score, row))

        ranked.sort(key=lambda p: (p[0], p[1].get("in_stock_quantity") or 0), reverse=True)
        return [row for _, row in ranked[:limit]]

    def close(self):
        """Shut down the persistent browser."""
        if self._context:
            try:
                self._context.close()
            except Exception:
                pass
        if self._browser:
            try:
                self._browser.close()
            except Exception:
                pass
        if self._pw:
            try:
                self._pw.stop()
            except Exception:
                pass
        self._context = self._browser = self._pw = None

    def _normalize(self, raw: dict) -> dict:
        product_code = (raw.get("productCode") or "").strip() or None
        image_url = (raw.get("productImageUrl") or "").strip() or None
        if image_url and not image_url.startswith("http"):
            image_url = f"https:{image_url}"
        product_url = raw.get("url") or None
        if not product_url and product_code:
            product_url = f"https://www.lcsc.com/product-detail/{product_code}.html"
        return {
            "manufacturer_part_number": (raw.get("productModel") or "").strip() or None,
            "manufacturer": (raw.get("brandNameEn") or raw.get("brandName") or "").strip() or None,
            "lcsc_part_number": product_code,
            "description": (raw.get("productIntroEn") or raw.get("productIntro") or "").strip() or None,
            "unit_price": self._parse_price(raw),
            "in_stock_quantity": self._parse_stock(raw),
            "min_order_qty": raw.get("minBuyNumber") or 1,
            "image_url": image_url,
            "datasheet_url": (raw.get("pdfUrl") or "").strip() or None,
            "product_url": product_url,
        }

    @staticmethod
    def _parse_price(raw: dict) -> float | None:
        price_list = raw.get("productPriceList") or []
        if not price_list:
            return None
        best_price, best_qty = None, 999999999
        for tier in price_list:
            if not isinstance(tier, dict):
                continue
            qty = tier.get("startNumber") or tier.get("ladder") or 1
            pv = tier.get("productPrice") or tier.get("price") or tier.get("usdPrice")
            try:
                qi, pf = int(qty), float(pv)
            except (TypeError, ValueError):
                continue
            if qi < best_qty and pf > 0:
                best_qty, best_price = qi, pf
        return best_price

    @staticmethod
    def _parse_stock(raw: dict) -> int | None:
        for key in ("stockNumber", "stockCount", "stock"):
            val = raw.get(key)
            if isinstance(val, int):
                return val
            if isinstance(val, str):
                digits = re.sub(r"[^0-9]", "", val)
                if digits:
                    return int(digits)
        return None

    @staticmethod
    def _score(query: str, row: dict) -> int:
        mpn = str(row.get("manufacturer_part_number") or "")
        desc = str(row.get("description") or "")
        haystack = f"{mpn} {desc}".lower()
        score = 0
        if query.lower() in haystack:
            score += 20
        for token in re.split(r"[^a-z0-9]+", query.lower()):
            if token and token in mpn.lower():
                score += 14
            if token and token in desc.lower():
                score += 6
        stock = row.get("in_stock_quantity")
        if isinstance(stock, int) and stock > 0:
            score += 8
        if row.get("unit_price") is not None:
            score += 2
        return score
