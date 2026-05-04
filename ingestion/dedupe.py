"""Find and merge duplicate components.

The `components` table has a UNIQUE constraint on `(mpn, manufacturer)`, so
exact duplicates can't happen. Near-duplicates can sneak in when supplier APIs
spell the same part slightly differently — e.g. "Texas Instruments" vs
"Texas Instruments Inc.", "STM32F103C8T6" vs "stm32f103c8t6 ", or trailing
whitespace.

This script finds those near-duplicates by normalizing (mpn, manufacturer),
picks a canonical row per cluster, and moves all supplier_listings and
component_specs from the duplicates to the canonical row before deleting them.

Usage:
    docker compose exec backend python -m ingestion.dedupe          # dry run
    docker compose exec backend python -m ingestion.dedupe --apply  # actually merge
"""
import asyncio
import logging
import sys
from collections import defaultdict

import asyncpg

from ingestion.config import DATABASE_URL
from ingestion.normalize import normalize_manufacturer, normalize_mpn

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger(__name__)


async def backfill_norm_columns(conn: asyncpg.Connection) -> int:
    rows = await conn.fetch(
        "SELECT id, mpn, manufacturer FROM components "
        "WHERE mpn_norm IS NULL OR manufacturer_norm IS NULL"
    )
    if not rows:
        return 0
    updates = [
        (r["id"], normalize_mpn(r["mpn"]), normalize_manufacturer(r["manufacturer"]))
        for r in rows
    ]
    await conn.executemany(
        "UPDATE components SET mpn_norm = $2, manufacturer_norm = $3 WHERE id = $1",
        updates,
    )
    return len(updates)


async def add_unique_constraint(conn: asyncpg.Connection) -> bool:
    """Add UNIQUE (mpn_norm, manufacturer_norm) if not already present."""
    exists = await conn.fetchval(
        "SELECT 1 FROM pg_indexes WHERE indexname = 'components_mpn_manufacturer_norm_uniq'"
    )
    if exists:
        return False
    await conn.execute(
        "CREATE UNIQUE INDEX components_mpn_manufacturer_norm_uniq "
        "ON components (mpn_norm, manufacturer_norm)"
    )
    return True


async def find_clusters(conn: asyncpg.Connection) -> dict:
    rows = await conn.fetch(
        "SELECT id, mpn, manufacturer, description, category, datasheet_url, "
        "created_at, embedding IS NOT NULL AS has_embedding "
        "FROM components ORDER BY created_at"
    )
    clusters: dict = defaultdict(list)
    for r in rows:
        key = (normalize_mpn(r["mpn"]), normalize_manufacturer(r["manufacturer"]))
        if not key[0] or not key[1]:
            continue  # don't cluster on empty keys
        clusters[key].append(r)
    return {k: v for k, v in clusters.items() if len(v) > 1}


async def merge_cluster(conn: asyncpg.Connection, cluster: list) -> int:
    """Pick canonical, fold in dupes, delete dupes. Returns # rows merged."""
    # Canonical = (has embedding) > (oldest)
    canonical = max(
        cluster,
        key=lambda r: (r["has_embedding"], -r["created_at"].timestamp()),
    )
    canonical_id = canonical["id"]
    dupe_ids = [r["id"] for r in cluster if r["id"] != canonical_id]
    if not dupe_ids:
        return 0

    async with conn.transaction():
        # Drop dupe listings that would collide with canonical's listings
        # on the (supplier, supplier_pn) UNIQUE constraint.
        await conn.execute(
            """
            DELETE FROM supplier_listings dl
            WHERE dl.component_id = ANY($1::uuid[])
              AND EXISTS (
                  SELECT 1 FROM supplier_listings cl
                  WHERE cl.component_id = $2
                    AND cl.supplier = dl.supplier
                    AND cl.supplier_pn = dl.supplier_pn
              )
            """,
            dupe_ids, canonical_id,
        )
        # Re-parent the rest
        await conn.execute(
            "UPDATE supplier_listings SET component_id = $1 "
            "WHERE component_id = ANY($2::uuid[])",
            canonical_id, dupe_ids,
        )

        # Same for specs (PK is (component_id, key))
        await conn.execute(
            """
            DELETE FROM component_specs ds
            WHERE ds.component_id = ANY($1::uuid[])
              AND EXISTS (
                  SELECT 1 FROM component_specs cs
                  WHERE cs.component_id = $2 AND cs.key = ds.key
              )
            """,
            dupe_ids, canonical_id,
        )
        await conn.execute(
            "UPDATE component_specs SET component_id = $1 "
            "WHERE component_id = ANY($2::uuid[])",
            canonical_id, dupe_ids,
        )

        # Backfill any null fields on canonical from the first dupe that has them.
        await conn.execute(
            """
            UPDATE components c SET
                description   = COALESCE(c.description,   d.description),
                category      = COALESCE(c.category,      d.category),
                datasheet_url = COALESCE(c.datasheet_url, d.datasheet_url),
                embedding     = COALESCE(c.embedding,     d.embedding),
                updated_at    = now()
            FROM (
                SELECT
                    (array_agg(description   ORDER BY created_at) FILTER (WHERE description   IS NOT NULL))[1] AS description,
                    (array_agg(category      ORDER BY created_at) FILTER (WHERE category      IS NOT NULL))[1] AS category,
                    (array_agg(datasheet_url ORDER BY created_at) FILTER (WHERE datasheet_url IS NOT NULL))[1] AS datasheet_url,
                    (array_agg(embedding     ORDER BY created_at) FILTER (WHERE embedding     IS NOT NULL))[1] AS embedding
                FROM components WHERE id = ANY($2::uuid[])
            ) AS d
            WHERE c.id = $1
            """,
            canonical_id, dupe_ids,
        )

        # Finally remove the duplicates (CASCADE handles any orphans).
        await conn.execute(
            "DELETE FROM components WHERE id = ANY($1::uuid[])",
            dupe_ids,
        )

    return len(dupe_ids)


async def dedupe(apply: bool = False) -> None:
    pool = await asyncpg.create_pool(DATABASE_URL)
    try:
        async with pool.acquire() as conn:
            clusters = await find_clusters(conn)
            total_dupes = sum(len(v) - 1 for v in clusters.values())
            log.info(
                "Found %d duplicate cluster(s), %d duplicate row(s) to remove",
                len(clusters), total_dupes,
            )

            for i, (key, members) in enumerate(list(clusters.items())[:20]):
                log.info("  Cluster %d  key=%r  members=%d", i + 1, key, len(members))
                for m in members:
                    log.info(
                        "    %s | mpn=%r | manufacturer=%r | embedding=%s",
                        m["id"], m["mpn"], m["manufacturer"], m["has_embedding"],
                    )

            if not apply:
                log.info("Dry run — pass --apply to merge.")
                return

            merged_total = 0
            for members in clusters.values():
                merged_total += await merge_cluster(conn, members)
            log.info("Merged %d duplicate row(s) into their canonical components.", merged_total)

            backfilled = await backfill_norm_columns(conn)
            if backfilled:
                log.info("Backfilled mpn_norm/manufacturer_norm for %d row(s).", backfilled)

            added = await add_unique_constraint(conn)
            log.info(
                "UNIQUE (mpn_norm, manufacturer_norm) %s.",
                "added" if added else "already present",
            )
    finally:
        await pool.close()


if __name__ == "__main__":
    apply = "--apply" in sys.argv
    asyncio.run(dedupe(apply=apply))
