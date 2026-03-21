import os
import re
from dotenv import load_dotenv

import requests

load_dotenv()

class AdafruitApiError(Exception):
    pass


class AdafruitClient:
    def __init__(self) -> None:
        self.products_url = os.getenv("ADAFRUIT_PRODUCTS_URL", "https://www.adafruit.com/api/products")

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        normalized_query = keywords.strip()
        if not normalized_query:
            return []

        # Pull a wider candidate pool, then rank locally for best prompt match.
        candidate_limit = max(limit * 8, 80)
        candidate_limit = min(candidate_limit, 250)
        params = {
            "search": normalized_query,
            "limit": candidate_limit,
        }

        try:
            response = requests.get(self.products_url, params=params, timeout=20)
        except requests.RequestException as exc:
            raise AdafruitApiError("Could not reach Adafruit Product API.") from exc

        if response.status_code >= 400:
            raise AdafruitApiError(f"Adafruit product search failed: HTTP {response.status_code}")

        payload = response.json()
        if not isinstance(payload, list):
            raise AdafruitApiError("Unexpected Adafruit API response format.")

        ranked: list[tuple[int, dict]] = []
        for item in payload:
            normalized = self._normalize_product(item)
            if self._is_discontinued(normalized):
                continue
            score = self._score_product_match(normalized_query, normalized)
            if score <= 0:
                continue
            ranked.append((score, normalized))

        ranked.sort(
            key=lambda pair: (
                pair[0],
                pair[1].get("in_stock_quantity") or 0,
                pair[1].get("product_id") or 0,
            ),
            reverse=True,
        )
        return [product for _, product in ranked[:limit]]

    @staticmethod
    def _normalize_product(product: dict) -> dict:
        return {
            "product_id": AdafruitClient._to_int(product.get("product_id")),
            "product_name": str(product.get("product_name") or ""),
            "manufacturer_part_number": str(product.get("product_mpn") or "") or None,
            "price": AdafruitClient._to_float(product.get("product_price")),
            "in_stock_quantity": AdafruitClient._to_int(product.get("product_stock")),
            "product_url": product.get("product_url"),
            "datasheet_url": AdafruitClient._extract_datasheet_url(product),
            "product_image": product.get("product_image"),
            "discontinue_status": str(product.get("discontinue_status") or "") or None,
        }

    @staticmethod
    def _extract_datasheet_url(product: dict) -> str | None:
        direct_keys = (
            "datasheet_url",
            "datasheet",
            "datasheetUrl",
            "pdf_url",
        )
        for key in direct_keys:
            value = product.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()

        downloads = product.get("product_downloads")
        if isinstance(downloads, list):
            for item in downloads:
                if isinstance(item, dict):
                    for key in ("url", "link", "download_url"):
                        value = item.get(key)
                        if isinstance(value, str) and ".pdf" in value.lower():
                            return value.strip()

        return None

    @staticmethod
    def _is_discontinued(product: dict) -> bool:
        status = str(product.get("discontinue_status") or "").strip().lower()
        return "discontinued" in status

    @staticmethod
    def _tokenize(text: str) -> list[str]:
        return [token for token in re.split(r"[^a-z0-9]+", text.lower()) if token]

    @staticmethod
    def _score_product_match(query: str, product: dict) -> int:
        product_name = str(product.get("product_name") or "")
        mpn = str(product.get("manufacturer_part_number") or "")
        haystack = f"{product_name} {mpn}".lower()
        query_lower = query.lower()
        query_tokens = AdafruitClient._tokenize(query)

        score = 0
        if query_lower in haystack:
            score += 25

        for token in query_tokens:
            if token in product_name.lower():
                score += 12
            if token in mpn.lower():
                score += 14
            if any(part.startswith(token) for part in AdafruitClient._tokenize(haystack)):
                score += 2

        stock = product.get("in_stock_quantity")
        if isinstance(stock, int) and stock > 0:
            score += 8
        if isinstance(stock, int) and stock >= 25:
            score += 4
        return score

    @staticmethod
    def _to_int(value: object) -> int | None:
        if isinstance(value, int):
            return value
        if isinstance(value, str):
            try:
                return int(value)
            except ValueError:
                return None
        return None

    @staticmethod
    def _to_float(value: object) -> float | None:
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, str):
            try:
                return float(value)
            except ValueError:
                return None
        return None

test = AdafruitClient()
if __name__ == "__main__":
    results = test.search_products("10k resistor", limit=10)
    print(results)