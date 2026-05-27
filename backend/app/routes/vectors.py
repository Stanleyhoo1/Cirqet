from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.admin_session import admin_session_dependency
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import PartEmbedding
from app.schemas import (
    PartEmbeddingSearchRequest,
    PartEmbeddingSearchResponse,
    PartEmbeddingSearchResult,
    PartEmbeddingUpsertRequest,
    PartEmbeddingUpsertResponse,
)

router = APIRouter()

# These routes write to / read from a shared part_embeddings cache that is
# system-wide (no per-user namespace). Exposing the upsert path to regular
# users would let any authenticated client poison the cache with bogus
# payloads under arbitrary part_keys, biasing search results for everyone.
# Lock both to the admin cookie. Internal code paths still use
# upsert_aggregated_embeddings() directly and are unaffected.
_vectors_rate_limit = rate_limit(
    bucket="vectors", max_requests=60, window_seconds=60.0, scope="ip",
)


@router.post(
    "/vectors/parts/upsert",
    response_model=PartEmbeddingUpsertResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["vectors"],
)
def upsert_part_embedding(
    payload: PartEmbeddingUpsertRequest,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_session_dependency),
    _r: None = Depends(_vectors_rate_limit),
):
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


@router.post(
    "/vectors/parts/search",
    response_model=PartEmbeddingSearchResponse,
    tags=["vectors"],
)
def search_part_embeddings(
    payload: PartEmbeddingSearchRequest,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_session_dependency),
    _r: None = Depends(_vectors_rate_limit),
):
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
