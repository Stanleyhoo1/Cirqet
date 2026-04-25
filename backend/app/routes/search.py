from concurrent.futures import ThreadPoolExecutor, as_completed
import logging
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import (
    AdafruitSearchResponse,
    AggregatedSearchItem,
    AggregatedSearchResponse,
    Element14SearchResponse,
    MouserSearchResponse,
    ProductSearchRequest,
    ProductSearchResponse,
    RSComponentsSearchResponse,
)
from app.services.cache import cached_supplier_search
from app.services.datasheet import enrich_with_datasheet_details
from app.services.vectors import upsert_aggregated_embeddings, vector_cache_search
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


@router.post("/search/products", response_model=ProductSearchResponse, tags=["search"])
def search_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search("digikey", keywords, payload.limit, digikey_client.search_products)
    except DigiKeyConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except (DigiKeyAuthError, DigiKeyApiError) as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return ProductSearchResponse(results=limited, count=len(limited))


@router.post("/search/adafruit", response_model=AdafruitSearchResponse, tags=["search"])
def search_adafruit_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = cached_supplier_search("adafruit", keywords, payload.limit, adafruit_client.search_products)
    except AdafruitApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited = results[: payload.limit]
    return AdafruitSearchResponse(results=limited, count=len(limited))


@router.post("/search/rs-components", response_model=RSComponentsSearchResponse, tags=["search"])
def search_rs_components_products(payload: ProductSearchRequest):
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
def search_element14_products(payload: ProductSearchRequest):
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
def search_element14_raw(payload: ProductSearchRequest):
    try:
        return element14_client.fetch_raw(payload.keywords.strip(), payload.limit)
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))


@router.post("/search/mouser", response_model=MouserSearchResponse, tags=["search"])
def search_mouser_products(payload: ProductSearchRequest):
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
def search_all_suppliers(payload: ProductSearchRequest, db: Session = Depends(get_db)):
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
