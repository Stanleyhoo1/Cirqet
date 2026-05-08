import asyncio
import json
import logging

import openai

from ingestion import db
from ingestion.config import OPENAI_API_KEY

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# 15s per-request timeout so a flaky OpenAI call can't wedge the chat stream.
# 2 retries is plenty for transient blips; 8 made worst-case waits ~80 minutes.
_client = openai.AsyncOpenAI(
    api_key=OPENAI_API_KEY,
    timeout=15.0,
    max_retries=2,
)
_EMBED_MODEL = "text-embedding-3-small"
_BATCH_SIZE = 200
_BATCH_SLEEP = 35.0
_MAX_CHARS_PER_INPUT = 8000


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

    text = ". ".join(filter(None, parts))
    return text[:_MAX_CHARS_PER_INPUT]


async def _load_unembedded(pool) -> list[dict]:
    sql = """
        SELECT c.id, c.mpn, c.manufacturer, c.description,
               COALESCE(
                   jsonb_object_agg(s.key, s.value) FILTER (WHERE s.key IS NOT NULL),
                   '{}'::jsonb
               ) AS specs
        FROM components c
        LEFT JOIN component_specs s ON s.component_id = c.id
        WHERE c.embedding IS NULL
        GROUP BY c.id
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(sql)

    out = []
    for r in rows:
        raw_specs = r["specs"]
        if isinstance(raw_specs, str):
            try:
                specs = json.loads(raw_specs)
            except (TypeError, ValueError):
                specs = {}
        elif isinstance(raw_specs, dict):
            specs = raw_specs
        else:
            specs = {}
        out.append({
            "id": r["id"],
            "mpn": r["mpn"],
            "manufacturer": r["manufacturer"],
            "description": r["description"],
            "specs": specs,
        })
    return out


def _sanitize(text: str) -> str:
    """Strip NUL bytes and outer whitespace before sending to OpenAI.
    The embeddings endpoint will accept NUL but the same string ends up
    bound to Postgres later (via the embedding text echoed into search
    paths), so normalise here too."""
    if not text:
        return text
    return text.replace("\x00", "").strip()


async def _embed_batch(texts: list[str]) -> list[list[float]]:
    cleaned = [_sanitize(t) for t in texts]
    response = await _client.embeddings.create(model=_EMBED_MODEL, input=cleaned)
    return [d.embedding for d in response.data]


async def generate_embedding(text: str) -> list[float]:
    text = _sanitize(text)
    response = await _client.embeddings.create(
        model=_EMBED_MODEL,
        input=text[:_MAX_CHARS_PER_INPUT],
    )
    return response.data[0].embedding


async def _save_vectors(pool, ids_and_vectors: list[tuple]) -> None:
    sql = "UPDATE components SET embedding = $1::vector WHERE id = $2"
    rows = [(str(vec), cid) for cid, vec in ids_and_vectors]
    async with pool.acquire() as conn:
        await conn.executemany(sql, rows)


async def embed_all_unembedded(pool) -> None:
    components = await _load_unembedded(pool)
    log.info("Found %d unembedded components", len(components))
    if not components:
        return

    total_done = 0
    for start in range(0, len(components), _BATCH_SIZE):
        batch = components[start : start + _BATCH_SIZE]
        texts = [build_embedding_text(c) for c in batch]
        try:
            vectors = await _embed_batch(texts)
        except Exception:
            log.exception("Batch embedding failed at offset %d (size %d)", start, len(batch))
            await asyncio.sleep(_BATCH_SLEEP * 5)
            continue

        if len(vectors) != len(batch):
            log.error(
                "Embedding count mismatch at offset %d: got %d for %d inputs",
                start, len(vectors), len(batch),
            )
            continue

        await _save_vectors(pool, [(c["id"], v) for c, v in zip(batch, vectors)])
        total_done += len(batch)
        log.info("Embedded %d / %d", total_done, len(components))
        await asyncio.sleep(_BATCH_SLEEP)

    log.info("Done — embedded %d components", total_done)


if __name__ == "__main__":
    async def _main() -> None:
        pool = await db.get_pool()
        try:
            await embed_all_unembedded(pool)
        finally:
            await pool.close()

    asyncio.run(_main())
