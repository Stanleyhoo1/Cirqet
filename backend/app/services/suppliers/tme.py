"""TME (Transfer Multisort Elektronik) backend client for live product search."""
import base64
import hashlib
import hmac
import os
import urllib.parse

import requests
from dotenv import load_dotenv

load_dotenv()


class TMEConfigError(Exception):
    pass


class TMEApiError(Exception):
    pass


class TMEClient:
    BASE_URL = "https://api.tme.eu"
    SEARCH_URL = f"{BASE_URL}/Products/Search.json"
    PRICES_URL = f"{BASE_URL}/Products/GetPrices.json"
    STOCKS_URL = f"{BASE_URL}/Products/GetStocks.json"

    def __init__(self) -> None:
        self.token = os.getenv("TME_TOKEN", "").strip()
        self.secret = os.getenv("TME_APP_SECRET", "").strip()

    def _sign(self, url: str, params: dict) -> str:
        sorted_params = sorted(params.items())
        encoded_params = urllib.parse.urlencode(sorted_params)
        base = (
            f"POST&{urllib.parse.quote(url, safe='')}&"
            f"{urllib.parse.quote(encoded_params, safe='')}"
        )
        sig = hmac.new(
            self.secret.encode("utf-8"),
            base.encode("utf-8"),
            hashlib.sha1,
        ).digest()
        return base64.b64encode(sig).decode("utf-8")

    def _post_signed(self, url: str, params: dict) -> dict:
        params["Token"] = self.token
        params["ApiSignature"] = self._sign(url, params)
        try:
            resp = requests.post(
                url, data=params,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                timeout=20,
            )
        except requests.RequestException as exc:
            raise TMEApiError(f"Could not reach TME: {exc}") from exc
        if resp.status_code >= 400:
            raise TMEApiError(f"TME search failed: HTTP {resp.status_code}")
        return resp.json()

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        if not self.token or not self.secret:
            raise TMEConfigError("TME_TOKEN and TME_APP_SECRET must be configured.")
        query = keywords.strip()
        if not query:
            return []

        search_params = {
            "SearchPlain": query,
            "SearchPage": "1",
            "SearchWithStock": "true",
            "Country": "US",
            "Language": "en",
            "Currency": "USD",
        }
        data = self._post_signed(self.SEARCH_URL, search_params)
        products = data.get("Data", {}).get("ProductList", [])
        if not products:
            return []

        symbols = [p.get("Symbol", "") for p in products if p.get("Symbol")]

        # Enrich with prices
        prices_map: dict[str, dict] = {}
        if symbols:
            try:
                pp = {"Country": "US", "Language": "en", "Currency": "USD"}
                for i, sym in enumerate(symbols):
                    pp[f"SymbolList[{i}]"] = sym
                pd = self._post_signed(self.PRICES_URL, pp)
                for item in pd.get("Data", {}).get("ProductList", []):
                    prices_map[item.get("Symbol", "")] = item
            except Exception:
                pass

        # Enrich with stock
        stocks_map: dict[str, dict] = {}
        if symbols:
            try:
                sp = {"Country": "US", "Language": "en"}
                for i, sym in enumerate(symbols):
                    sp[f"SymbolList[{i}]"] = sym
                sd = self._post_signed(self.STOCKS_URL, sp)
                for item in sd.get("Data", {}).get("ProductList", []):
                    stocks_map[item.get("Symbol", "")] = item
            except Exception:
                pass

        results = []
        for product in products[:limit]:
            sym = product.get("Symbol", "")
            row = self._normalize(product, prices_map.get(sym, {}), stocks_map.get(sym, {}))
            results.append(row)
        return results

    @staticmethod
    def _normalize(product: dict, prices: dict, stocks: dict) -> dict:
        symbol = (product.get("Symbol") or "").strip() or None
        photo = (product.get("Photo") or "").strip() or None
        if photo and not photo.startswith("http"):
            photo = f"https:{photo}"

        # Price
        unit_price = None
        moq = None
        for tier in prices.get("PriceList") or []:
            if not isinstance(tier, dict):
                continue
            qty = tier.get("Amount") or tier.get("Quantity") or 1
            pv = tier.get("PriceValue") or tier.get("Price")
            try:
                qi, pf = int(qty), float(pv)
            except (TypeError, ValueError):
                continue
            if unit_price is None or qi < moq:
                unit_price, moq = pf, qi

        # Stock
        stock_qty = None
        amount = stocks.get("Amount")
        if isinstance(amount, (int, float)):
            stock_qty = int(amount)
        elif isinstance(amount, str):
            try:
                stock_qty = int(amount)
            except ValueError:
                pass

        return {
            "manufacturer_part_number": symbol,
            "manufacturer": (product.get("Producer") or "").strip() or None,
            "tme_part_number": symbol,
            "description": (product.get("Description") or "").strip() or None,
            "unit_price": unit_price,
            "in_stock_quantity": stock_qty,
            "min_order_qty": moq,
            "image_url": photo,
            "datasheet_url": (product.get("DatasheetUrl") or "").strip() or None,
            "product_url": f"https://www.tme.eu/en/details/{symbol}/" if symbol else None,
        }
