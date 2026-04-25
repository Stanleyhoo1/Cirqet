from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
import logging
from threading import Lock
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.config import (
    VECTOR_CACHE_FIND_PARTS_SIMILARITY_THRESHOLD,
    VECTOR_CACHE_FIND_PARTS_TTL_SECONDS,
)
from app.database import SessionLocal, get_db
from app.schemas import (
    AggregatedSearchItem,
    BuildComponentsRequest,
    BuildComponentsResponse,
    ComponentBuild,
    FindPartsRequest,
    FindPartsResponse,
    PartOption,
)
from app.services.cache import cached_supplier_search
from app.services.claude import call_claude, call_claude_keywords, call_claude_optimize_build
from app.services.vectors import upsert_aggregated_embeddings, vector_cache_search
from app.services.suppliers import (
    adafruit_client,
    digikey_client,
    element14_client,
    mouser_client,
    row_to_part_option,
)

router = APIRouter()
logger = logging.getLogger(__name__)

_FIND_PARTS_PER_SUPPLIER = 10
_FIND_PARTS_MAX_CANDIDATES = 40
_FIND_PARTS_SUPPLIER_TIMEOUT = 120


def aggregated_to_part_option(item: AggregatedSearchItem) -> PartOption:
    return PartOption(
        provider=item.provider,
        title=item.title,
        manufacturer=item.manufacturer,
        manufacturer_part_number=item.manufacturer_part_number,
        supplier_part_number=item.supplier_part_number,
        unit_price=item.unit_price,
        min_order_qty=None,
        price_currency=item.price_currency,
        in_stock_quantity=item.in_stock_quantity,
        datasheet_url=item.datasheet_url,
        product_url=item.product_url,
        image_url=item.image_url,
    )


def part_option_to_aggregated(option: PartOption) -> AggregatedSearchItem:
    return AggregatedSearchItem(
        provider=option.provider,
        title=option.title,
        manufacturer=option.manufacturer,
        manufacturer_part_number=option.manufacturer_part_number,
        supplier_part_number=option.supplier_part_number,
        unit_price=option.unit_price,
        price_currency=option.price_currency,
        in_stock_quantity=option.in_stock_quantity,
        datasheet_url=option.datasheet_url,
        product_url=option.product_url,
        image_url=option.image_url,
    )


@router.post("/build-components", response_model=BuildComponentsResponse, tags=["build"])
def build_components(payload: BuildComponentsRequest):
    constraints = {
        k: v
        for k, v in payload.model_dump().items()
        if k != "description" and v
    }
    try:
        result = call_claude(payload.description, constraints)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return BuildComponentsResponse(**result)


