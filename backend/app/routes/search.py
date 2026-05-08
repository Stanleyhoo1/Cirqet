from concurrent.futures import ThreadPoolExecutor, as_completed
import logging
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user, get_optional_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import User
from app.schemas import (
    AdafruitSearchResponse,
    AggregatedSearchItem,
    AggregatedSearchResponse,
    CategoryImageResponse,
    DatabaseRecommendation,
    DatabaseRecommendRequest,
    DatabaseRecommendResponse,
    DatabaseSearchByMpnsRequest,
    DatabaseSearchItem,
    DatabaseSearchKeywordsRequest,
    DatabaseSearchListing,
    DatabaseSearchRequest,
    DatabaseSearchResponse,
    Element14SearchResponse,
    MouserSearchResponse,
    ProductSearchRequest,
    ProductSearchResponse,
    RSComponentsSearchResponse,
)
from app.services.cache import cached_supplier_search
from app.services.claude import call_claude_recommend_parts
from ingestion.db import semantic_search_components
from ingestion.embed import generate_embedding
from ingestion.query_expand import expand_query
from ingestion.search import search_components
from app.services.datasheet import enrich_with_datasheet_details
from app.services.vectors import upsert_aggregated_embeddings, vector_cache_search, part_embeddings_fallback_search
from app.services.suppliers import (
    adafruit_client,
    digikey_client,
    element14_client,
    mouser_client,
    rs_components_client,
    item_value,
    AdafruitApiError,
    DigiKeyApiError,
    DigiKeyAuthError,
    DigiKeyConfigError,
    Element14ApiError,
    Element14ConfigError,
    MouserApiError,
    MouserConfigError,
    RSComponentsApiError,
    RSComponentsAuthError,
    RSComponentsConfigError,
)
from app.config import (
    SUPPLIER_SEARCH_MAX_WORKERS,
    VECTOR_CACHE_SEARCH_ALL_SIMILARITY_THRESHOLD,
    VECTOR_CACHE_SEARCH_ALL_TTL_SECONDS,
)

router = APIRouter()
logger = logging.getLogger(__name__)

# Two budgets — DB-only searches are cheap, supplier-API searches are not.
# Both are per-user; an unauthenticated request now 401s before it hits
# either limiter (we attach get_current_user to every route below).
_db_search_limit = rate_limit(bucket="search_db", max_requests=60, window_seconds=60.0)
_supplier_search_limit = rate_limit(bucket="search_supplier", max_requests=20, window_seconds=60.0)
_llm_search_limit = rate_limit(bucket="search_llm", max_requests=15, window_seconds=60.0)


@router.post("/search/products", response_model=ProductSearchResponse, tags=["search"])
async def search_products(
    request: Request,
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_db_search_limit),
):
    keywords = payload.keywords.strip()
    rows = await search_components(
        request.app.state.pool,
        keywords,
        {"limit": payload.limit},
    )
    items = [
        ProductSearchItem(
            manufacturer_part_number=r.get("mpn") or "",
            manufacturer=r.get("manufacturer") or "",
            digikey_part_number=r.get("supplier_pn") or "",
            description=r.get("description") or "",
            unit_price=r.get("unit_price"),
            in_stock_quantity=r.get("stock_qty"),
            product_url=None,
            datasheet_url=None,
            image_url=None,
        )
        for r in rows
    ]
    return ProductSearchResponse(results=items, count=len(items))


