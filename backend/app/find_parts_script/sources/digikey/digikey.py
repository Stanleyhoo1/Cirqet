import os
import time

import requests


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
        # DigiKey API payloads can vary by endpoint version, so map multiple known keys.
        return {
            "manufacturer_part_number": str(
                product.get("ManufacturerPartNumber")
                or product.get("ManufacturerProductNumber")
                or ""
            ),
            "digikey_part_number": str(product.get("DigiKeyPartNumber") or ""),
            "description": str(product.get("ProductDescription") or product.get("Description") or ""),
            "unit_price": DigiKeyClient._parse_price(product),
            "in_stock_quantity": DigiKeyClient._parse_stock(product),
            "datasheet_url": product.get("DatasheetUrl") or product.get("DataSheetUrl"),
            "product_url": product.get("ProductUrl") or product.get("ProductURL"),
        }

    @staticmethod
    def _parse_price(product: dict) -> float | None:
        value = product.get("UnitPrice")
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, dict):
            nested_value = value.get("Value") or value.get("value")
            if isinstance(nested_value, (int, float)):
                return float(nested_value)
        return None

    @staticmethod
    def _parse_stock(product: dict) -> int | None:
        value = product.get("QuantityAvailable") or product.get("QuantityOnHand")
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value)
        return None
