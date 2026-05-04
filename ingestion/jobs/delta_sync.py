import asyncio
import logging

import httpx

from ingestion import db
from ingestion.config import DIGIKEY_CLIENT_ID
from ingestion.sources.digikey import fetch_oauth_token

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

_DETAILS_URL = "https://api.digikey.com/products/v4/search/{supplier_pn}/productdetails"
_RATE_LIMIT_SLEEP = 0.2


async def sync_digikey_listings(pool) -> int:
    async with pool.acquire() as conn:
        listings = await conn.fetch(
            "SELECT id, supplier_pn FROM supplier_listings WHERE supplier = 'digikey'"
        )

    log.info("Syncing %d DigiKey listings", len(listings))
    token = await fetch_oauth_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "X-DIGIKEY-Client-Id": DIGIKEY_CLIENT_ID,
    }

    updated = 0

    async with httpx.AsyncClient() as client:
        for row in listings:
            supplier_pn = row["supplier_pn"]
            url = _DETAILS_URL.format(supplier_pn=supplier_pn)

            try:
                resp = await client.get(url, headers=headers)
                resp.raise_for_status()
                product = resp.json().get("Product", {})

                try:
                    unit_price = float(product["UnitPrice"])
                except (KeyError, TypeError, ValueError):
                    unit_price = None

                try:
                    stock_qty = int(product["QuantityAvailable"])
                except (KeyError, TypeError, ValueError):
                    stock_qty = None

                async with pool.acquire() as conn:
                    await conn.execute(
                        """
                        UPDATE supplier_listings
                        SET unit_price     = $1,
                            stock_qty      = $2,
                            last_synced_at = now()
                        WHERE id = $3
                        """,
                        unit_price,
                        stock_qty,
                        row["id"],
                    )

                updated += 1

            except Exception:
                log.exception("Failed to sync supplier_pn=%r", supplier_pn)

            await asyncio.sleep(_RATE_LIMIT_SLEEP)

    return updated


async def main() -> None:
    pool = await db.get_pool()
    try:
        updated = await sync_digikey_listings(pool)
        log.info("Delta sync complete — %d listings updated", updated)
    finally:
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
