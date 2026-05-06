"""TME (Transfer Multisort Elektronik) API source for component data.

Uses the official TME REST API with HMAC-SHA1 signed requests.
Requires TME_TOKEN and TME_APP_SECRET from https://developers.tme.eu.
"""
import asyncio
import base64
import hashlib
import hmac
import logging
import urllib.parse

import httpx

from ingestion.config import TME_TOKEN, TME_APP_SECRET

_BASE_URL = "https://api.tme.eu"
_SEARCH_URL = f"{_BASE_URL}/Products/Search.json"
_PRICES_URL = f"{_BASE_URL}/Products/GetPrices.json"
_STOCKS_URL = f"{_BASE_URL}/Products/GetStocks.json"
_TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=10.0, pool=10.0)
_RETRIES = 3
_BACKOFF = 2.0

log = logging.getLogger(__name__)


def _sign_request(url: str, params: dict) -> str:
    sorted_params = sorted(params.items())
    encoded_params = urllib.parse.urlencode(sorted_params)
    signature_base = (
        f"POST&{urllib.parse.quote(url, safe='')}&"
        f"{urllib.parse.quote(encoded_params, safe='')}"
    )
    sig = hmac.new(
        TME_APP_SECRET.encode("utf-8"),
        signature_base.encode("utf-8"),
        hashlib.sha1,
    ).digest()
    return base64.b64encode(sig).decode("utf-8")


async def _post_signed(client: httpx.AsyncClient, url: str, params: dict) -> dict:
    # Build a clean params dict with Token but without ApiSignature
    params.pop("ApiSignature", None)
    params["Token"] = TME_TOKEN
    params["ApiSignature"] = _sign_request(url, params)
    last_exc: Exception | None = None
    for attempt in range(_RETRIES):
        try:
            resp = await client.post(
                url, data=params,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
            if resp.status_code == 429:
                wait = _BACKOFF ** (attempt + 1)
                log.warning("TME rate limited; retry %d/%d in %.1fs",
                            attempt + 1, _RETRIES, wait)
                await asyncio.sleep(wait)
                continue
            resp.raise_for_status()
            return resp.json()
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            wait = _BACKOFF ** (attempt + 1)
            log.warning("TME %s failed (%s); retry %d/%d in %.1fs",
                        url, exc.__class__.__name__, attempt + 1, _RETRIES, wait)
            await asyncio.sleep(wait)
    if last_exc is not None:
        raise last_exc
    return {}


async def search_by_keyword(
    keyword: str, offset: int, limit: int, _token: str | None = None
) -> list[dict]:
    if not TME_TOKEN or not TME_APP_SECRET:
        log.warning("TME credentials not configured; skipping")
        return []

    page = (offset // limit) + 1 if limit > 0 else 1
    search_params = {
        "SearchPlain": keyword,
        "SearchPage": str(page),
        "SearchWithStock": "true",
        "Country": "US",
        "Language": "en",
        "Currency": "USD",
    }

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        search_data = await _post_signed(client, _SEARCH_URL, search_params)
        product_list = search_data.get("Data", {}).get("ProductList", [])
        if not product_list:
            return []

        symbols = [p.get("Symbol", "") for p in product_list if p.get("Symbol")]
        if not symbols:
            return product_list

        prices_map: dict[str, dict] = {}
        _ENRICH_BATCH = 10
        try:
            for batch_start in range(0, len(symbols), _ENRICH_BATCH):
                batch_syms = symbols[batch_start:batch_start + _ENRICH_BATCH]
                pp = {"Country": "US", "Language": "en", "Currency": "USD"}
                for i, sym in enumerate(batch_syms):
                    pp[f"SymbolList[{i}]"] = sym
                pd = await _post_signed(client, _PRICES_URL, pp)
                for item in pd.get("Data", {}).get("ProductList", []):
                    prices_map[item.get("Symbol", "")] = item
        except Exception:
            log.warning("TME price enrichment failed")

        stocks_map: dict[str, dict] = {}
        try:
            for batch_start in range(0, len(symbols), _ENRICH_BATCH):
                batch_syms = symbols[batch_start:batch_start + _ENRICH_BATCH]
                sp = {"Country": "US", "Language": "en"}
                for i, sym in enumerate(batch_syms):
                    sp[f"SymbolList[{i}]"] = sym
                sd = await _post_signed(client, _STOCKS_URL, sp)
                for item in sd.get("Data", {}).get("ProductList", []):
                    stocks_map[item.get("Symbol", "")] = item
        except Exception:
            log.warning("TME stock enrichment failed")

    enriched = []
    for product in product_list:
        sym = product.get("Symbol", "")
        product["_prices"] = prices_map.get(sym, {})
        product["_stocks"] = stocks_map.get(sym, {})
        enriched.append(product)
    return enriched


def _extract_price(product: dict) -> tuple[float | None, int | None]:
    price_list = product.get("_prices", {}).get("PriceList") or []
    if not price_list:
        return None, None
    best_price, best_qty, moq = None, 999999999, None
    for tier in price_list:
        if not isinstance(tier, dict):
            continue
        qty = tier.get("Amount") or tier.get("Quantity") or 1
        price_val = tier.get("PriceValue") or tier.get("Price")
        try:
            qi, pf = int(qty), float(price_val)
        except (TypeError, ValueError):
            continue
        if qi < best_qty and pf > 0:
            best_qty, best_price, moq = qi, pf, qi
    return best_price, moq


def _extract_stock(product: dict) -> int | None:
    amount = product.get("_stocks", {}).get("Amount")
    if isinstance(amount, int):
        return amount
    if isinstance(amount, (float, str)):
        try:
            return int(amount)
        except (TypeError, ValueError):
            pass
    return None


def normalize(raw: dict) -> dict:
    symbol = (raw.get("Symbol") or "").strip() or None
    manufacturer = (raw.get("Producer") or "").strip() or None
    description = (raw.get("Description") or "").strip() or None
    category = (raw.get("Category") or "").strip() or None
    photo = (raw.get("Photo") or "").strip() or None
    if photo and not photo.startswith("http"):
        photo = f"https:{photo}"
    product_url = f"https://www.tme.eu/en/details/{symbol}/" if symbol else None
    datasheet_url = (raw.get("DatasheetUrl") or "").strip() or None
    unit_price, moq = _extract_price(raw)
    stock_qty = _extract_stock(raw)
    specs: dict[str, str] = {}
    for param in raw.get("ParameterList") or []:
        if isinstance(param, dict):
            n = (param.get("ParameterName") or "").strip()
            v = (param.get("ParameterValue") or "").strip()
            if n and v:
                specs[n] = v
    return {
        "mpn": symbol,
        "manufacturer": manufacturer,
        "description": description,
        "category": category,
        "datasheet_url": datasheet_url,
        "specs": specs,
        "listing": {
            "supplier": "tme",
            "supplier_pn": symbol,
            "unit_price": unit_price,
            "stock_qty": stock_qty,
            "min_order_qty": moq,
            "lead_time_days": None,
            "image_url": photo,
            "product_url": product_url,
        },
    }
