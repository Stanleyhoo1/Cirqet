import asyncio
import logging
import asyncpg
from pathlib import Path

from ingestion.config import DATABASE_URL

log = logging.getLogger(__name__)

_pool: asyncpg.Pool | None = None

_SCHEMA = Path(__file__).parent / "schema.sql"


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(DATABASE_URL)
    return _pool


async def apply_schema(pool: asyncpg.Pool) -> None:
    sql = _SCHEMA.read_text()
    async with pool.acquire() as conn:
        await conn.execute(sql)


async def upsert_component(pool: asyncpg.Pool, data: dict) -> str:
    sql = """
        INSERT INTO components (mpn, manufacturer, description, category, datasheet_url)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (mpn, manufacturer) DO UPDATE SET
            description   = EXCLUDED.description,
            category      = EXCLUDED.category,
            datasheet_url = EXCLUDED.datasheet_url,
            updated_at    = now()
        RETURNING id
    """
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            sql,
            data.get("mpn"),
            data.get("manufacturer"),
            data.get("description"),
            data.get("category"),
            data.get("datasheet_url"),
        )
        return str(row["id"])


async def upsert_listing(pool: asyncpg.Pool, component_id: str, listing: dict) -> None:
    sql = """
        INSERT INTO supplier_listings
            (component_id, supplier, supplier_pn, unit_price, stock_qty,
             min_order_qty, lead_time_days, last_synced_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, now())
        ON CONFLICT (supplier, supplier_pn) DO UPDATE SET
            unit_price     = EXCLUDED.unit_price,
            stock_qty      = EXCLUDED.stock_qty,
            min_order_qty  = EXCLUDED.min_order_qty,
            lead_time_days = EXCLUDED.lead_time_days,
            last_synced_at = now()
    """
    async with pool.acquire() as conn:
        await conn.execute(
            sql,
            component_id,
            listing.get("supplier"),
            listing.get("supplier_pn"),
            listing.get("unit_price"),
            listing.get("stock_qty"),
            listing.get("min_order_qty"),
            listing.get("lead_time_days"),
        )


async def upsert_specs(pool: asyncpg.Pool, component_id: str, specs: dict) -> None:
    if not specs:
        return
    sql = """
        INSERT INTO component_specs (component_id, key, value)
        VALUES ($1, $2, $3)
        ON CONFLICT (component_id, key) DO UPDATE SET value = EXCLUDED.value
    """
    rows = [(component_id, k, v) for k, v in specs.items()]
    async with pool.acquire() as conn:
        await conn.executemany(sql, rows)


async def save_component(pool: asyncpg.Pool, data: dict) -> None:
    try:
        component_id = await upsert_component(pool, data)
        if listing := data.get("listing"):
            await upsert_listing(pool, component_id, listing)
        if specs := data.get("specs"):
            await upsert_specs(pool, component_id, specs)
    except Exception:
        log.exception("Failed to save component mpn=%r", data.get("mpn"))


_SEARCH_SELECT = """
    SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
           sl.unit_price, sl.stock_qty, sl.supplier, sl.supplier_pn, sl.min_order_qty
    FROM components c
    JOIN supplier_listings sl ON sl.component_id = c.id
"""


async def semantic_search(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    limit: int = 10,
) -> list[dict]:
    sql = _SEARCH_SELECT + "ORDER BY c.embedding <=> $1::vector LIMIT $2"
    async with pool.acquire() as conn:
        rows = await conn.fetch(sql, str(query_embedding), limit)
    return [dict(r) for r in rows]


async def filtered_search(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    category: str | None = None,
    max_price: float | None = None,
    min_stock: int | None = None,
    limit: int = 10,
) -> list[dict]:
    conditions: list[str] = []
    params: list = [str(query_embedding)]

    if category is not None:
        params.append(category)
        conditions.append(f"c.category = ${len(params)}")

    if max_price is not None:
        params.append(max_price)
        conditions.append(f"sl.unit_price <= ${len(params)}")

    if min_stock is not None:
        params.append(min_stock)
        conditions.append(f"sl.stock_qty >= ${len(params)}")

    params.append(limit)
    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    sql = f"{_SEARCH_SELECT}{where}\nORDER BY c.embedding <=> $1::vector LIMIT ${len(params)}"

    async with pool.acquire() as conn:
        rows = await conn.fetch(sql, *params)
    return [dict(r) for r in rows]


if __name__ == "__main__":
    async def _main() -> None:
        pool = await get_pool()
        await apply_schema(pool)
        await pool.close()
        print("Schema applied.")

    asyncio.run(_main())