@router.post("/search/database", response_model=DatabaseSearchResponse, tags=["search"])
async def search_database(
    request: Request,
    payload: DatabaseSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_llm_search_limit),
    db: Session = Depends(get_db),
):
    raw_query = payload.query.strip()
    # Bridge "10k resistor" / "10000 ohm resistor": embed the expanded text so
    # the embedding sees both variants. The trigram + strict filter use the
    # same expansion via semantic_search_components.
    expanded = expand_query(raw_query)
    embed_text = expanded.expanded_text or raw_query
    try:
        embedding = await generate_embedding(embed_text)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Embedding generation failed: {exc}",
        )

    # Stock requirement depends on urgency:
    #   urgent / standard  → must have at least one in-stock listing
    #   flexible           → no in-stock requirement (out-of-stock allowed)
    # A user-supplied min_stock always wins if it's tighter.
    if payload.urgency == "flexible":
        effective_min_stock = payload.min_stock  # may be None
    else:
        effective_min_stock = max(payload.min_stock or 1, 1)

    rows = await semantic_search_components(
        request.app.state.pool,
        embedding,
        query_text=raw_query,
        limit=payload.limit,
        category=payload.category,
        max_price=payload.max_price,
        min_stock=effective_min_stock,
    )

    if rows:
        items = [
            DatabaseSearchItem(
                id=r["id"],
                mpn=r.get("mpn"),
                manufacturer=r.get("manufacturer"),
                description=r.get("description"),
                category=r.get("category"),
                datasheet_url=r.get("datasheet_url"),
                image_url=r.get("image_url"),
                distance=float(r["distance"]) if r.get("distance") is not None else None,
                listings=[
                    DatabaseSearchListing(
                        supplier=l["supplier"],
                        supplier_pn=l.get("supplier_pn"),
                        unit_price=float(l["unit_price"]) if l.get("unit_price") is not None else None,
                        stock_qty=l.get("stock_qty"),
                        min_order_qty=l.get("min_order_qty"),
                        lead_time_days=l.get("lead_time_days"),
                        image_url=l.get("image_url"),
                        product_url=l.get("product_url"),
                    )
                    for l in r.get("listings") or []
                ],
            )
            for r in rows
        ]
        return DatabaseSearchResponse(results=items, count=len(items))

    # components table is empty (ingestion pipeline not run yet) — fall back to
    # the part_embeddings cache which holds supplier results from previous searches.
    logger.info("search_database components_empty=true falling_back_to_part_embeddings query=%r", raw_query)
    cache_pairs = part_embeddings_fallback_search(raw_query, db, limit=payload.limit)
    items = [
        DatabaseSearchItem(
            id=f"{item.provider}:{item.supplier_part_number or item.manufacturer_part_number or 'unknown'}",
            mpn=item.manufacturer_part_number,
            manufacturer=item.manufacturer,
            description=item.title,
            category=None,
            datasheet_url=item.datasheet_url,
            image_url=item.image_url,
            distance=dist,
            listings=[
                DatabaseSearchListing(
                    supplier=item.provider,
                    supplier_pn=item.supplier_part_number,
                    unit_price=item.unit_price,
                    stock_qty=item.in_stock_quantity,
                    min_order_qty=None,
                    lead_time_days=None,
                    image_url=item.image_url,
                    product_url=item.product_url,
                )
            ],
        )
        for item, dist in cache_pairs
        if item.product_url  # drop entries with no buy link
    ]
    return DatabaseSearchResponse(results=items, count=len(items))


@router.get("/search/category-image", response_model=CategoryImageResponse, tags=["search"])
async def get_category_image(
    query: str,
    request: Request,
    user: User = Depends(get_current_user),
    _: None = Depends(_db_search_limit),
):
    """Fetch a representative component image for a given search term.
    
    Used by the Explore page to show real component images instead of 
    generic static images. Returns the first component with an image_url.
    """
    search_term = query.strip()
    if not search_term or len(search_term) < 2:
        return CategoryImageResponse(image_url=None, mpn=None, manufacturer=None, description=None)
    
    try:
        # Use simple text search with limit=3 to quickly find components with images
        rows = await search_components(
            request.app.state.pool,
            search_term,
            {"limit": 3},
        )
        
        # Find the first result that has an image in supplier listings
        for row in rows:
            component_id = row.get("id")
            # Query supplier listings for this component to find an image
            async with request.app.state.pool.acquire() as conn:
                listing_rows = await conn.fetch(
                    "SELECT image_url FROM supplier_listings WHERE component_id = $1 AND image_url IS NOT NULL LIMIT 1",
                    component_id,
                )
                if listing_rows:
                    return CategoryImageResponse(
                        image_url=listing_rows[0]["image_url"],
                        mpn=row.get("mpn"),
                        manufacturer=row.get("manufacturer"),
                        description=row.get("description"),
                    )
        
        # No image found in any supplier listing
        return CategoryImageResponse(image_url=None, mpn=None, manufacturer=None, description=None)
    except Exception as exc:
        logger.warning(f"Failed to fetch category image for '{search_term}': {exc}")
        return CategoryImageResponse(image_url=None, mpn=None, manufacturer=None, description=None)


