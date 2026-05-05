import asyncio
import logging
import asyncpg
from pathlib import Path

from ingestion.config import DATABASE_URL
from ingestion.normalize import normalize_manufacturer, normalize_mpn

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
    """Insert or update a component, deduping by normalized (mpn, manufacturer).

    The strict UNIQUE (mpn, manufacturer) constraint catches identical-spelling
    duplicates. To also catch near-duplicates (case differences, trailing
    "Inc.", whitespace), we look up by the normalized key first and update
    in place when we find one — preserving the original spelling on the
    canonical row.
    """
    mpn = data.get("mpn")
    manufacturer = data.get("manufacturer")
    description = data.get("description")
    category = data.get("category")
    datasheet_url = data.get("datasheet_url")

    mpn_norm = normalize_mpn(mpn)
    mfr_norm = normalize_manufacturer(manufacturer)

    async with pool.acquire() as conn:
        async with conn.transaction():
            # Look up an existing row by normalized key. FOR UPDATE locks the
            # row if found so a concurrent updater serializes behind us. Race
            # protection for *new* inserts comes from the UNIQUE indexes on
            # (mpn, manufacturer) and (mpn_norm, manufacturer_norm); we catch
            # UniqueViolationError below and retry the lookup.
            existing = None
            if mpn_norm and mfr_norm:
                existing = await conn.fetchrow(
                    "SELECT id FROM components "
                    "WHERE mpn_norm = $1 AND manufacturer_norm = $2 "
                    "FOR UPDATE",
                    mpn_norm, mfr_norm,
                )

            if existing:
                # Update in place. Only overwrite fields when the new value is
                # non-null so we never erase data we already had.
                row = await conn.fetchrow(
                    """
                    UPDATE components SET
                        description   = COALESCE($2, description),
                        category      = COALESCE($3, category),
                        datasheet_url = COALESCE($4, datasheet_url),
                        mpn_norm      = $5,
                        manufacturer_norm = $6,
                        updated_at    = now()
                    WHERE id = $1
                    RETURNING id
                    """,
                    existing["id"], description, category, datasheet_url,
                    mpn_norm, mfr_norm,
                )
                return str(row["id"])

            # No existing match — insert. The (mpn, manufacturer) UNIQUE still
            # catches the case where the literal pair already exists but its
            # normalized values weren't backfilled yet. After dedupe runs, the
            # UNIQUE on (mpn_norm, manufacturer_norm) catches normalized races
            # too — recover by re-selecting the canonical row that won.
            try:
                row = await conn.fetchrow(
                    """
                    INSERT INTO components
                        (mpn, manufacturer, mpn_norm, manufacturer_norm,
                         description, category, datasheet_url)
                    VALUES ($1, $2, $3, $4, $5, $6, $7)
                    ON CONFLICT (mpn, manufacturer) DO UPDATE SET
                        mpn_norm          = EXCLUDED.mpn_norm,
                        manufacturer_norm = EXCLUDED.manufacturer_norm,
                        description       = COALESCE(EXCLUDED.description, components.description),
                        category          = COALESCE(EXCLUDED.category, components.category),
                        datasheet_url     = COALESCE(EXCLUDED.datasheet_url, components.datasheet_url),
                        updated_at        = now()
                    RETURNING id
                    """,
                    mpn, manufacturer, mpn_norm, mfr_norm,
                    description, category, datasheet_url,
                )
                return str(row["id"])
            except asyncpg.exceptions.UniqueViolationError:
                # A concurrent ingest beat us with a normalized-key collision.
                row = await conn.fetchrow(
                    "SELECT id FROM components "
                    "WHERE mpn_norm = $1 AND manufacturer_norm = $2",
                    mpn_norm, mfr_norm,
                )
                if row is None:
                    raise
                return str(row["id"])


