import asyncio
import logging

from ingestion import db
from ingestion.sources import digikey

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

_BATCH_SIZE = 50
_RATE_LIMIT_SLEEP = 0.3
_LOG_EVERY = 100


async def ingest_digikey_category(pool, category_id: str) -> None:
    token = await digikey.fetch_oauth_token()
    offset = 0
    total = 0

    while True:
        batch = await digikey.search_by_category(category_id, offset, _BATCH_SIZE, token)
        if not batch:
            break

        for raw in batch:
            normalized = digikey.normalize(raw)
            if not normalized.get("mpn"):
                continue
            await db.save_component(pool, normalized)
            total += 1
            if total % _LOG_EVERY == 0:
                log.info("category=%s saved %d components", category_id, total)

        offset += _BATCH_SIZE
        await asyncio.sleep(_RATE_LIMIT_SLEEP)

    log.info("category=%s done — %d components total", category_id, total)


async def main() -> None:
    pool = await db.get_pool()
    try:
        for category_id in ("59", "53"):
            await ingest_digikey_category(pool, category_id)
    finally:
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