@router.post("/search/keywords", response_model=DatabaseSearchResponse, tags=["search"])
async def search_by_keywords(
    request: Request,
    payload: DatabaseSearchKeywordsRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_db_search_limit),
):
    """AI-keyword search — same path the chat `search_components` tool uses.

    Pipeline: LLM extracts 2-8 keywords from the natural-language query →
    text_search_components ranks by (match_count, accessory_penalty,
    trigram score) → returns up to `limit` rows. No embeddings, no
    /search/database vector path. The frontend uses this for the regular
    search bar so a query like "low-noise op-amp" hits real catalog
    matches without the embedding round-trip latency.

    Distance is reported as `1 - score` so the frontend's existing
    relevance filter (drops d >= 0.60) still applies cleanly."""
    from app.services.chat_tools import _extract_keywords  # local import: avoids circular load
    from ingestion.db import text_search_components

    raw_query = payload.query.strip()
    if not raw_query:
        return DatabaseSearchResponse(results=[], count=0)

    keywords = await _extract_keywords(raw_query)
    if not keywords:
        return DatabaseSearchResponse(results=[], count=0)

    rows = await text_search_components(
        request.app.state.pool,
        keywords,
        limit=payload.limit,
        max_price=payload.max_price,
        min_stock=1 if payload.in_stock_only else None,
    )

    items = [
        DatabaseSearchItem(
            id=str(r["id"]),
            mpn=r.get("mpn"),
            manufacturer=r.get("manufacturer"),
            description=r.get("description"),
            category=r.get("category"),
            datasheet_url=r.get("datasheet_url"),
            image_url=r.get("image_url"),
            # Keyword search rows are all considered "relevant" (the
            # backend's match_count + trigram filter already weeded out
            # noise). Reporting a flat 0.0 keeps every row through the
            # frontend's d>=0.60 cutoff — the user asked for "don't cut
            # off the results". The raw rank order from
            # text_search_components carries the meaningful signal.
            distance=0.0,
            listings=[
                DatabaseSearchListing(
                    supplier=l["supplier"],
                    supplier_pn=l.get("supplier_pn"),
                    unit_price=float(l["unit_price"]) if l.get("unit_price") is not None else None,
                    stock_qty=l.get("stock_qty"),
                    min_order_qty=l.get("min_order_qty"),
                    lead_time_days=l.get("lead_time_days"),
                    image_url=l.get("image_url"),
                    product_url=l.get("product_url"),
                )
                for l in r.get("listings") or []
            ],
        )
        for r in rows
    ]
    return DatabaseSearchResponse(results=items, count=len(items))


