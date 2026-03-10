import os
import re
import time

import requests


class RSComponentsConfigError(Exception):
    pass


class RSComponentsAuthError(Exception):
    pass


class RSComponentsApiError(Exception):
    pass


class RSComponentsClient:
    def __init__(self) -> None:
        self.client_id = os.getenv("NEXAR_CLIENT_ID", "").strip()
        self.client_secret = os.getenv("NEXAR_CLIENT_SECRET", "").strip()
        self.token_url = os.getenv("NEXAR_TOKEN_URL", "https://identity.nexar.com/connect/token")
        self.graphql_url = os.getenv("NEXAR_GRAPHQL_URL", "https://api.nexar.com/graphql")
        self.scope = os.getenv("NEXAR_SCOPE", "supply.domain")
        self._token: str | None = None
        self._token_expires_at: float = 0

    def search_products(self, keywords: str, limit: int = 10) -> list[dict]:
        normalized_query = keywords.strip()
        if not normalized_query:
            return []

        token = self._get_access_token()
        candidate_limit = max(limit * 8, 50)
        candidate_limit = min(candidate_limit, 120)

        query = """
query SearchParts($q: String!, $limit: Int!) {
  supSearch(q: $q, limit: $limit) {
    results {
      part {
        name
        mpn
        octopartUrl
        manufacturer {
          name
        }
        sellers {
          company {
            name
          }
          offers {
            sku
            inventoryLevel
            prices {
              quantity
              convertedPrice
              convertedCurrency
              price
              currency
            }
          }
        }
      }
    }
  }
}
"""

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        body = {
            "query": query,
            "variables": {"q": normalized_query, "limit": candidate_limit},
        }

        try:
            response = requests.post(self.graphql_url, json=body, headers=headers, timeout=25)
        except requests.RequestException as exc:
            raise RSComponentsApiError("Could not reach Nexar GraphQL API.") from exc

        if response.status_code >= 400:
            raise RSComponentsApiError(f"Nexar product search failed: HTTP {response.status_code}")

        payload = response.json()
        if payload.get("errors"):
            message = payload["errors"][0].get("message") or "Unknown GraphQL error"
            raise RSComponentsApiError(f"Nexar search failed: {message}")

        results = payload.get("data", {}).get("supSearch", {}).get("results", [])
        rows: list[dict] = []
        for result in results:
            part = result.get("part") or {}
            for seller in part.get("sellers") or []:
                seller_name = str((seller.get("company") or {}).get("name") or "")
                if not self._is_rs_seller(seller_name):
                    continue

                for offer in seller.get("offers") or []:
                    row = self._normalize_row(part, seller_name, offer)
                    score = self._score_product_match(normalized_query, row)
                    if score <= 0:
                        continue
                    row["_score"] = score
                    rows.append(row)

        rows.sort(
            key=lambda row: (
                row.get("_score") or 0,
                row.get("in_stock_quantity") or 0,
                -(row.get("unit_price") or 999999.0),
            ),
            reverse=True,
        )

        limited = rows[:limit]
        for row in limited:
            row.pop("_score", None)
        return limited

    def _get_access_token(self) -> str:
        if not self.client_id or not self.client_secret:
            raise RSComponentsConfigError("NEXAR_CLIENT_ID and NEXAR_CLIENT_SECRET must be configured.")

        if self._token and time.time() < self._token_expires_at:
            return self._token

        body = {
            "grant_type": "client_credentials",
            "client_id": self.client_id,
            "client_secret": self.client_secret,
            "scope": self.scope,
        }

        try:
            response = requests.post(self.token_url, data=body, timeout=15)
        except requests.RequestException as exc:
            raise RSComponentsAuthError("Could not reach Nexar auth server.") from exc

        if response.status_code >= 400:
            raise RSComponentsAuthError(f"Nexar authentication failed: HTTP {response.status_code}")

        payload = response.json()
        token = payload.get("access_token")
        expires_in = int(payload.get("expires_in", 3600))
        if not token:
            raise RSComponentsAuthError("Nexar auth response did not include an access token.")

        self._token = token
        self._token_expires_at = time.time() + max(expires_in - 60, 60)
        return token

    @staticmethod
    def _is_rs_seller(seller_name: str) -> bool:
        name = seller_name.strip().lower()
        return (
            "rs components" in name
            or name == "rs"
            or "rs online" in name
            or "radionics" in name
        )

    @staticmethod
    def _normalize_row(part: dict, seller_name: str, offer: dict) -> dict:
        prices = offer.get("prices") or []
        best_price = RSComponentsClient._extract_best_price(prices)
        return {
            "product_name": str(part.get("name") or ""),
            "manufacturer_part_number": str(part.get("mpn") or ""),
            "manufacturer_name": str((part.get("manufacturer") or {}).get("name") or ""),
            "seller_name": seller_name,
            "rs_part_number": str(offer.get("sku") or "") or None,
            "in_stock_quantity": RSComponentsClient._to_int(offer.get("inventoryLevel")),
            "unit_price": best_price[0],
            "price_currency": best_price[1],
            "product_url": part.get("octopartUrl"),
        }

    @staticmethod
    def _extract_best_price(prices: list[dict]) -> tuple[float | None, str | None]:
        best: tuple[float, str] | None = None
        for item in prices:
            value = item.get("convertedPrice")
            currency = item.get("convertedCurrency")
            if value is None:
                value = item.get("price")
                currency = item.get("currency")
            if isinstance(value, (int, float)):
                price = float(value)
                curr = str(currency) if currency else None
                if best is None or price < best[0]:
                    best = (price, curr or "")
        if best is None:
            return (None, None)
        return (best[0], best[1] or None)

    @staticmethod
    def _tokenize(text: str) -> list[str]:
        return [token for token in re.split(r"[^a-z0-9]+", text.lower()) if token]

    @staticmethod
    def _score_product_match(query: str, row: dict) -> int:
        product_name = str(row.get("product_name") or "")
        mpn = str(row.get("manufacturer_part_number") or "")
        seller_name = str(row.get("seller_name") or "")
        haystack = f"{product_name} {mpn} {seller_name}".lower()
        query_lower = query.lower()
        score = 0

        if query_lower in haystack:
            score += 22

        for token in RSComponentsClient._tokenize(query):
            if token in product_name.lower():
                score += 10
            if token in mpn.lower():
                score += 14
            if token in seller_name.lower():
                score += 2

        stock = row.get("in_stock_quantity")
        if isinstance(stock, int) and stock > 0:
            score += 8
        if isinstance(stock, int) and stock >= 100:
            score += 4

        if row.get("unit_price") is not None:
            score += 2
        return score

    @staticmethod
    def _to_int(value: object) -> int | None:
        if isinstance(value, int):
            return value
        if isinstance(value, float):
            return int(value)
        if isinstance(value, str):
            try:
                return int(value)
            except ValueError:
                return None
        return None
