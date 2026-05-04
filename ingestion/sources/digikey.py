import httpx
from ingestion.config import DIGIKEY_CLIENT_ID, DIGIKEY_CLIENT_SECRET

_TOKEN_URL = "https://api.digikey.com/v1/oauth2/token"
_SEARCH_URL = "https://api.digikey.com/products/v4/search/keyword"


async def fetch_oauth_token() -> str:
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            _TOKEN_URL,
            data={
                "grant_type": "client_credentials",
                "client_id": DIGIKEY_CLIENT_ID,
                "client_secret": DIGIKEY_CLIENT_SECRET,
            },
        )
        resp.raise_for_status()
        return resp.json()["access_token"]


async def search_by_category(
    category_id: str, offset: int, limit: int, token: str
) -> list[dict]:
    headers = {
        "Authorization": f"Bearer {token}",
        "X-DIGIKEY-Client-Id": DIGIKEY_CLIENT_ID,
        "Content-Type": "application/json",
    }
    body = {
        "Keywords": "",
        "Limit": limit,
        "Offset": offset,
        "FilterOptionsRequest": {
            "CategoryFilter": [{"Id": category_id}]
        },
    }
    async with httpx.AsyncClient() as client:
        resp = await client.post(_SEARCH_URL, headers=headers, json=body)
        resp.raise_for_status()
        return resp.json().get("Products", [])


def normalize(raw: dict) -> dict:
    try:
        unit_price = float(raw["UnitPrice"])
    except (KeyError, TypeError, ValueError):
        unit_price = None

    try:
        stock_qty = int(raw["QuantityAvailable"])
    except (KeyError, TypeError, ValueError):
        stock_qty = None

    try:
        min_order_qty = int(raw["MinimumOrderQuantity"])
    except (KeyError, TypeError, ValueError):
        min_order_qty = None

    specs = {
        p["ParameterText"]: p["ValueText"]
        for p in raw.get("Parameters") or []
        if p.get("ParameterText") and p.get("ValueText")
    }

    return {
        "mpn": raw.get("ManufacturerPartNumber"),
        "manufacturer": (raw.get("Manufacturer") or {}).get("Name"),
        "description": (raw.get("Description") or {}).get("DetailedDescription"),
        "category": (raw.get("Category") or {}).get("Name"),
        "datasheet_url": raw.get("DatasheetUrl") or None,
        "specs": specs,
        "listing": {
            "supplier": "digikey",
            "supplier_pn": raw.get("DigiKeyPartNumber"),
            "unit_price": unit_price,
            "stock_qty": stock_qty,
            "min_order_qty": min_order_qty,
            "lead_time_days": None,
        },
    }
