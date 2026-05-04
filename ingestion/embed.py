import asyncio
import logging

import openai

from ingestion import db
from ingestion.config import OPENAI_API_KEY

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

_client = openai.AsyncOpenAI(api_key=OPENAI_API_KEY)
_EMBED_MODEL = "text-embedding-3-small"
_RATE_LIMIT_SLEEP = 0.1
_LOG_EVERY = 50


def build_embedding_text(component: dict) -> str:
    manufacturer = component.get("manufacturer") or ""
    mpn = component.get("mpn") or ""
    description = component.get("description") or ""
    specs = component.get("specs") or {}

    specs_str = ", ".join(f"{k}: {v}" for k, v in specs.items())

    parts = [f"{manufacturer} {mpn}".strip()]
    if description:
        parts.append(f"— {description}")
    if specs_str:
        parts.append(f"Specs: {specs_str}")

    return ". ".join(filter(None, parts))


async def generate_embedding(text: str) -> list[float]:
    response = await _client.embeddings.create(model=_EMBED_MODEL, input=text)
    return response.data[0].embedding


async def embed_all_unembedded(pool) -> None:
    async with pool.acquire() as conn:
        components = await conn.fetch(
            "SELECT id, mpn, manufacturer, description FROM components WHERE embedding IS NULL"
        )

    log.info("Found %d unembedded components", len(components))
    count = 0

    for row in components:
        component_id = str(row["id"])

        async with pool.acquire() as conn:
            spec_rows = await conn.fetch(
                "SELECT key, value FROM component_specs WHERE component_id = $1",
                row["id"],
            )

        specs = {r["key"]: r["value"] for r in spec_rows}
        component = {
            "mpn": row["mpn"],
            "manufacturer": row["manufacturer"],
            "description": row["description"],
            "specs": specs,
        }

        text = build_embedding_text(component)
        try:
            vector = await generate_embedding(text)
        except Exception:
            log.exception("Embedding failed for component id=%s mpn=%r", component_id, row["mpn"])
            continue

        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE components SET embedding = $1::vector WHERE id = $2",
                str(vector),
                row["id"],
            )

        count += 1
        if count % _LOG_EVERY == 0:
            log.info("Embedded %d components", count)

        await asyncio.sleep(_RATE_LIMIT_SLEEP)

    log.info("Done — embedded %d components", count)


if __name__ == "__main__":
    async def _main() -> None:
        pool = await db.get_pool()
        try:
            await embed_all_unembedded(pool)
        finally:
            await pool.close()

    asyncio.run(_main())
