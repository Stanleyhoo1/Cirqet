import os
import time
from dotenv import load_dotenv

import requests

load_dotenv()

class DigiKeyConfigError(Exception):
    pass


class DigiKeyAuthError(Exception):
    pass


class DigiKeyApiError(Exception):
    pass


class DigiKeyClient:
    def __init__(self) -> None:
        self.client_id = os.getenv("DIGIKEY_CLIENT_ID", "").strip()
        self.client_secret = os.getenv("DIGIKEY_CLIENT_SECRET", "").strip()
        self.token_url = os.getenv("DIGIKEY_TOKEN_URL", "https://api.digikey.com/v1/oauth2/token")
        self.search_url = os.getenv(
            "DIGIKEY_PRODUCT_SEARCH_URL",
            "https://api.digikey.com/products/v4/search/keyword",
        )
        self.locale_site = os.getenv("DIGIKEY_SITE", "US")
        self.locale_language = os.getenv("DIGIKEY_LANGUAGE", "en")
        self.locale_currency = os.getenv("DIGIKEY_CURRENCY", "USD")
        self._token: str | None = None
        self._token_expires_at: float = 0

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        token = self._get_access_token()
        payload = {
            "Keywords": keywords,
            "Limit": limit,
            "Offset": 0,
            "FilterOptionsRequest": {
                "MarketPlaceFilter": "NoFilter",
                "TariffFilter": "None",
                "MinimumQuantityAvailable": 0,
            },
            "SortOptions": {
                "Field": "None",
                "SortOrder": "Ascending",
            },
        }
        headers = {
            "Authorization": f"Bearer {token}",
            "X-DIGIKEY-Client-Id": self.client_id,
            "X-DIGIKEY-Locale-Site": self.locale_site,
            "X-DIGIKEY-Locale-Language": self.locale_language,
            "X-DIGIKEY-Locale-Currency": self.locale_currency,
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        try:
            response = requests.post(self.search_url, headers=headers, json=payload, timeout=20)
        except requests.RequestException as exc:
            raise DigiKeyApiError("Could not reach DigiKey Product Search API.") from exc

        if response.status_code >= 400:
            message = self._extract_error_message(response)
            raise DigiKeyApiError(f"DigiKey product search failed: {message}")

        data = response.json()
        products = data.get("Products", [])
        return [self._normalize_product(product) for product in products]

    def _get_access_token(self) -> str:
        if not self.client_id or not self.client_secret:
            raise DigiKeyConfigError("DIGIKEY_CLIENT_ID and DIGIKEY_CLIENT_SECRET must be configured.")

        if self._token and time.time() < self._token_expires_at:
            return self._token

        body = {
            "client_id": self.client_id,
            "client_secret": self.client_secret,
            "grant_type": "client_credentials",
        }

        try:
            response = requests.post(self.token_url, data=body, timeout=15)
        except requests.RequestException as exc:
            raise DigiKeyAuthError("Could not reach DigiKey auth server.") from exc

        if response.status_code >= 400:
            message = self._extract_error_message(response)
            raise DigiKeyAuthError(f"DigiKey authentication failed: {message}")

        data = response.json()
        token = data.get("access_token")
        expires_in = int(data.get("expires_in", 3600))
        if not token:
            raise DigiKeyAuthError("DigiKey auth response did not include an access token.")

        self._token = token
        # Refresh a bit before expiry to avoid edge-of-expiration request failures.
        self._token_expires_at = time.time() + max(expires_in - 60, 60)
        return token

    @staticmethod
    def _extract_error_message(response: requests.Response) -> str:
        try:
            payload = response.json()
        except ValueError:
            return response.text.strip() or f"HTTP {response.status_code}"

        for key in ("error_description", "error", "detail", "message", "Message"):
            if payload.get(key):
                return str(payload[key])
        return f"HTTP {response.status_code}"

    @staticmethod
    def _normalize_product(product: dict) -> dict:
        desc = product.get("Description") or {}
        if isinstance(desc, dict):
            description = desc.get("ProductDescription") or desc.get("DetailedDescription") or ""
        else:
            description = str(desc)

        manufacturer = product.get("Manufacturer") or {}
        manufacturer_name = manufacturer.get("Name") or "" if isinstance(manufacturer, dict) else ""

        variations = product.get("ProductVariations") or []
        digikey_part_number = ""
        if variations and isinstance(variations[0], dict):
            digikey_part_number = str(variations[0].get("DigiKeyProductNumber") or "")

        moq = DigiKeyClient._parse_moq(product)
        unit_price = DigiKeyClient._parse_price(product, moq)

        return {
            "manufacturer_part_number": str(
                product.get("ManufacturerProductNumber")
                or product.get("ManufacturerPartNumber")
                or ""
            ),
            "manufacturer": manufacturer_name,
            "digikey_part_number": digikey_part_number,
            "description": description,
            "unit_price": unit_price,
            "min_order_qty": moq,
            "in_stock_quantity": DigiKeyClient._parse_stock(product),
            "datasheet_url": product.get("DatasheetUrl") or None,
            "product_url": product.get("ProductUrl") or product.get("ProductURL") or None,
            "image_url": product.get("PhotoUrl") or None,
        }

    @staticmethod
    def _parse_moq(product: dict) -> int:
        for src in [product, (product.get("ProductVariations") or [{}])[0]]:
            if not isinstance(src, dict):
                continue
            val = src.get("MinimumOrderQuantity")
            if isinstance(val, (int, float)) and val > 0:
                return int(val)
        return 1

    @staticmethod
    def _parse_price(product: dict, moq: int = 1) -> float | None:
        # Find the highest BreakQuantity that is <= moq — that's the applicable unit price.
        variations = product.get("ProductVariations") or []
        if variations and isinstance(variations[0], dict):
            pricing = variations[0].get("StandardPricing") or []
            best_price: float | None = None
            best_qty: int = 0
            fallback_price: float | None = None
            fallback_qty: float = float("inf")
            for entry in pricing:
                if not isinstance(entry, dict):
                    continue
                qty = entry.get("BreakQuantity")
                price = entry.get("UnitPrice")
                if not isinstance(qty, (int, float)) or not isinstance(price, (int, float)):
                    continue
                qty_int = int(qty)
                # Track the applicable break (highest qty <= moq)
                if qty_int <= moq and qty_int > best_qty:
                    best_qty = qty_int
                    best_price = float(price)
                # Track the smallest break as fallback
                if float(qty) < fallback_qty:
                    fallback_qty = float(qty)
                    fallback_price = float(price)
            if best_price is not None:
                return best_price if best_price >= 0.01 else None
            if fallback_price is not None:
                return fallback_price if fallback_price >= 0.01 else None
        value = product.get("UnitPrice")
        if isinstance(value, (int, float)) and value >= 0.01:
            return float(value)
        return None

    @staticmethod
    def _parse_stock(product: dict) -> int | None:
        value = product.get("QuantityAvailable")
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value)
        return None

test = DigiKeyClient()
if __name__ == "__main__":
    results = test.search_products("10k resistor", limit=10)
    print(results)