import os
import re
from dotenv import load_dotenv

import requests

load_dotenv()


class Element14ConfigError(Exception):
    pass


class Element14ApiError(Exception):
    pass


class Element14Client:
    def __init__(self) -> None:
        self.api_key = os.getenv("ELEMENT14_API_KEY", "").strip()
        self.base_url = os.getenv("ELEMENT14_PRODUCTS_URL", "https://api.element14.com/catalog/products")
        self.store_id = os.getenv("ELEMENT14_STORE_ID", "uk.farnell.com")

    def _build_params(self, term: str, limit: int, response_group: str = "large") -> dict:
        return {
            "callInfo.responseDataFormat": "JSON",
            "callInfo.apiKey": self.api_key,
            "term": term,
            "storeInfo.id": self.store_id,
            "resultsSettings.offset": 0,
            "resultsSettings.numberOfResults": limit,
            "resultsSettings.refinements.filters": "inStock",
            "resultsSettings.responseGroup": response_group,
        }

    def fetch_raw(self, keywords: str, limit: int = 10) -> dict:
        if not self.api_key:
            raise Element14ConfigError("ELEMENT14_API_KEY must be configured.")
        term, _ = self._build_term(keywords.strip())
        params = self._build_params(term, limit, response_group="large")
        try:
            response = requests.get(self.base_url, params=params, timeout=25)
        except requests.RequestException as exc:
            raise Element14ApiError("Could not reach element14 product API.") from exc
        if response.status_code >= 400:
            raise Element14ApiError(f"element14 product search failed: HTTP {response.status_code}")
        return response.json()

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        if not self.api_key:
            raise Element14ConfigError("ELEMENT14_API_KEY must be configured.")

        raw_query = keywords.strip()
        if not raw_query:
            return []

        term, rank_query = self._build_term(raw_query)

        candidate_limit = max(limit * 8, 50)
        candidate_limit = min(candidate_limit, 200)

        try:
            response = requests.get(self.base_url, params=self._build_params(term, candidate_limit), timeout=25)
        except requests.RequestException as exc:
            raise Element14ApiError("Could not reach element14 product API.") from exc

        if response.status_code >= 400:
            raise Element14ApiError(f"element14 product search failed: HTTP {response.status_code}")

        payload = response.json()
        products = self._extract_products(payload)

        ranked: list[tuple[int, dict]] = []
        for product in products:
            row = self._normalize_product(product)
            if self._is_discontinued(row):
                continue
            score = self._score_product_match(rank_query, row)
            ranked.append((score, row))

        ranked.sort(
            key=lambda pair: (
                pair[0],
                pair[1].get("in_stock_quantity") or 0,
                -(pair[1].get("unit_price") if pair[1].get("unit_price") is not None else 1e9),
            ),
            reverse=True,
        )
        return [row for _, row in ranked[:limit]]

    @staticmethod
    def _extract_products(payload: object) -> list[dict]:
        if not isinstance(payload, dict):
            raise Element14ApiError("Unexpected element14 API response format.")

        # Typical shape: {"keywordSearchReturn": {"products": [...]}}
        keyword_search_return = payload.get("keywordSearchReturn")
        if isinstance(keyword_search_return, dict) and isinstance(
            keyword_search_return.get("products"), list
        ):
            return [item for item in keyword_search_return["products"] if isinstance(item, dict)]

        if isinstance(payload.get("products"), list):
            return [item for item in payload["products"] if isinstance(item, dict)]

        for value in payload.values():
            if isinstance(value, dict) and isinstance(value.get("products"), list):
                return [item for item in value["products"] if isinstance(item, dict)]

        return []

    @staticmethod
    def _build_term(raw_query: str) -> tuple[str, str]:
        # element14 expects field:value form, where common fields are any, id, manuPartNum.
        if ":" not in raw_query:
            return (f"any:{raw_query}", raw_query)

        field, value = raw_query.split(":", 1)
        normalized_field = field.strip()
        normalized_value = value.strip()
        if not normalized_value:
            return (f"any:{raw_query}", raw_query)

        if normalized_field in ("any", "id", "manuPartNum"):
            return (f"{normalized_field}:{normalized_value}", normalized_value)

        return (f"any:{raw_query}", raw_query)

    def _normalize_product(self, product: dict) -> dict:
        moq_raw = product.get("translatedMinimumOrderQuality") or product.get("packSize") or 1
        moq = int(moq_raw) if isinstance(moq_raw, (int, float)) and moq_raw > 0 else 1
        price = Element14Client._extract_price(product, moq)
        stock = Element14Client._parse_stock(product)
        sku = str(product.get("sku") or "")
        return {
            "product_name": str(product.get("displayName") or ""),
            "manufacturer_part_number": str(
                product.get("translatedManufacturerPartNumber")
                or product.get("manufacturerPartNumber")
                or ""
            ),
            "manufacturer_name": str(product.get("brandName") or product.get("vendorName") or ""),
            "farnell_part_number": sku or None,
            "in_stock_quantity": stock,
            "unit_price": price,
            "min_order_qty": moq,
            "product_url": f"https://{self.store_id}/p/{sku}" if sku else None,
            "datasheet_url": Element14Client._extract_datasheet_url(product),
            "image_url": Element14Client._build_image_url(self.store_id, product),
            "product_status": str(product.get("productStatus") or "") or None,
        }

    @staticmethod
    def _extract_price(product: dict, moq: int = 1) -> float | None:
        prices = product.get("prices")
        if not isinstance(prices, list) or not prices:
            return None
        # Find the price break whose range covers the MOQ (from <= moq <= to)
        for pb in prices:
            if not isinstance(pb, dict):
                continue
            from_qty = pb.get("from", 0)
            to_qty = pb.get("to", float("inf"))
            if from_qty <= moq <= to_qty:
                value = pb.get("cost") or pb.get("price")
                if isinstance(value, (int, float)) and value >= 0.01:
                    return float(value)
        # Fallback: first break
        first = prices[0]
        if not isinstance(first, dict):
            return None
        value = first.get("cost") or first.get("price")
        if isinstance(value, (int, float)) and value >= 0.01:
            return float(value)
        return None

    @staticmethod
    def _parse_stock(product: dict) -> int | None:
        stock = product.get("stock")
        if isinstance(stock, dict):
            for nested_key in ("level", "inv"):
                nested_value = stock.get(nested_key)
                if isinstance(nested_value, int):
                    return nested_value
                if isinstance(nested_value, float):
                    return int(nested_value)
                if isinstance(nested_value, str):
                    digits = re.sub(r"[^0-9]", "", nested_value)
                    if digits:
                        return int(digits)

        for key in ("inv", "inventory", "stock", "stockLevel"):
            value = product.get(key)
            if isinstance(value, int):
                return value
            if isinstance(value, float):
                return int(value)
            if isinstance(value, str):
                digits = re.sub(r"[^0-9]", "", value)
                if digits:
                    return int(digits)
        return None

    @staticmethod
    def _extract_datasheet_url(product: dict) -> str | None:
        datasheets = product.get("datasheets")
        if not isinstance(datasheets, list):
            return None
        for datasheet in datasheets:
            if isinstance(datasheet, dict) and isinstance(datasheet.get("url"), str):
                return datasheet["url"]
        return None

    @staticmethod
    def _build_image_url(store_id: str, product: dict) -> str | None:
        image = product.get("image")
        if not isinstance(image, dict):
            return None
        base_name = image.get("baseName")
        vrnt_path = image.get("vrntPath", "")
        if not base_name:
            return None
        locale = "en_US" if vrnt_path == "nio/" else "en_GB"
        # baseName may start with "/" — strip it
        clean_name = base_name.lstrip("/")
        return f"https://{store_id}/productimages/standard/{locale}/{clean_name}"

    @staticmethod
    def _is_discontinued(row: dict) -> bool:
        status = str(row.get("product_status") or "").strip().lower()
        return "discontinued" in status or "obsolete" in status or "eol" in status

    @staticmethod
    def _tokenize(text: str) -> list[str]:
        return [token for token in re.split(r"[^a-z0-9]+", text.lower()) if token]

    @staticmethod
    def _score_product_match(query: str, row: dict) -> int:
        product_name = str(row.get("product_name") or "")
        mpn = str(row.get("manufacturer_part_number") or "")
        manufacturer = str(row.get("manufacturer_name") or "")
        haystack = f"{product_name} {mpn} {manufacturer}".lower()

        score = 0
        query_lower = query.lower()
        if query_lower in haystack:
            score += 24

        for token in Element14Client._tokenize(query):
            if token in product_name.lower():
                score += 10
            if token in mpn.lower():
                score += 14
            if token in manufacturer.lower():
                score += 4

        stock = row.get("in_stock_quantity")
        if isinstance(stock, int) and stock > 0:
            score += 8
        if isinstance(stock, int) and stock >= 25:
            score += 4

        if row.get("unit_price") is not None:
            score += 2
        if row.get("image_url"):
            score += 1
        return score

test = Element14Client()
if __name__ == "__main__":
    results = test.search_products("10k resistor", limit=10)
    print(results)