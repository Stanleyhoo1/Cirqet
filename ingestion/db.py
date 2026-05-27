import asyncio
import logging
import re
import asyncpg
from pathlib import Path

from ingestion.config import DATABASE_URL
from ingestion.normalize import normalize_manufacturer, normalize_mpn
from ingestion.query_expand import ExpandedQuery, expand_query

_TOKEN_SPLIT = re.compile(r"[\s\-/_,;()\[\]]+")


def _sanitize(text: str) -> str:
    """Strip NUL bytes and outer whitespace before a string hits Postgres.
    NUL is rejected by libpq with a confusing error; trim keeps us from
    threading whitespace-only queries through the hybrid search path."""
    if not text:
        return text
    return text.replace("\x00", "").strip()

# Description fragments that mark a part as an assortment / variety pack.
# When a query has a specific value, we score these results lower so a single
# "10kΩ resistor" beats a 100-piece variety kit that happens to mention 10kΩ.
_KIT_REGEX = r"(\m|^)(kit|kits|assortment|assortments|variety|sortiment|mixed[ -]?values?|\d+\s*values?)(\M|$)"
_KIT_PENALTY = 0.4


def _tokenize_query(query: str) -> list[str]:
    return [t for t in _TOKEN_SPLIT.split(query.strip().lower()) if len(t) >= 2]


