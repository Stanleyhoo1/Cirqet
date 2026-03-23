import os
import hashlib
import html
import re
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
from threading import Lock
from typing import Any, Callable

from dotenv import load_dotenv
import requests
from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile, status, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from sqlalchemy import MetaData, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import engine, get_db
from app.datasheet_parser import parse_datasheet
from app.find_parts_script.sources.adafruit.adafruit import AdafruitApiError, AdafruitClient
from app.find_parts_script.sources.digikey.digikey import (
    DigiKeyApiError,
    DigiKeyAuthError,
    DigiKeyClient,
    DigiKeyConfigError,
)
from app.find_parts_script.sources.mouser.mouser import (
    MouserApiError,
    MouserClient,
    MouserConfigError,
)
from app.find_parts_script.sources.element14.element14 import (
    Element14ApiError,
    Element14Client,
    Element14ConfigError,
)
from app.find_parts_script.sources.rs_components.rs_components import (
    RSComponentsApiError,
    RSComponentsAuthError,
    RSComponentsClient,
    RSComponentsConfigError,
)
from app.claude_client import call_claude, call_claude_keywords, call_claude_optimize_build
from app.models import PartEmbedding, WaitlistEntry
from app.schemas import (
    AdafruitSearchResponse,
    AggregatedSearchItem,
    AggregatedSearchResponse,
    ComponentBuild,
    DatasheetParseResponse,
    DatasheetParseUrlRequest,
    BuildComponentsRequest,
    BuildComponentsResponse,
    Element14SearchResponse,
    FindPartsRequest,
    FindPartsResponse,
    PartEmbeddingSearchRequest,
    PartEmbeddingSearchResponse,
    PartEmbeddingSearchResult,
    PartEmbeddingUpsertRequest,
    PartEmbeddingUpsertResponse,
    PartOption,
    ProductSearchRequest,
    ProductSearchResponse,
    MouserSearchResponse,
    RSComponentsSearchResponse,
    WaitlistCreate,
    WaitlistResponse,
)

load_dotenv()

app = FastAPI(title="Cirqet API", version="0.1.0")
digikey_client = DigiKeyClient()
adafruit_client = AdafruitClient()
rs_components_client = RSComponentsClient()
element14_client = Element14Client()
mouser_client = MouserClient()

SEARCH_CACHE_TTL_SECONDS = 60 * 60 * 24
search_cache: dict[tuple[str, str, int], tuple[float, list[Any]]] = {}
search_cache_lock = Lock()

DATASHEET_CACHE_TTL_SECONDS = 60 * 60 * 24
datasheet_cache: dict[str, tuple[float, DatasheetParseResponse]] = {}
datasheet_cache_lock = Lock()

DB_VIEWER_PAGE_SIZE = 50
SUPPLIER_SEARCH_MAX_WORKERS = 4
DATASHEET_ENRICH_MAX_WORKERS = 4
DATASHEET_ENRICH_MAX_ITEMS = 8
DATASHEET_HTTP_TIMEOUT_SECONDS = 8

FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


def _normalize_keywords(keywords: str) -> str:
    return " ".join(keywords.strip().lower().split())


def _cache_get(provider: str, keywords: str, limit: int) -> list[Any] | None:
    cache_key = (provider, _normalize_keywords(keywords), limit)
    with search_cache_lock:
        cache_entry = search_cache.get(cache_key)
        if cache_entry is None:
            return None

        created_at, cached_results = cache_entry
        if time.time() - created_at > SEARCH_CACHE_TTL_SECONDS:
            del search_cache[cache_key]
            return None

        return list(cached_results)


def _cache_set(provider: str, keywords: str, limit: int, results: list[Any]) -> None:
    cache_key = (provider, _normalize_keywords(keywords), limit)
    with search_cache_lock:
        search_cache[cache_key] = (time.time(), list(results))


def _cached_supplier_search(
    provider: str,
    keywords: str,
    limit: int,
    searcher: Callable[[str, int], list[Any]],
) -> list[Any]:
    cached_results = _cache_get(provider, keywords, limit)
    if cached_results is not None:
        return cached_results

    results = searcher(keywords, limit)
    _cache_set(provider, keywords, limit, results)
    return list(results)


