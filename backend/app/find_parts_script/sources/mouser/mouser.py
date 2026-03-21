import os
import re

import requests


class MouserConfigError(Exception):
    pass


class MouserApiError(Exception):
    pass


class MouserClient:
    BASE_URL = "https://api.mouser.com/api/v1/search/keyword"

    def __init__(self) -> None:
        self.api_key = os.getenv("MOUSER_SEARCH_API_KEY", "").strip()

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        if not self.api_key:
            raise MouserConfigError("MOUSER_SEARCH_API_KEY is not set.")

        payload = {
            "SearchByKeywordRequest": {
                "keyword": keywords,
                "records": limit,
                "startingRecord": 0,
                "searchOptions": "",
                "searchWithYourSignUpLanguage": "",
                "mouserPaysCustomsAndDuties": False,
            }
        }

        try:
            response = requests.post(
                f"{self.BASE_URL}?apiKey={self.api_key}",
                json=payload,
                headers={"Content-Type": "application/json"},
                timeout=20,
            )
        except requests.RequestException as exc:
            raise MouserApiError("Could not reach Mouser Search API.") from exc

        if response.status_code >= 400:
            raise MouserApiError(f"Mouser API returned {response.status_code}.")

        data = response.json()
        errors = data.get("Errors", [])
        if errors:
            raise MouserApiError(f"Mouser API error: {errors[0]}")

        parts = data.get("SearchResults", {}).get("Parts", [])
        return [self._normalize(p) for p in parts]

    def _normalize(self, part: dict) -> dict:
        price, currency, moq = self._parse_price(part)
        return {
            "manufacturer_part_number": part.get("ManufacturerPartNumber") or "",
            "mouser_part_number": part.get("MouserPartNumber") or "",
            "manufacturer": part.get("Manufacturer") or "",
            "description": part.get("Description") or "",
            "in_stock_quantity": self._parse_stock(part.get("Availability")),
            "unit_price": price,
            "min_order_qty": moq,
            "price_currency": currency,
            "image_url": part.get("ImagePath") or None,
            "datasheet_url": part.get("DataSheetUrl") or None,
            "product_url": part.get("ProductDetailUrl") or None,
        }

    @staticmethod
    def _parse_stock(availability: str | None) -> int | None:
        if not availability:
            return None
        match = re.search(r"(\d[\d,]*)", availability)
        if match:
            return int(match.group(1).replace(",", ""))
        return None

    @staticmethod
    def _parse_price(part: dict) -> tuple[float | None, str | None, int]:
        breaks = part.get("PriceBreaks")
        if not breaks:
            return None, None, 1
        # First break is the minimum-order break
        first = breaks[0]
        raw = first.get("Price", "")
        currency = first.get("Currency") or None
        qty_raw = first.get("Quantity")
        moq = int(qty_raw) if isinstance(qty_raw, (int, float)) and qty_raw > 0 else 1
        numeric = re.sub(r"[^\d.]", "", raw)
        try:
            price = float(numeric)
            return (price if price >= 0.01 else None), currency, moq
        except (ValueError, TypeError):
            return None, currency, moq