@router.post("/search/by-mpns", response_model=DatabaseSearchResponse, tags=["search"])
async def search_by_mpns(
    request: Request,
    payload: DatabaseSearchByMpnsRequest,
    user: User | None = Depends(get_optional_user),
    _: None = Depends(_db_search_limit),
):
    """Hydrate a curated list of MPN patterns into full component rows.

    Each pattern is matched in two passes:
      1. Exact case-insensitive `mpn = pattern` → the curator wins.
      2. If no exact hit, `mpn ILIKE '%pattern%'` → tolerates the catalog
         storing manufacturer-specific suffixes (e.g. WS2812 → WS2812B-MINI,
         NRF52832 → NRF52832-CIAA-G-R, LM7805 → MC7805CDTRKG).
    Up to 2 substring matches per pattern are kept so a single curated
    family like "WS2812" can surface a couple of variants without
    flooding the shelf.

    Components are returned in the order the patterns were specified
    (substring matches sit right after their parent pattern). One DB
    round-trip for components + one for listings, regardless of pattern
    count. Patterns with no matches at all are silently skipped — the
    shelf just renders shorter."""
    pool = request.app.state.pool
    patterns = payload.mpns

    async with pool.acquire() as conn:
        # Pull every component whose mpn matches ANY of the patterns,
        # exact or substring. ARRAY-of-LIKE has no nice operator in PG;
        # we OR the patterns together instead. Bound the SQL by the
        # validator's max_length=64 cap.
        params: list = []
        or_clauses: list[str] = []
        for p in patterns:
            params.append(p.lower())
            params.append(f"%{p.lower()}%")
            i_exact = len(params) - 1
            i_like = len(params)
            or_clauses.append(f"(LOWER(mpn) = ${i_exact} OR LOWER(mpn) LIKE ${i_like})")
        where = " OR ".join(or_clauses)
        comp_rows = await conn.fetch(
            f"SELECT id, mpn, manufacturer, description, category, datasheet_url "
            f"FROM components WHERE {where}",
            *params,
        )
        if not comp_rows:
            return DatabaseSearchResponse(results=[], count=0)
        component_ids = [r["id"] for r in comp_rows]
        listing_rows = await conn.fetch(
            "SELECT component_id, supplier, supplier_pn, unit_price, stock_qty, "
            "min_order_qty, lead_time_days, image_url, product_url "
            "FROM supplier_listings WHERE component_id = ANY($1::uuid[])",
            component_ids,
        )

    listings_by_cid: dict = {}
    for r in listing_rows:
        listings_by_cid.setdefault(r["component_id"], []).append(r)

    # For each pattern, find rows that match it (exact first, then up to
    # 2 substring fallbacks). Track ids we've already emitted so a row
    # matching multiple patterns isn't duplicated on the shelf.
    SUBSTR_LIMIT_PER_PATTERN = 2
    emitted_ids: set = set()
    ordered_rows: list[dict] = []
    for p in patterns:
        p_lower = p.lower()
        exact = next(
            (r for r in comp_rows if (r.get("mpn") or "").lower() == p_lower and r["id"] not in emitted_ids),
            None,
        )
        if exact is not None:
            emitted_ids.add(exact["id"])
            ordered_rows.append(exact)
            continue
        # Fall back to substring matches. Sort deterministically by mpn so
        # repeated calls yield the same shelf order.
        partials = sorted(
            (r for r in comp_rows
             if r["id"] not in emitted_ids
             and p_lower in (r.get("mpn") or "").lower()),
            key=lambda r: (r.get("mpn") or "").lower(),
        )
        for r in partials[:SUBSTR_LIMIT_PER_PATTERN]:
            emitted_ids.add(r["id"])
            ordered_rows.append(r)

    items: list[DatabaseSearchItem] = []
    for r in ordered_rows:
        listings = listings_by_cid.get(r["id"], [])
        listings.sort(key=lambda l: (
            (l.get("stock_qty") or 0) <= 0,
            l.get("unit_price") is None,
            float(l.get("unit_price")) if l.get("unit_price") is not None else float("inf"),
        ))
        image_url = next((l["image_url"] for l in listings if l.get("image_url")), None)
        items.append(DatabaseSearchItem(
            id=str(r["id"]),
            mpn=r.get("mpn"),
            manufacturer=r.get("manufacturer"),
            description=r.get("description"),
            category=r.get("category"),
            datasheet_url=r.get("datasheet_url"),
            image_url=image_url,
            # `distance` is N/A for a curated lookup — we know it's a hit.
            # Hard-code a small value so the frontend's relevance filter
            # (drops d >= 0.60) keeps every curated row.
            distance=0.0,
            listings=[
                DatabaseSearchListing(
                    supplier=l["supplier"],
                    supplier_pn=l.get("supplier_pn"),
                    unit_price=float(l["unit_price"]) if l.get("unit_price") is not None else None,
                    stock_qty=l.get("stock_qty"),
                    min_order_qty=l.get("min_order_qty"),
                    lead_time_days=l.get("lead_time_days"),
                    image_url=l.get("image_url"),
                    product_url=l.get("product_url"),
                )
                for l in listings
            ],
        ))
    return DatabaseSearchResponse(results=items, count=len(items))