def _item_value(item: Any, key: str, default: Any = None) -> Any:
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def _datasheet_cache_get(cache_key: str) -> DatasheetParseResponse | None:
    with datasheet_cache_lock:
        entry = datasheet_cache.get(cache_key)
        if entry is None:
            return None

        cached_at, cached_payload = entry
        if time.time() - cached_at > DATASHEET_CACHE_TTL_SECONDS:
            del datasheet_cache[cache_key]
            return None

        return cached_payload


def _datasheet_cache_set(cache_key: str, payload: DatasheetParseResponse) -> None:
    with datasheet_cache_lock:
        datasheet_cache[cache_key] = (time.time(), payload)


def _parse_datasheet_bytes(pdf_bytes: bytes, source: str, cache_key: str) -> DatasheetParseResponse:
    cached_payload = _datasheet_cache_get(cache_key)
    if cached_payload is not None:
        return cached_payload.model_copy(update={"cache_hit": True})

    parsed = parse_datasheet(pdf_bytes)
    response = DatasheetParseResponse(
        part_number=parsed.get("part_number"),
        manufacturer=parsed.get("manufacturer"),
        summary=parsed.get("summary") or "",
        key_specs=parsed.get("key_specs") or {},
        absolute_maximum_ratings=parsed.get("absolute_maximum_ratings") or {},
        electrical_characteristics=parsed.get("electrical_characteristics") or {},
        text_length=int(parsed.get("text_length") or 0),
        cache_hit=False,
        source=source,
    )
    _datasheet_cache_set(cache_key, response)
    return response


def _parse_datasheet_from_url_internal(url: str) -> DatasheetParseResponse:
    normalized_url = url.strip()
    cache_key = f"url:{normalized_url.lower()}"
    cached_payload = _datasheet_cache_get(cache_key)
    if cached_payload is not None:
        return cached_payload.model_copy(update={"cache_hit": True})

    response = requests.get(normalized_url, timeout=DATASHEET_HTTP_TIMEOUT_SECONDS)
    response.raise_for_status()

    content_type = response.headers.get("content-type", "").lower()
    if "pdf" not in content_type and not normalized_url.lower().endswith(".pdf"):
        raise ValueError("URL does not appear to point to a PDF datasheet.")

    if not _looks_like_pdf(response.content):
        raise ValueError("Datasheet URL did not return valid PDF content.")

    return _parse_datasheet_bytes(response.content, source=normalized_url, cache_key=cache_key)


def _looks_like_pdf(content: bytes) -> bool:
    # Some supplier links end with .pdf but return HTML interstitial pages.
    prefix = content[:1024].lstrip()
    return prefix.startswith(b"%PDF-")


def _text_to_embedding(text: str, dim: int = 1536) -> list[float]:
    # Deterministic hash-based embedding for bootstrap indexing until external embeddings are integrated.
    vector = [0.0] * dim
    tokens = [token for token in re.split(r"[^a-z0-9]+", text.lower()) if token]
    if not tokens:
        return vector

    for token in tokens:
        digest = hashlib.sha256(token.encode("utf-8")).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if digest[4] % 2 == 0 else -1.0
        weight = 1.0 + (digest[5] / 255.0)
        vector[idx] += sign * weight

    norm = sum(value * value for value in vector) ** 0.5
    if norm > 0:
        vector = [value / norm for value in vector]
    return vector


def _build_part_key(item: AggregatedSearchItem) -> str:
    supplier_part = (item.supplier_part_number or "").strip()
    mfr_part = (item.manufacturer_part_number or "").strip()
    title = item.title.strip().lower()

    if supplier_part:
        return f"{item.provider}:{supplier_part}"
    if mfr_part:
        return f"{item.provider}:{mfr_part}"

    fallback_hash = hashlib.sha256(f"{item.provider}:{title}".encode("utf-8")).hexdigest()[:20]
    return f"{item.provider}:{fallback_hash}"


def _upsert_aggregated_embeddings(db: Session, items: list[AggregatedSearchItem]) -> None:
    for item in items:
        part_key = _build_part_key(item)
        content = " | ".join(
            value
            for value in [item.title, item.manufacturer, item.manufacturer_part_number, item.supplier_part_number]
            if value
        )
        embedding = _text_to_embedding(content)

        existing = db.scalar(select(PartEmbedding).where(PartEmbedding.part_key == part_key))
        if existing is None:
            db.add(
                PartEmbedding(
                    part_key=part_key,
                    source=item.provider,
                    content=content,
                    embedding=embedding,
                )
            )
        else:
            existing.source = item.provider
            existing.content = content
            existing.embedding = embedding

    db.commit()


