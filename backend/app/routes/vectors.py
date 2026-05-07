from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import PartEmbedding, User
from app.schemas import (
    PartEmbeddingSearchRequest,
    PartEmbeddingSearchResponse,
    PartEmbeddingSearchResult,
    PartEmbeddingUpsertRequest,
    PartEmbeddingUpsertResponse,
)

router = APIRouter()

_vectors_rate_limit = rate_limit(bucket="vectors", max_requests=60, window_seconds=60.0)


@router.post(
    "/vectors/parts/upsert",
    response_model=PartEmbeddingUpsertResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["vectors"],
)
def upsert_part_embedding(
    payload: PartEmbeddingUpsertRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    _: None = Depends(_vectors_rate_limit),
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
    user: User = Depends(get_current_user),
    _: None = Depends(_vectors_rate_limit),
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