@router.post("/search/database/recommend", response_model=DatabaseRecommendResponse, tags=["search"])
def recommend_database_results(
    payload: DatabaseRecommendRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_llm_search_limit),
):
    if not payload.results:
        return DatabaseRecommendResponse(summary=None, recommendations=[])

    constraints: dict = {"urgency": payload.urgency}
    if payload.max_price is not None:
        constraints["max_unit_price_usd"] = payload.max_price
    if payload.min_stock is not None:
        constraints["min_stock"] = payload.min_stock

    candidates = [r.model_dump() for r in payload.results]
    valid_ids = {r.id for r in payload.results}

    try:
        result = call_claude_recommend_parts(payload.query, constraints, candidates)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Recommendation failed: {exc}",
        )

    raw_recs = result.get("recommendations") or []
    recs: list[DatabaseRecommendation] = []
    for r in raw_recs:
        cid = r.get("component_id")
        if cid not in valid_ids:
            continue
        recs.append(DatabaseRecommendation(
            component_id=str(cid),
            rank=int(r.get("rank") or len(recs) + 1),
            reason=str(r.get("reason") or "").strip(),
        ))

    return DatabaseRecommendResponse(
        summary=(result.get("summary") or None),
        recommendations=recs,
    )


@router.post("/search/adafruit", response_model=AdafruitSearchResponse, tags=["search"])
def search_adafruit_products(
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search("adafruit", keywords, payload.limit, adafruit_client.search_products)
    except AdafruitApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return AdafruitSearchResponse(results=limited, count=len(limited))


@router.post("/search/rs-components", response_model=RSComponentsSearchResponse, tags=["search"])
def search_rs_components_products(
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search(
            "rs-components", keywords, payload.limit, rs_components_client.search_products
        )
    except RSComponentsConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except (RSComponentsAuthError, RSComponentsApiError) as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return RSComponentsSearchResponse(results=limited, count=len(limited))


@router.post("/search/element14", response_model=Element14SearchResponse, tags=["search"])
def search_element14_products(
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search(
            "element14", keywords, payload.limit, element14_client.search_products
        )
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return Element14SearchResponse(results=limited, count=len(limited))


@router.post("/search/element14/raw", tags=["search"])
def search_element14_raw(
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    try:
        return element14_client.fetch_raw(payload.keywords.strip(), payload.limit)
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))


@router.post("/search/mouser", response_model=MouserSearchResponse, tags=["search"])
def search_mouser_products(
    payload: ProductSearchRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search("mouser", keywords, payload.limit, mouser_client.search_products)
    except MouserConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except MouserApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return MouserSearchResponse(results=limited, count=len(limited))


@router.post("/search/all", response_model=AggregatedSearchResponse, tags=["search"])
def search_all_suppliers(
    payload: ProductSearchRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(_supplier_search_limit),
):
    keywords = payload.keywords.strip()
    limit = payload.limit

    cached_results = vector_cache_search(
        keywords=keywords,
        db=db,
        limit=limit,
        ttl_seconds=VECTOR_CACHE_SEARCH_ALL_TTL_SECONDS,
        similarity_threshold=VECTOR_CACHE_SEARCH_ALL_SIMILARITY_THRESHOLD,
    )
    if cached_results:
        logger.info(
            "vector_cache_hit route=/search/all keywords=%r count=%d limit=%d",
            keywords,
            len(cached_results),
            limit,
        )
        return AggregatedSearchResponse(
            results=cached_results,
            count=len(cached_results),
            cache_hit=True,
            errors=[],
        )

    aggregated_results: list[AggregatedSearchItem] = []
    errors: list[str] = []

    def fetch_digikey() -> list[AggregatedSearchItem]:
        rows = cached_supplier_search("digikey", keywords, limit, digikey_client.search_products)
        return [
            AggregatedSearchItem(
                provider="digikey",
                title=str(item_value(item, "description", "")),
                manufacturer=item_value(item, "manufacturer"),
                manufacturer_part_number=item_value(item, "manufacturer_part_number"),
                supplier_part_number=item_value(item, "digikey_part_number"),
                unit_price=item_value(item, "unit_price"),
                price_currency="USD",
                in_stock_quantity=item_value(item, "in_stock_quantity"),
                datasheet_url=item_value(item, "datasheet_url"),
                product_url=item_value(item, "product_url"),
                image_url=item_value(item, "image_url"),
            )
            for item in rows[:limit]
        ]

    def fetch_adafruit() -> list[AggregatedSearchItem]:
        rows = cached_supplier_search("adafruit", keywords, limit, adafruit_client.search_products)
        results: list[AggregatedSearchItem] = []
        for item in rows[:limit]:
            product_id = item_value(item, "product_id")
            results.append(
                AggregatedSearchItem(
                    provider="adafruit",
                    title=str(item_value(item, "product_name", "")),
                    manufacturer=None,
                    manufacturer_part_number=item_value(item, "manufacturer_part_number"),
                    supplier_part_number=str(product_id) if product_id is not None else None,
                    unit_price=item_value(item, "price"),
                    price_currency="USD",
                    in_stock_quantity=item_value(item, "in_stock_quantity"),
                    datasheet_url=item_value(item, "datasheet_url"),
                    product_url=item_value(item, "product_url"),
                    image_url=item_value(item, "product_image"),
                )
            )
        return results

    def fetch_element14() -> list[AggregatedSearchItem]:
        rows = cached_supplier_search("element14", keywords, limit, element14_client.search_products)
        return [
            AggregatedSearchItem(
                provider="element14",
                title=str(item_value(item, "product_name", "")),
                manufacturer=item_value(item, "manufacturer_name"),
                manufacturer_part_number=item_value(item, "manufacturer_part_number"),
                supplier_part_number=item_value(item, "farnell_part_number"),
                unit_price=item_value(item, "unit_price"),
                price_currency=None,
                in_stock_quantity=item_value(item, "in_stock_quantity"),
                datasheet_url=item_value(item, "datasheet_url"),
                product_url=item_value(item, "product_url"),
                image_url=item_value(item, "image_url"),
            )
            for item in rows[:limit]
        ]

    def fetch_mouser() -> list[AggregatedSearchItem]:
        rows = cached_supplier_search("mouser", keywords, limit, mouser_client.search_products)
        return [
            AggregatedSearchItem(
                provider="mouser",
                title=str(item_value(item, "description", "")),
                manufacturer=item_value(item, "manufacturer"),
                manufacturer_part_number=item_value(item, "manufacturer_part_number"),
                supplier_part_number=item_value(item, "mouser_part_number"),
                unit_price=item_value(item, "unit_price"),
                price_currency=item_value(item, "price_currency"),
                in_stock_quantity=item_value(item, "in_stock_quantity"),
                datasheet_url=item_value(item, "datasheet_url"),
                product_url=item_value(item, "product_url"),
                image_url=item_value(item, "image_url"),
            )
            for item in rows[:limit]
        ]

    provider_tasks: dict[str, Callable[[], list[AggregatedSearchItem]]] = {
        "digikey": fetch_digikey,
        "adafruit": fetch_adafruit,
        "element14": fetch_element14,
        "mouser": fetch_mouser,
    }

    with ThreadPoolExecutor(max_workers=SUPPLIER_SEARCH_MAX_WORKERS) as executor:
        futures = {executor.submit(task): provider for provider, task in provider_tasks.items()}
        for future in as_completed(futures):
            provider = futures[future]
            try:
                aggregated_results.extend(future.result())
            except (DigiKeyConfigError, DigiKeyAuthError, DigiKeyApiError) as exc:
                errors.append(f"digikey: {exc}")
            except AdafruitApiError as exc:
                errors.append(f"adafruit: {exc}")
            except (Element14ConfigError, Element14ApiError) as exc:
                errors.append(f"element14: {exc}")
            except (MouserConfigError, MouserApiError) as exc:
                errors.append(f"mouser: {exc}")

    if len(aggregated_results) == 0 and len(errors) > 0:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="; ".join(errors),
        )

    aggregated_results.sort(
        key=lambda item: (
            item.unit_price is None,
            item.unit_price if item.unit_price is not None else float("inf"),
        )
    )

    if aggregated_results:
        enrich_with_datasheet_details(aggregated_results)

    if aggregated_results:
        upsert_aggregated_embeddings(db, aggregated_results)

    return AggregatedSearchResponse(
        results=aggregated_results,
        count=len(aggregated_results),
        cache_hit=False,
        errors=errors,
    )