def _enrich_with_datasheet_details(items: list[AggregatedSearchItem]) -> None:
    candidates = [item for item in items if item.datasheet_url]
    if not candidates:
        return

    to_parse = candidates[:DATASHEET_ENRICH_MAX_ITEMS]
    skipped = candidates[DATASHEET_ENRICH_MAX_ITEMS:]
    for item in skipped:
        item.datasheet_parse_error = "Skipped due to datasheet parsing latency budget."

    def enrich_one(item: AggregatedSearchItem) -> tuple[AggregatedSearchItem, DatasheetParseResponse | None, str | None]:
        try:
            parsed = _parse_datasheet_from_url_internal(item.datasheet_url or "")
            return item, parsed, None
        except requests.RequestException as exc:
            return item, None, f"Failed to download datasheet: {exc}"
        except Exception as exc:
            return item, None, f"Failed to parse datasheet: {exc}"

    with ThreadPoolExecutor(max_workers=DATASHEET_ENRICH_MAX_WORKERS) as executor:
        futures = [executor.submit(enrich_one, item) for item in to_parse]
        for future in as_completed(futures):
            item, parsed, error = future.result()
            if parsed is not None:
                item.datasheet_summary = parsed.summary
                item.datasheet_key_specs = parsed.key_specs
                item.datasheet_absolute_maximum_ratings = parsed.absolute_maximum_ratings
                item.datasheet_electrical_characteristics = parsed.electrical_characteristics
                item.datasheet_parse_error = None
            else:
                item.datasheet_parse_error = error


def _require_admin_key(admin_key: str | None) -> None:
    expected_key = os.getenv("ADMIN_API_KEY", "").strip()
    if not expected_key:
        return

    if admin_key != expected_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid admin key.",
        )


@app.get("/health", tags=["system"])
def health():
    return {"status": "ok"}


@app.get("/db-viewer", response_class=HTMLResponse, tags=["admin"])
def db_viewer_home(admin_key: str | None = Query(default=None, alias="key")):
        _require_admin_key(admin_key)

        inspector = inspect(engine)
        table_names = inspector.get_table_names()

        rows_html: list[str] = []
        for table_name in table_names:
                safe_name = html.escape(table_name)
                key_query = f"?key={admin_key}" if admin_key else ""
                rows_html.append(
                        f'<tr><td><a href="/db-viewer/{safe_name}{key_query}">{safe_name}</a></td></tr>'
                )

        table_rows = "".join(rows_html) if rows_html else "<tr><td>No tables found.</td></tr>"

        return f"""
<!DOCTYPE html>
<html lang=\"en\">
<head>
    <meta charset=\"UTF-8\" />
    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />
    <title>Cirqet DB Viewer</title>
    <style>
        body {{ font-family: Arial, sans-serif; margin: 24px; background: #fafafa; color: #111; }}
        h1 {{ margin-bottom: 12px; }}
        .muted {{ color: #555; margin-bottom: 20px; }}
        table {{ border-collapse: collapse; width: 100%; background: #fff; }}
        th, td {{ border: 1px solid #ddd; padding: 10px; text-align: left; }}
        th {{ background: #f0f0f0; }}
        a {{ color: #0b57d0; text-decoration: none; }}
        a:hover {{ text-decoration: underline; }}
    </style>
</head>
<body>
    <h1>Cirqet DB Viewer</h1>
    <div class=\"muted\">Browse tables (read-only).</div>
    <table>
        <thead>
            <tr><th>Table</th></tr>
        </thead>
        <tbody>
            {table_rows}
        </tbody>
    </table>
</body>
</html>
"""