def _build_strict_token_filters(
    token_groups: list[list[str]],
    params: list,
    columns: tuple[str, ...] = ("c.mpn", "c.description", "c.category"),
) -> list[str]:
    """Build a list of SQL filter fragments for strict ILIKE matching.

    Each token_group becomes ONE fragment of the form
        (col ILIKE $i OR col ILIKE $i OR ... col ILIKE $j OR ...)
    where any variant within the group, matching any column, satisfies the
    group. Groups must all match (caller AND-joins the fragments).
    """
    fragments: list[str] = []
    for group in token_groups:
        if not group:
            continue
        ors: list[str] = []
        for variant in group:
            params.append(f"%{variant}%")
            idx = len(params)
            for col in columns:
                ors.append(f"{col} ILIKE ${idx}")
        fragments.append("(" + " OR ".join(ors) + ")")
    return fragments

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
    SELECT c.id, c.mpn, c.manufacturer, c.description, c.category, c.datasheet_url,
           sl.unit_price, sl.stock_qty, sl.supplier, sl.supplier_pn, sl.min_order_qty,
           sl.image_url, sl.product_url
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
    query_text: str | None = None,
    limit: int = 10,
    category: str | None = None,
    max_price: float | None = None,
    min_stock: int | None = None,
) -> list[dict]:
    """Top-N components ranked by hybrid (semantic + lexical) score.

    When `query_text` is provided, candidates are scored via Reciprocal Rank
    Fusion across the embedding distance and trigram distance on mpn and
    description, with a token-AND filter so part-number / value queries land
    on the literal match rather than a semantic neighbor. When `query_text`
    is omitted, falls back to pure embedding ranking.

    `max_price` / `min_stock` apply at the listing level — a component is kept
    if it has at least one listing satisfying the constraint. The returned
    `listings` array contains every supplier listing for that component (the
    UI can highlight which ones match).
    """
    if query_text is not None:
        query_text = _sanitize(query_text)
    if query_text:
        expanded = expand_query(query_text)
        component_rows = await _hybrid_candidate_components(
            pool, query_embedding, expanded,
            category=category, max_price=max_price, min_stock=min_stock, limit=limit,
        )
    else:
        component_rows = await _semantic_only_candidate_components(
            pool, query_embedding,
            category=category, max_price=max_price, min_stock=min_stock, limit=limit,
        )

    async with pool.acquire() as conn:
        if not component_rows:
            return []
        component_ids = [r["id"] for r in component_rows]
        listing_rows = await conn.fetch(
            "SELECT component_id, supplier, supplier_pn, unit_price, stock_qty, "
            "min_order_qty, lead_time_days, image_url, product_url, last_synced_at "
            "FROM supplier_listings WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )
        spec_rows = await conn.fetch(
            "SELECT component_id, key, value FROM component_specs "
            "WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )

    listings_by_cid: dict = {}
    for r in listing_rows:
        listings_by_cid.setdefault(r["component_id"], []).append(dict(r))

    specs_by_cid: dict = {}
    for r in spec_rows:
        specs_by_cid.setdefault(r["component_id"], {})[r["key"]] = r["value"]

    results = []
    for c in component_rows:
        d = dict(c)
        cid = d["id"]
        listings = listings_by_cid.get(cid, [])
        listings.sort(key=lambda l: (
            (l.get("stock_qty") or 0) <= 0,
            l.get("unit_price") is None,
            l.get("unit_price") if l.get("unit_price") is not None else float("inf"),
        ))
        d["id"] = str(cid)
        d["listings"] = listings
        d["image_url"] = next((l["image_url"] for l in listings if l.get("image_url")), None)
        d["specs"] = specs_by_cid.get(cid, {})
        results.append(d)
    return results


# Words that mark a row as an add-on / companion product. When the user's
# query DOESN'T mention any of these, candidates whose description matches
# this regex get demoted so the main board / standalone module wins. The
# Arduino Giga case motivated this: a query "arduino giga" was returning
# "Arduino GIGA Display Shield" above "Arduino GIGA R1 WiFi" because the
# shield row has a higher trigram similarity to the short query string.
# Postgres flavor (uses \m / \M word-boundary escapes — these are PG-only,
# not valid in Python's `re`). Inlined into the SQL ORDER BY clause.
# `display` is included because catalog rows like "Arduino Giga Display"
# (which is the Giga Display Shield product) don't always carry the
# "shield" word; without demoting them, a bare "arduino giga" query
# tied them with the main R1 WiFi board.
_ACCESSORY_REGEX = (
    r"(\m|^)(shield|breakout[ -]?board|breakout|expansion[ -]?board|"
    r"daughter[ -]?board|add[ -]?on|cape|hat|carrier[ -]?board|display|"
    r"antenna|antennas|accessory|accessories)\M"
)
# Python flavor (uses \b for word boundaries). Used by
# `_query_asks_for_accessory` to decide whether to apply the penalty.
_ACCESSORY_REGEX_PY = re.compile(
    r"\b(shield|breakout[ -]?board|breakout|expansion[ -]?board|"
    r"daughter[ -]?board|add[ -]?on|cape|hat|carrier[ -]?board|display|"
    r"antenna|antennas|accessory|accessories)\b",
    re.IGNORECASE,
)


def _query_asks_for_accessory(keywords: list[str]) -> bool:
    """True if any keyword itself matches the accessory regex — in that
    case we must NOT demote accessory rows (the user is explicitly looking
    for one)."""
    return any(_ACCESSORY_REGEX_PY.search(kw) for kw in keywords)


async def text_search_components(
    pool: asyncpg.Pool,
    keywords: list[str],
    *,
    limit: int = 10,
    max_price: float | None = None,
    min_stock: int | None = None,
) -> list[dict]:
    """Lightweight text-only component search.

    Filters components whose mpn / manufacturer / description / category /
    spec values / supplier_pn match any of `keywords` as whole words, then
    ranks by:
      1. number of keywords matched (more is better — favors specific
         multi-word queries like 'arduino giga r1 wifi' over partial
         matches),
      2. accessory penalty (rows that look like shields / breakout boards
         drop below standalone parts unless the query explicitly asked
         for an accessory),
      3. trigram similarity to the joined query string.
    Word boundaries (\\m / \\M) keep "giga" from matching "gigabit" /
    "gigabyte"; specs + supplier_pn fold in model names that live outside
    the four base columns (e.g., supplier-stripped TME descriptions where
    the model name only survives in component_specs.value).
    No embeddings, no OpenAI call — used by the chat `search_components`
    tool where the previous embedding step was the main source of hangs.
    """
    # Each keyword is concatenated into ILIKE %kw% params bound to Postgres,
    # so it gets the same NUL-strip + trim treatment as free-form query text.
    cleaned = [_sanitize(k) for k in keywords if isinstance(k, str)]
    cleaned = [k for k in cleaned if k]
    if not cleaned:
        return []
    joined = " ".join(cleaned)

    params: list = [joined]
    or_clauses: list[str] = []
    match_count_terms: list[str] = []
    for kw in cleaned:
        # Word-boundary regex: \m and \M are zero-width word-boundary
        # assertions in Postgres POSIX regex. re.escape protects against
        # keywords with regex metacharacters (e.g. "esp32-s3", "10.0").
        params.append(rf"\m{re.escape(kw)}\M")
        idx = len(params)
        cond = (
            f"(c.description ~* ${idx} OR c.mpn ~* ${idx} "
            f"OR c.manufacturer ~* ${idx} OR c.category ~* ${idx} "
            f"OR EXISTS (SELECT 1 FROM component_specs cs2 "
            f"           WHERE cs2.component_id = c.id AND cs2.value ~* ${idx}) "
            f"OR EXISTS (SELECT 1 FROM supplier_listings sl2 "
            f"           WHERE sl2.component_id = c.id AND sl2.supplier_pn ~* ${idx}))"
        )
        or_clauses.append(cond)
        match_count_terms.append(f"(CASE WHEN {cond} THEN 1 ELSE 0 END)")
    where = ["(" + " OR ".join(or_clauses) + ")"]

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
    limit_idx = len(params)

    match_count_expr = " + ".join(match_count_terms) if match_count_terms else "0"
    apply_accessory_penalty = not _query_asks_for_accessory(cleaned)
    # Also flag rows whose CATEGORY tags them as an accessory — many
    # supplier feeds bury that signal in `category` (e.g. "DEVELOPMENT KITS
    # - ACCESSORIES") rather than the description, so a description-only
    # check missed them and let antennas / cables sit above the actual
    # main board for queries like "arduino giga".
    accessory_flag_expr = (
        f"(CASE WHEN c.description ~* '{_ACCESSORY_REGEX}' "
        f"     OR c.category ~* '\\maccessor' "
        f"     OR c.category ~* '\\mantenna' "
        f"  THEN 1 ELSE 0 END)"
        if apply_accessory_penalty else "0"
    )

    sql = f"""
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
               c.datasheet_url,
               ({match_count_expr}) AS match_count,
               {accessory_flag_expr} AS accessory_flag,
               GREATEST(
                   similarity(COALESCE(c.description, ''), $1),
                   similarity(COALESCE(c.mpn, ''), $1),
                   similarity(COALESCE(c.manufacturer, ''), $1)
               ) AS score
        FROM components c
        WHERE {' AND '.join(where)}
        ORDER BY match_count DESC, accessory_flag ASC, score DESC
        LIMIT ${limit_idx}
    """
    async with pool.acquire() as conn:
        component_rows = await conn.fetch(sql, *params)
        if not component_rows:
            return []
        component_ids = [r["id"] for r in component_rows]
        listing_rows = await conn.fetch(
            "SELECT component_id, supplier, supplier_pn, unit_price, stock_qty, "
            "min_order_qty, lead_time_days, image_url, product_url, last_synced_at "
            "FROM supplier_listings WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )
        spec_rows = await conn.fetch(
            "SELECT component_id, key, value FROM component_specs "
            "WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )

    listings_by_cid: dict = {}
    for r in listing_rows:
        listings_by_cid.setdefault(r["component_id"], []).append(dict(r))

    specs_by_cid: dict = {}
    for r in spec_rows:
        specs_by_cid.setdefault(r["component_id"], {})[r["key"]] = r["value"]

    results = []
    for c in component_rows:
        d = dict(c)
        cid = d["id"]
        listings = listings_by_cid.get(cid, [])
        listings.sort(key=lambda l: (
            (l.get("stock_qty") or 0) <= 0,
            l.get("unit_price") is None,
            l.get("unit_price") if l.get("unit_price") is not None else float("inf"),
        ))
        d["id"] = str(cid)
        d["listings"] = listings
        d["image_url"] = next((l["image_url"] for l in listings if l.get("image_url")), None)
        d["specs"] = specs_by_cid.get(cid, {})
        results.append(d)
    return results


_RRF_K = 60
_HYBRID_CANDIDATE_POOL = 200


async def _semantic_only_candidate_components(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    *,
    category: str | None,
    max_price: float | None,
    min_stock: int | None,
    limit: int,
) -> list[dict]:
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
    sql = f"""
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
               c.datasheet_url, c.embedding <=> $1::vector AS distance
        FROM components c
        WHERE {' AND '.join(where)}
        ORDER BY c.embedding <=> $1::vector
        LIMIT ${len(params)}
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(sql, *params)
    return [dict(r) for r in rows]


async def _hybrid_candidate_components(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    expanded: ExpandedQuery,
    *,
    category: str | None,
    max_price: float | None,
    min_stock: int | None,
    limit: int,
) -> list[dict]:
    rows = await _run_hybrid_candidates(
        pool, query_embedding, expanded,
        category=category, max_price=max_price, min_stock=min_stock,
        limit=limit, strict=True,
    )
    if len(rows) >= limit:
        return rows
    fallback = await _run_hybrid_candidates(
        pool, query_embedding, expanded,
        category=category, max_price=max_price, min_stock=min_stock,
        limit=limit, strict=False,
    )
    seen = {r["id"] for r in rows}
    for r in fallback:
        if r["id"] in seen:
            continue
        rows.append(r)
        if len(rows) >= limit:
            break
    return rows


async def _run_hybrid_candidates(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    expanded: ExpandedQuery,
    *,
    category: str | None,
    max_price: float | None,
    min_stock: int | None,
    limit: int,
    strict: bool,
) -> list[dict]:
    lex_text = expanded.expanded_text
    params: list = [str(query_embedding), lex_text]
    component_filters: list[str] = []
    if category is not None:
        params.append(category)
        component_filters.append(f"c.category = ${len(params)}")
    if strict:
        component_filters.extend(
            _build_strict_token_filters(expanded.token_groups, params)
        )
    if max_price is not None or min_stock is not None:
        sub = ["sl.component_id = c.id"]
        if max_price is not None:
            params.append(max_price)
            sub.append(f"sl.unit_price <= ${len(params)}")
        if min_stock is not None:
            params.append(min_stock)
            sub.append(f"sl.stock_qty >= ${len(params)}")
        component_filters.append(
            f"EXISTS (SELECT 1 FROM supplier_listings sl WHERE {' AND '.join(sub)})"
        )
    extra_where = (" AND " + " AND ".join(component_filters)) if component_filters else ""

    params.append(expanded.has_value_token)
    kit_flag_idx = len(params)
    params.append(limit)
    limit_idx = len(params)

    # The kit-penalty multiplies rrf_score by _KIT_PENALTY when (a) the query
    # has a specific value and (b) the candidate's description looks like an
    # assortment kit. Penalty applied AFTER the RRF combine but BEFORE the
    # final LIMIT, so demoted kits can be displaced by other top-pool entries.
    sql = f"""
        WITH semantic AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.embedding <=> $1::vector) AS rank,
                   c.embedding <=> $1::vector AS dist
            FROM components c
            WHERE c.embedding IS NOT NULL {extra_where}
            ORDER BY c.embedding <=> $1::vector
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        lex_mpn AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.mpn <-> $2::text) AS rank
            FROM components c
            WHERE c.mpn IS NOT NULL {extra_where}
            ORDER BY c.mpn <-> $2::text
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        lex_desc AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.description <-> $2::text) AS rank
            FROM components c
            WHERE c.description IS NOT NULL {extra_where}
            ORDER BY c.description <-> $2::text
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        combined AS (
            SELECT id, SUM(score) AS raw_score
            FROM (
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM semantic
                UNION ALL
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM lex_mpn
                UNION ALL
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM lex_desc
            ) t
            GROUP BY id
        )
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
               c.datasheet_url,
               COALESCE(s.dist, 1.0) AS distance,
               combined.raw_score *
                 CASE WHEN ${kit_flag_idx}::boolean
                        AND COALESCE(c.description, '') ~* '{_KIT_REGEX}'
                      THEN {_KIT_PENALTY} ELSE 1.0
                 END AS rrf_score
        FROM combined
        JOIN components c ON c.id = combined.id
        LEFT JOIN semantic s ON s.id = combined.id
        ORDER BY rrf_score DESC
        LIMIT ${limit_idx}
    """
    async with pool.acquire() as conn:
        rows = await conn.fetch(sql, *params)
    return [dict(r) for r in rows]


async def filtered_search(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    query_text: str | None = None,
    category: str | None = None,
    max_price: float | None = None,
    min_stock: int | None = None,
    limit: int = 10,
) -> list[dict]:
    if query_text is not None:
        query_text = _sanitize(query_text)
    if query_text:
        return await _hybrid_filtered_search(
            pool, query_embedding, query_text,
            category=category, max_price=max_price, min_stock=min_stock, limit=limit,
        )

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


async def _hybrid_filtered_search(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    query_text: str,
    *,
    category: str | None,
    max_price: float | None,
    min_stock: int | None,
    limit: int,
) -> list[dict]:
    # Defensive sanitize even though the public callers already do —
    # belt-and-braces against a future caller that bypasses filtered_search.
    query_text = _sanitize(query_text)
    """Hybrid semantic + lexical search with token-AND filter and RRF fusion.

    Strategy mirrors how DigiKey/Mouser handle queries like "10k 0805":
      1. Tokenize the query and require every token to appear (case-insensitive
         substring) in mpn, description, or category. This filter drops rows
         that aren't actually about the requested thing — so "10k 0805"
         excludes 0.10A fuses that happen to also be in 0805 packages.
      2. Within the filtered set, rank candidates by three signals:
            - semantic: c.embedding <=> query_embedding
            - mpn trigram distance: c.mpn <-> query_text
            - description trigram distance: c.description <-> query_text
      3. Combine via Reciprocal Rank Fusion (1/(K+rank) summed).
      4. If the strict filter returns fewer than `limit` rows, fall back to
         RRF without the token filter so vague semantic queries still work.
    """
    rows = await _run_hybrid_query(
        pool, query_embedding, query_text,
        category=category, max_price=max_price, min_stock=min_stock,
        limit=limit, strict=True,
    )
    if len(rows) >= limit:
        return rows
    fallback = await _run_hybrid_query(
        pool, query_embedding, query_text,
        category=category, max_price=max_price, min_stock=min_stock,
        limit=limit, strict=False,
    )
    seen = {r["id"] for r in rows}
    for r in fallback:
        if r["id"] in seen:
            continue
        rows.append(r)
        if len(rows) >= limit:
            break
    return rows


async def _run_hybrid_query(
    pool: asyncpg.Pool,
    query_embedding: list[float],
    query_text: str,
    *,
    category: str | None,
    max_price: float | None,
    min_stock: int | None,
    limit: int,
    strict: bool,
) -> list[dict]:
    # Defense in depth: any text bound directly into a Postgres parameter
    # gets the NUL-strip + trim treatment.
    query_text = _sanitize(query_text)
    params: list = [str(query_embedding), query_text]
    component_filters: list[str] = []
    if category is not None:
        params.append(category)
        component_filters.append(f"c.category = ${len(params)}")

    if strict:
        for tok in _tokenize_query(query_text):
            params.append(f"%{tok}%")
            idx = len(params)
            component_filters.append(
                f"(c.mpn ILIKE ${idx} OR c.description ILIKE ${idx} "
                f"OR c.category ILIKE ${idx})"
            )

    extra_where = (" AND " + " AND ".join(component_filters)) if component_filters else ""

    listing_conditions: list[str] = []
    if max_price is not None:
        params.append(max_price)
        listing_conditions.append(f"sl.unit_price <= ${len(params)}")
    if min_stock is not None:
        params.append(min_stock)
        listing_conditions.append(f"sl.stock_qty >= ${len(params)}")
    listing_where = ("WHERE " + " AND ".join(listing_conditions)) if listing_conditions else ""

    params.append(limit)
    limit_idx = len(params)

    sql = f"""
        WITH semantic AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.embedding <=> $1::vector) AS rank
            FROM components c
            WHERE c.embedding IS NOT NULL {extra_where}
            ORDER BY c.embedding <=> $1::vector
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        lex_mpn AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.mpn <-> $2::text) AS rank
            FROM components c
            WHERE c.mpn IS NOT NULL {extra_where}
            ORDER BY c.mpn <-> $2::text
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        lex_desc AS (
            SELECT c.id,
                   ROW_NUMBER() OVER (ORDER BY c.description <-> $2::text) AS rank
            FROM components c
            WHERE c.description IS NOT NULL {extra_where}
            ORDER BY c.description <-> $2::text
            LIMIT {_HYBRID_CANDIDATE_POOL}
        ),
        combined AS (
            SELECT id, SUM(score) AS rrf_score
            FROM (
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM semantic
                UNION ALL
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM lex_mpn
                UNION ALL
                SELECT id, 1.0 / ({_RRF_K} + rank) AS score FROM lex_desc
            ) t
            GROUP BY id
            ORDER BY rrf_score DESC
            LIMIT {_HYBRID_CANDIDATE_POOL}
        )
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category, c.datasheet_url,
               sl.unit_price, sl.stock_qty, sl.supplier, sl.supplier_pn, sl.min_order_qty,
               sl.image_url, sl.product_url,
               combined.rrf_score
        FROM combined
        JOIN components c ON c.id = combined.id
        JOIN supplier_listings sl ON sl.component_id = c.id
        {listing_where}
        ORDER BY combined.rrf_score DESC, sl.stock_qty DESC NULLS LAST, sl.unit_price ASC NULLS LAST
        LIMIT ${limit_idx}
    """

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