@router.post("/find-parts", response_model=FindPartsResponse, tags=["build"])
def find_parts(payload: FindPartsRequest, db: Session = Depends(get_db)):
    components = [c.model_dump() for c in payload.components]
    errors: list[str] = []

    # Step 1: Generate search keywords for every component via Claude
    try:
        keywords_result = call_claude_keywords(components)
        keywords_map: dict[int, str] = {
            item["component_index"]: item["keywords"]
            for item in keywords_result
            if "component_index" in item and item.get("keywords")
        }
    except Exception as exc:
        errors.append(f"Keyword generation failed: {exc}")
        keywords_map = {}

    # Step 2: Four supplier threads run concurrently, each looping over all components.
    providers = [
        ("digikey", digikey_client.search_products),
        ("mouser", mouser_client.search_products),
        ("element14", element14_client.search_products),
        ("adafruit", adafruit_client.search_products),
    ]

    comp_results: dict[int, list[PartOption]] = {i: [] for i in range(len(components))}
    results_lock = Lock()

    def search_supplier(provider: str, searcher: Callable) -> list[str]:
        supplier_errors: list[str] = []
        with SessionLocal() as thread_db:
            for i, comp in enumerate(components):
                kw = keywords_map.get(i) or comp["type"]
                if len(kw.strip()) < 2:
                    kw = comp["type"]
                logger.info(
                    "find_parts_search provider=%s component=%d type=%r keywords=%r",
                    provider, i, comp["type"], kw,
                )
                try:
                    cached_items = [
                        item
                        for item in vector_cache_search(
                            keywords=kw,
                            db=thread_db,
                            limit=_FIND_PARTS_PER_SUPPLIER,
                            ttl_seconds=VECTOR_CACHE_FIND_PARTS_TTL_SECONDS,
                            similarity_threshold=VECTOR_CACHE_FIND_PARTS_SIMILARITY_THRESHOLD,
                        )
                        if item.provider == provider
                    ]

                    if cached_items:
                        logger.info(
                            "vector_cache_hit route=/build/find-parts provider=%s component_type=%r keywords=%r count=%d",
                            provider,
                            comp["type"],
                            kw,
                            len(cached_items),
                        )
                        parts = [aggregated_to_part_option(item) for item in cached_items]
                    else:
                        rows = cached_supplier_search(provider, kw, _FIND_PARTS_PER_SUPPLIER, searcher)
                        parts = [row_to_part_option(provider, r) for r in rows[:_FIND_PARTS_PER_SUPPLIER]]
                        if parts:
                            logger.info(
                                "supplier_api_hit provider=%s component=%d type=%r keywords=%r count=%d",
                                provider, i, comp["type"], kw, len(parts),
                            )
                            upsert_aggregated_embeddings(
                                thread_db,
                                [part_option_to_aggregated(part) for part in parts],
                            )
                        else:
                            logger.warning(
                                "supplier_api_empty provider=%s component=%d type=%r keywords=%r",
                                provider, i, comp["type"], kw,
                            )

                    with results_lock:
                        comp_results[i].extend(parts)
                except Exception as exc:
                    logger.error(
                        "supplier_search_error provider=%s component=%d type=%r keywords=%r error=%s",
                        provider, i, comp["type"], kw, exc,
                    )
                    supplier_errors.append(f"{provider} search failed for component {i}: {exc}")
        return supplier_errors

    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(search_supplier, prov, searcher): prov for prov, searcher in providers}
        try:
            for future in as_completed(futures, timeout=_FIND_PARTS_SUPPLIER_TIMEOUT):
                try:
                    errors.extend(future.result())
                except Exception as exc:
                    errors.append(f"Supplier search error: {exc}")
        except FuturesTimeoutError:
            errors.append("Supplier search timed out — some results may be missing. Try fewer components.")

    # Push out-of-stock items to the end, but otherwise preserve original supplier relevance ranking
    for i in range(len(components)):
        comp_results[i].sort(key=lambda r: (r.in_stock_quantity or 0) == 0)
        comp_results[i] = comp_results[i][:_FIND_PARTS_MAX_CANDIDATES]

    # Step 3: Claude picks optimal selection + alternatives
    candidates_as_dicts = [
        [p.model_dump() for p in comp_results[i]]
        for i in range(len(components))
    ]
    try:
        selections = call_claude_optimize_build(components, candidates_as_dicts)
        selection_map: dict[int, dict] = {
            s["component_index"]: s for s in selections if "component_index" in s
        }
    except Exception as exc:
        errors.append(f"Build optimization failed: {exc}")
        selection_map = {}

    # Step 4: Assemble build
    build: list[ComponentBuild] = []
    for i, comp in enumerate(components):
        candidates = comp_results[i]
        sel_info = selection_map.get(i)

        if sel_info:
            sel_idx = sel_info.get("selected_idx", 0)
            alt_idxs = sel_info.get("alternative_idxs") or []
            reason = sel_info.get("reason")
            if sel_idx == -1 or not candidates:
                selected = None
                alternatives = []
            elif isinstance(sel_idx, int) and 0 <= sel_idx < len(candidates):
                selected = candidates[sel_idx]
                alternatives = [
                    candidates[j]
                    for j in alt_idxs
                    if isinstance(j, int) and 0 <= j < len(candidates) and j != sel_idx
                ][:4]
            else:
                selected = candidates[0]
                alternatives = candidates[1:5]
        elif candidates:
            selected = candidates[0]
            alternatives = candidates[1:5]
            reason = None
        else:
            selected = None
            alternatives = []
            reason = None

        build.append(ComponentBuild(
            component_type=comp["type"],
            specs=comp.get("specs") or {},
            required=comp.get("required", True),
            selected=selected,
            alternatives=alternatives,
            selection_reason=reason,
        ))

    return FindPartsResponse(build=build, errors=errors)