@app.get("/db-viewer/{table_name}", response_class=HTMLResponse, tags=["admin"])
def db_viewer_table(
        table_name: str,
        page: int = Query(default=1, ge=1),
        page_size: int = Query(default=DB_VIEWER_PAGE_SIZE, ge=1, le=200),
        admin_key: str | None = Query(default=None, alias="key"),
        db: Session = Depends(get_db),
):
        _require_admin_key(admin_key)

        inspector = inspect(engine)
        table_names = inspector.get_table_names()
        if table_name not in table_names:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Table not found.")

        metadata = MetaData()
        table = metadata.tables.get(table_name)
        if table is None:
                table = MetaData()
                table.reflect(bind=engine, only=[table_name])
                table = table.tables[table_name]

        offset = (page - 1) * page_size
        result_rows = db.execute(select(table).limit(page_size).offset(offset)).mappings().all()
        column_names = [column.name for column in table.columns]

        header_cells = "".join(f"<th>{html.escape(name)}</th>" for name in column_names)
        body_rows: list[str] = []
        for row in result_rows:
                cells = "".join(
                        f"<td>{html.escape(str(row.get(name, '')))}</td>"
                        for name in column_names
                )
                body_rows.append(f"<tr>{cells}</tr>")

        table_body = "".join(body_rows) if body_rows else f"<tr><td colspan=\"{max(1, len(column_names))}\">No rows.</td></tr>"

        key_query = f"&key={admin_key}" if admin_key else ""
        previous_link = (
                f'<a href="/db-viewer/{html.escape(table_name)}?page={page - 1}&page_size={page_size}{key_query}">Previous</a>'
                if page > 1
                else ""
        )
        next_link = (
                f'<a href="/db-viewer/{html.escape(table_name)}?page={page + 1}&page_size={page_size}{key_query}">Next</a>'
                if len(result_rows) == page_size
                else ""
        )
        separator = " | " if previous_link and next_link else ""
        home_link = f"/db-viewer?key={admin_key}" if admin_key else "/db-viewer"

        return f"""
<!DOCTYPE html>
<html lang=\"en\">
<head>
    <meta charset=\"UTF-8\" />
    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />
    <title>Cirqet DB Viewer - {html.escape(table_name)}</title>
    <style>
        body {{ font-family: Arial, sans-serif; margin: 24px; background: #fafafa; color: #111; }}
        h1 {{ margin-bottom: 8px; }}
        .meta {{ color: #555; margin-bottom: 16px; }}
        .topbar {{ margin-bottom: 14px; }}
        table {{ border-collapse: collapse; width: 100%; background: #fff; }}
        th, td {{ border: 1px solid #ddd; padding: 8px 10px; text-align: left; vertical-align: top; }}
        th {{ background: #f0f0f0; position: sticky; top: 0; }}
        .table-wrap {{ overflow-x: auto; max-height: 72vh; }}
        .pager {{ margin-top: 14px; }}
        a {{ color: #0b57d0; text-decoration: none; }}
        a:hover {{ text-decoration: underline; }}
    </style>
</head>
<body>
    <div class=\"topbar\"><a href=\"{home_link}\">Back to tables</a></div>
    <h1>Table: {html.escape(table_name)}</h1>
    <div class=\"meta\">Page {page} | Page size {page_size}</div>
    <div class=\"table-wrap\">
        <table>
            <thead>
                <tr>{header_cells}</tr>
            </thead>
            <tbody>
                {table_body}
            </tbody>
        </table>
    </div>
    <div class=\"pager\">{previous_link}{separator}{next_link}</div>
</body>
</html>
"""


@app.post("/datasheets/parse-url", response_model=DatasheetParseResponse, tags=["datasheets"])
def parse_datasheet_from_url(payload: DatasheetParseUrlRequest):
    url = payload.url.strip()
    if not url.lower().startswith(("http://", "https://")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Datasheet URL must start with http:// or https://",
        )

    try:
        return _parse_datasheet_from_url_internal(url)
    except requests.RequestException as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to download datasheet URL.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )


@app.post("/datasheets/parse-file", response_model=DatasheetParseResponse, tags=["datasheets"])
async def parse_datasheet_from_file(file: UploadFile = File(...)):
    filename = (file.filename or "datasheet.pdf").lower()
    content_type = (file.content_type or "").lower()
    if not filename.endswith(".pdf") and "pdf" not in content_type:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only PDF uploads are supported.",
        )

    pdf_bytes = await file.read()
    if len(pdf_bytes) == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Uploaded PDF file is empty.",
        )
    if len(pdf_bytes) > 20 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded PDF exceeds 20MB limit.",
        )

    file_hash = hashlib.sha256(pdf_bytes).hexdigest()
    cache_key = f"file:{file_hash}"
    source = file.filename or "uploaded-datasheet.pdf"
    return _parse_datasheet_bytes(pdf_bytes, source=source, cache_key=cache_key)