async def upsert_listing(pool: asyncpg.Pool, component_id: str, listing: dict) -> None:
    sql = """
        INSERT INTO supplier_listings
            (component_id, supplier, supplier_pn, unit_price, stock_qty,
             min_order_qty, lead_time_days, image_url, product_url, last_synced_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
        ON CONFLICT (supplier, supplier_pn) DO UPDATE SET
            unit_price     = EXCLUDED.unit_price,
            stock_qty      = EXCLUDED.stock_qty,
            min_order_qty  = EXCLUDED.min_order_qty,
            lead_time_days = EXCLUDED.lead_time_days,
            image_url      = COALESCE(EXCLUDED.image_url, supplier_listings.image_url),
            product_url    = COALESCE(EXCLUDED.product_url, supplier_listings.product_url),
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
            listing.get("image_url"),
            listing.get("product_url"),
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


async def search_parts_per_supplier(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    suppliers: list[str] | None = None,
    per_supplier_limit: int = 5,
) -> list[dict]:
    """Return top-N supplier listings per supplier ranked by embedding distance.

    Implementation: one ORDER BY ... LIMIT subquery per supplier, glued together
    with UNION ALL. Each leg only sorts its own supplier's rows and stops at
    `per_supplier_limit`, so Postgres never materializes the full ranked join.
    This avoids the parallel-window-function memory blowup on tight shm setups.
    """
    if not suppliers:
        return []

    # Disable parallel workers for this query — they require shared memory
    # segments that can fail to allocate on small Docker /dev/shm setups.
    legs = []
    params: list = [str(query_embedding)]
    for supplier in suppliers:
        params.append(supplier)
        params.append(per_supplier_limit)
        sup_idx = len(params) - 1
        lim_idx = len(params)
        legs.append(f"""
            (SELECT c.mpn, c.manufacturer, c.description, c.category, c.datasheet_url,
                    sl.supplier, sl.supplier_pn, sl.unit_price, sl.stock_qty,
                    sl.min_order_qty, sl.image_url,
                    c.embedding <=> $1::vector AS distance
             FROM components c
             JOIN supplier_listings sl ON sl.component_id = c.id
             WHERE c.embedding IS NOT NULL AND sl.supplier = ${sup_idx}
             ORDER BY c.embedding <=> $1::vector
             LIMIT ${lim_idx})
        """)

    sql = " UNION ALL ".join(legs) + " ORDER BY supplier, distance"

    async with pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute("SET LOCAL max_parallel_workers_per_gather = 0")
            rows = await conn.fetch(sql, *params)
    return [dict(r) for r in rows]


async def semantic_search_components(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    *,
    limit: int = 10,
    category: str | None = None,
    max_price: float | None = None,
    min_stock: int | None = None,
) -> list[dict]:
    """Top-N components by embedding distance, with all supplier listings attached.

    `max_price` / `min_stock` apply at the listing level — a component is kept
    if it has at least one listing satisfying the constraint. The returned
    `listings` array contains every supplier listing for that component (the
    UI can highlight which ones match).
    """
    where = ["c.embedding IS NOT NULL"]
    params: list = [str(query_embedding)]

    if category is not None:
        params.append(category)
        where.append(f"c.category = ${len(params)}")

    if max_price is not None or min_stock is not None:
        sub = ["sl.component_id = c.id"]
        if max_price is not None:
            params.append(max_price)
            sub.append(f"sl.unit_price <= ${len(params)}")
        if min_stock is not None:
            params.append(min_stock)
            sub.append(f"sl.stock_qty >= ${len(params)}")
        where.append(
            f"EXISTS (SELECT 1 FROM supplier_listings sl WHERE {' AND '.join(sub)})"
        )

    params.append(limit)
    component_sql = f"""
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
               c.datasheet_url, c.embedding <=> $1::vector AS distance
        FROM components c
        WHERE {' AND '.join(where)}
        ORDER BY c.embedding <=> $1::vector
        LIMIT ${len(params)}
    """

    async with pool.acquire() as conn:
        component_rows = await conn.fetch(component_sql, *params)
        if not component_rows:
            return []
        component_ids = [r["id"] for r in component_rows]
        listing_rows = await conn.fetch(
            "SELECT component_id, supplier, supplier_pn, unit_price, stock_qty, "
            "min_order_qty, lead_time_days, image_url, product_url, last_synced_at "
            "FROM supplier_listings WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )

    listings_by_cid: dict = {}
    for r in listing_rows:
        listings_by_cid.setdefault(r["component_id"], []).append(dict(r))

    results = []
    for c in component_rows:
        d = dict(c)
        listings = listings_by_cid.get(d["id"], [])
        listings.sort(key=lambda l: (
            (l.get("stock_qty") or 0) <= 0,
            l.get("unit_price") is None,
            l.get("unit_price") if l.get("unit_price") is not None else float("inf"),
        ))
        d["id"] = str(d["id"])
        d["listings"] = listings
        d["image_url"] = next((l["image_url"] for l in listings if l.get("image_url")), None)
        results.append(d)
    return results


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