@app.post(
    "/waitlist",
    response_model=WaitlistResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["waitlist"],
)
def join_waitlist(payload: WaitlistCreate, db: Session = Depends(get_db)):
    entry = WaitlistEntry(email=payload.email.lower())
    db.add(entry)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This email is already on the waitlist.",
        )
    return WaitlistResponse(message="You're on the list! We'll reach out when we launch.")


@app.post(
    "/vectors/parts/upsert",
    response_model=PartEmbeddingUpsertResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["vectors"],
)
def upsert_part_embedding(payload: PartEmbeddingUpsertRequest, db: Session = Depends(get_db)):
    existing = db.scalar(select(PartEmbedding).where(PartEmbedding.part_key == payload.part_key))

    if existing is None:
        existing = PartEmbedding(
            part_key=payload.part_key,
            source=payload.source,
            content=payload.content,
            embedding=payload.embedding,
        )
        db.add(existing)
        message = "created"
    else:
        existing.source = payload.source
        existing.content = payload.content
        existing.embedding = payload.embedding
        message = "updated"

    db.commit()

    return PartEmbeddingUpsertResponse(
        part_key=existing.part_key,
        source=existing.source,
        message=message,
    )


@app.post(
    "/vectors/parts/search",
    response_model=PartEmbeddingSearchResponse,
    tags=["vectors"],
)
def search_part_embeddings(payload: PartEmbeddingSearchRequest, db: Session = Depends(get_db)):
    distance_expr = PartEmbedding.embedding.cosine_distance(payload.embedding)
    rows = db.execute(
        select(PartEmbedding, distance_expr.label("distance"))
        .order_by(distance_expr)
        .limit(payload.limit)
    ).all()

    results = [
        PartEmbeddingSearchResult(
            part_key=row[0].part_key,
            source=row[0].source,
            content=row[0].content,
            distance=float(row[1]),
        )
        for row in rows
    ]

    return PartEmbeddingSearchResponse(results=results, count=len(results))


@app.post("/search/products", response_model=ProductSearchResponse, tags=["search"])
def search_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = _cached_supplier_search("digikey", keywords, payload.limit, digikey_client.search_products)
    except DigiKeyConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except DigiKeyAuthError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    except DigiKeyApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return ProductSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/adafruit", response_model=AdafruitSearchResponse, tags=["search"])
def search_adafruit_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = _cached_supplier_search("adafruit", keywords, payload.limit, adafruit_client.search_products)
    except AdafruitApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return AdafruitSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/rs-components", response_model=RSComponentsSearchResponse, tags=["search"])
def search_rs_components_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = _cached_supplier_search(
            "rs-components",
            keywords,
            payload.limit,
            rs_components_client.search_products,
        )
    except RSComponentsConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except RSComponentsAuthError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    except RSComponentsApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return RSComponentsSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/element14", response_model=Element14SearchResponse, tags=["search"])
def search_element14_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = _cached_supplier_search(
            "element14",
            keywords,
            payload.limit,
            element14_client.search_products,
        )
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return Element14SearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/element14/raw", tags=["search"])
def search_element14_raw(payload: ProductSearchRequest):
    try:
        return element14_client.fetch_raw(payload.keywords.strip(), payload.limit)
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

@app.post("/search/mouser", response_model=MouserSearchResponse, tags=["search"])
def search_mouser_products(payload: ProductSearchRequest):
    keywords = payload.keywords.strip()
    try:
        results = _cached_supplier_search("mouser", keywords, payload.limit, mouser_client.search_products)
    except MouserConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except MouserApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return MouserSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/all", response_model=AggregatedSearchResponse, tags=["search"])
def search_all_suppliers(payload: ProductSearchRequest, db: Session = Depends(get_db)):
    keywords = payload.keywords.strip()
    limit = payload.limit

    aggregated_results: list[AggregatedSearchItem] = []
    errors: list[str] = []

    def fetch_digikey() -> list[AggregatedSearchItem]:
        rows = _cached_supplier_search("digikey", keywords, limit, digikey_client.search_products)
        return [
            AggregatedSearchItem(
                provider="digikey",
                title=str(_item_value(item, "description", "")),
                manufacturer=_item_value(item, "manufacturer"),
                manufacturer_part_number=_item_value(item, "manufacturer_part_number"),
                supplier_part_number=_item_value(item, "digikey_part_number"),
                unit_price=_item_value(item, "unit_price"),
                price_currency="USD",
                in_stock_quantity=_item_value(item, "in_stock_quantity"),
                datasheet_url=_item_value(item, "datasheet_url"),
                product_url=_item_value(item, "product_url"),
                image_url=_item_value(item, "image_url"),
            )
            for item in rows[:limit]
        ]

    def fetch_adafruit() -> list[AggregatedSearchItem]:
        rows = _cached_supplier_search("adafruit", keywords, limit, adafruit_client.search_products)
        results: list[AggregatedSearchItem] = []
        for item in rows[:limit]:
            product_id = _item_value(item, "product_id")
            results.append(
                AggregatedSearchItem(
                    provider="adafruit",
                    title=str(_item_value(item, "product_name", "")),
                    manufacturer=None,
                    manufacturer_part_number=_item_value(item, "manufacturer_part_number"),
                    supplier_part_number=str(product_id) if product_id is not None else None,
                    unit_price=_item_value(item, "price"),
                    price_currency="USD",
                    in_stock_quantity=_item_value(item, "in_stock_quantity"),
                    datasheet_url=_item_value(item, "datasheet_url"),
                    product_url=_item_value(item, "product_url"),
                    image_url=_item_value(item, "product_image"),
                )
            )
        return results

    def fetch_element14() -> list[AggregatedSearchItem]:
        rows = _cached_supplier_search("element14", keywords, limit, element14_client.search_products)
        return [
            AggregatedSearchItem(
                provider="element14",
                title=str(_item_value(item, "product_name", "")),
                manufacturer=_item_value(item, "manufacturer_name"),
                manufacturer_part_number=_item_value(item, "manufacturer_part_number"),
                supplier_part_number=_item_value(item, "farnell_part_number"),
                unit_price=_item_value(item, "unit_price"),
                price_currency=None,
                in_stock_quantity=_item_value(item, "in_stock_quantity"),
                datasheet_url=_item_value(item, "datasheet_url"),
                product_url=_item_value(item, "product_url"),
                image_url=_item_value(item, "image_url"),
            )
            for item in rows[:limit]
        ]

    def fetch_mouser() -> list[AggregatedSearchItem]:
        rows = _cached_supplier_search("mouser", keywords, limit, mouser_client.search_products)
        return [
            AggregatedSearchItem(
                provider="mouser",
                title=str(_item_value(item, "description", "")),
                manufacturer=_item_value(item, "manufacturer"),
                manufacturer_part_number=_item_value(item, "manufacturer_part_number"),
                supplier_part_number=_item_value(item, "mouser_part_number"),
                unit_price=_item_value(item, "unit_price"),
                price_currency=_item_value(item, "price_currency"),
                in_stock_quantity=_item_value(item, "in_stock_quantity"),
                datasheet_url=_item_value(item, "datasheet_url"),
                product_url=_item_value(item, "product_url"),
                image_url=_item_value(item, "image_url"),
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
                if provider == "digikey":
                    errors.append(f"digikey: {exc}")
                else:
                    errors.append(f"{provider}: {exc}")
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
        _enrich_with_datasheet_details(aggregated_results)

    if aggregated_results:
        _upsert_aggregated_embeddings(db, aggregated_results)

    return AggregatedSearchResponse(
        results=aggregated_results,
        count=len(aggregated_results),
        errors=errors,
    )


@app.post("/build-components", response_model=BuildComponentsResponse, tags=["build"])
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


def _row_to_part_option(provider: str, row: Any) -> PartOption:
    if provider == "digikey":
        return PartOption(
            provider="digikey",
            title=str(_item_value(row, "description", "")),
            manufacturer=_item_value(row, "manufacturer"),
            manufacturer_part_number=_item_value(row, "manufacturer_part_number"),
            supplier_part_number=_item_value(row, "digikey_part_number"),
            unit_price=_item_value(row, "unit_price"),
            min_order_qty=_item_value(row, "min_order_qty"),
            price_currency="USD",
            in_stock_quantity=_item_value(row, "in_stock_quantity"),
            datasheet_url=_item_value(row, "datasheet_url"),
            product_url=_item_value(row, "product_url"),
            image_url=_item_value(row, "image_url"),
        )
    if provider == "mouser":
        return PartOption(
            provider="mouser",
            title=str(_item_value(row, "description", "")),
            manufacturer=_item_value(row, "manufacturer"),
            manufacturer_part_number=_item_value(row, "manufacturer_part_number"),
            supplier_part_number=_item_value(row, "mouser_part_number"),
            unit_price=_item_value(row, "unit_price"),
            min_order_qty=_item_value(row, "min_order_qty"),
            price_currency=_item_value(row, "price_currency"),
            in_stock_quantity=_item_value(row, "in_stock_quantity"),
            datasheet_url=_item_value(row, "datasheet_url"),
            product_url=_item_value(row, "product_url"),
            image_url=_item_value(row, "image_url"),
        )
    if provider == "element14":
        return PartOption(
            provider="element14",
            title=str(_item_value(row, "product_name", "")),
            manufacturer=_item_value(row, "manufacturer_name"),
            manufacturer_part_number=_item_value(row, "manufacturer_part_number"),
            supplier_part_number=_item_value(row, "farnell_part_number"),
            unit_price=_item_value(row, "unit_price"),
            min_order_qty=_item_value(row, "min_order_qty"),
            price_currency=None,
            in_stock_quantity=_item_value(row, "in_stock_quantity"),
            datasheet_url=_item_value(row, "datasheet_url"),
            product_url=_item_value(row, "product_url"),
            image_url=_item_value(row, "image_url"),
        )
    if provider == "adafruit":
        product_id = _item_value(row, "product_id")
        return PartOption(
            provider="adafruit",
            title=str(_item_value(row, "product_name", "")),
            manufacturer=None,
            manufacturer_part_number=_item_value(row, "manufacturer_part_number"),
            supplier_part_number=str(product_id) if product_id is not None else None,
            unit_price=_item_value(row, "price"),
            min_order_qty=None,
            price_currency="USD",
            in_stock_quantity=_item_value(row, "in_stock_quantity"),
            datasheet_url=_item_value(row, "datasheet_url"),
            product_url=_item_value(row, "product_url"),
            image_url=_item_value(row, "product_image"),
        )
    raise ValueError(f"Unknown provider: {provider}")


_FIND_PARTS_PER_SUPPLIER = 5
_FIND_PARTS_MAX_CANDIDATES = 8
_FIND_PARTS_SUPPLIER_TIMEOUT = 90  # seconds total for all supplier threads


@app.post("/find-parts", response_model=FindPartsResponse, tags=["build"])
def find_parts(payload: FindPartsRequest):
    components = [c.model_dump() for c in payload.components]
    errors: list[str] = []

    # Step 1: Get search keywords for every component via Claude
    try:
        keywords_result = call_claude_keywords(components)
        keywords_map: dict[str, str] = {
            item["component_type"]: item["keywords"]
            for item in keywords_result
            if item.get("component_type") and item.get("keywords")
        }
    except Exception as exc:
        errors.append(f"Keyword generation failed: {exc}")
        keywords_map = {}

    # Step 2: Each supplier runs its own sequential loop over all components.
    # Four supplier threads run concurrently — no burst of N*4 simultaneous requests.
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
        for i, comp in enumerate(components):
            kw = keywords_map.get(comp["type"]) or comp["type"]
            if len(kw.strip()) < 2:
                kw = comp["type"]
            try:
                rows = _cached_supplier_search(provider, kw, _FIND_PARTS_PER_SUPPLIER, searcher)
                parts = [_row_to_part_option(provider, r) for r in rows[:_FIND_PARTS_PER_SUPPLIER]]
                with results_lock:
                    comp_results[i].extend(parts)
            except Exception as exc:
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

    # Sort each slot: in-stock first, then by price
    for i in range(len(components)):
        comp_results[i].sort(key=lambda r: (
            (r.in_stock_quantity or 0) == 0,
            r.unit_price is None,
            r.unit_price if r.unit_price is not None else float("inf"),
        ))
        comp_results[i] = comp_results[i][:_FIND_PARTS_MAX_CANDIDATES]

    # Step 3: Call Claude to pick optimal selection + alternatives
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
            # -1 means Claude explicitly found no suitable match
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
@app.get("/admin/waitlist", tags=["admin"])
def admin_list_waitlist(
    x_admin_key: str = Header(...),
    db: Session = Depends(get_db),
):
    if not ADMIN_API_KEY or x_admin_key != ADMIN_API_KEY:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
    entries = db.query(WaitlistEntry).order_by(WaitlistEntry.created_at.desc()).all()
    return [{"email": e.email, "signed_up": e.created_at.isoformat()} for e in entries]
