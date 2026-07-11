import json
import logging
import hashlib
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PartEmbedding
from app.schemas import AggregatedSearchItem
from app.config import VECTOR_CACHE_TTL_SECONDS, VECTOR_CACHE_SIMILARITY_THRESHOLD

logger = logging.getLogger(__name__)


def text_to_embedding(text: str, dim: int = 1536) -> list[float]:
    """Deterministic hash-based embedding for bootstrap indexing.

    Splits on whitespace, hyphens, underscores, and punctuation so that
    compound identifiers like ``ATmega328P-PU`` decompose into ``atmega328p``
    and ``pu``, increasing token overlap between related queries.
    """
    vector = [0.0] * dim
    tokens = [
        token
        for token in re.split(r"[^a-z0-9]+", text.lower())
        if token and len(token) > 1  # drop single-char noise
    ]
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


def build_part_key(item: AggregatedSearchItem) -> str:
    supplier_part = (item.supplier_part_number or "").strip()
    mfr_part = (item.manufacturer_part_number or "").strip()
    title = item.title.strip().lower()

    if supplier_part:
        return f"{item.provider}:{supplier_part}"
    if mfr_part:
        return f"{item.provider}:{mfr_part}"

    fallback_hash = hashlib.sha256(f"{item.provider}:{title}".encode("utf-8")).hexdigest()[:20]
    return f"{item.provider}:{fallback_hash}"


def upsert_aggregated_embeddings(db: Session, items: list[AggregatedSearchItem]) -> None:
    now = datetime.now(timezone.utc)
    inserted = 0
    updated = 0
    
    for item in items:
        part_key = build_part_key(item)
        content = " | ".join(
            value
            for value in [item.title, item.manufacturer, item.manufacturer_part_number, item.supplier_part_number]
            if value
        )
        embedding = text_to_embedding(content)
        raw_payload = item.model_dump_json()

        existing = db.scalar(select(PartEmbedding).where(PartEmbedding.part_key == part_key))
        if existing is None:
            db.add(
                PartEmbedding(
                    part_key=part_key,
                    source=item.provider,
                    content=content,
                    embedding=embedding,
                    raw_payload=raw_payload,
                    cached_at=now,
                )
            )
            inserted += 1
        else:
            existing.source = item.provider
            existing.content = content
            existing.embedding = embedding
            existing.raw_payload = raw_payload
            existing.cached_at = now
            updated += 1

    db.commit()
    
    if items:
        logger.info(
            "vector_cache_upsert total_items=%d inserted=%d updated=%d",
            len(items), inserted, updated
        )


def part_embeddings_fallback_search(
    keywords: str,
    db: Session,
    limit: int,
) -> list[tuple[AggregatedSearchItem, float]]:
    """Search part_embeddings using keyword matching on the content column.

    Used as a fallback by /search/database when the components table is empty.
    Hash-based vectors aren't suited for semantic similarity (all distances ~1.0),
    so we use ILIKE on the pre-built content string instead. Returns a fixed
    distance of 0.40 (~80% relevance in the frontend's scoring).
    """
    from sqlalchemy import or_

    terms = [t for t in re.split(r"[^a-z0-9]+", keywords.lower()) if len(t) >= 3]

    if terms:
        # AND-match first: every term must appear somewhere in the content.
        and_filters = [PartEmbedding.content.ilike(f"%{t}%") for t in terms]
        parts = (
            db.query(PartEmbedding)
            .filter(PartEmbedding.raw_payload.is_not(None), *and_filters)
            .limit(limit)
            .all()
        )
        if not parts:
            # Relax to OR-match: at least one term matches.
            or_filters = [PartEmbedding.content.ilike(f"%{t}%") for t in terms]
            parts = (
                db.query(PartEmbedding)
                .filter(PartEmbedding.raw_payload.is_not(None), or_(*or_filters))
                .limit(limit)
                .all()
            )
    else:
        parts = (
            db.query(PartEmbedding)
            .filter(PartEmbedding.raw_payload.is_not(None))
            .limit(limit)
            .all()
        )

    results: list[tuple[AggregatedSearchItem, float]] = []
    for part in parts:
        try:
            item_data = json.loads(part.raw_payload)
            results.append((AggregatedSearchItem(**item_data), 0.40))
        except Exception as exc:
            logger.error("Failed to decode raw_payload for %s: %s", part.part_key, exc)
    return results


def vector_cache_search(
    keywords: str,
    db: Session,
    limit: int,
    ttl_seconds: int = VECTOR_CACHE_TTL_SECONDS,
    similarity_threshold: float = VECTOR_CACHE_SIMILARITY_THRESHOLD,
) -> list[AggregatedSearchItem]:
    """
    Search pgvector for semantically similar items that are still fresh (within TTL).
    """
    if ttl_seconds <= 0 or limit <= 0:
        return []

    search_embedding = text_to_embedding(keywords)
    distance_expr = PartEmbedding.embedding.cosine_distance(search_embedding)
    fresh_after = datetime.now(timezone.utc) - timedelta(seconds=ttl_seconds)
    
    rows = db.execute(
        select(PartEmbedding, distance_expr.label("distance"))
        .where(
            PartEmbedding.raw_payload.is_not(None),
            PartEmbedding.cached_at.is_not(None),
            PartEmbedding.cached_at >= fresh_after,
            distance_expr <= similarity_threshold,
        )
        .order_by(distance_expr)
        .limit(limit)
    ).all()

    results: list[AggregatedSearchItem] = []

    for row in rows:
        part = row[0]
        dist = row[1]
        logger.debug(
            "vector_cache_candidate keywords=%r part_key=%s distance=%.4f threshold=%.4f",
            keywords, part.part_key, dist, similarity_threshold,
        )

        try:
            item_data = json.loads(part.raw_payload)
            results.append(AggregatedSearchItem(**item_data))
        except Exception as exc:
            logger.error(f"Failed to decode raw_payload for {part.part_key}: {exc}")

    if results:
        logger.info(
            "vector_cache_hit keywords=%r count=%d best_distance=%.4f threshold=%.4f",
            keywords, len(results), rows[0][1] if rows else 0, similarity_threshold,
        )
    elif logger.isEnabledFor(logging.DEBUG):
        # Diagnostic only: identify the nearest candidate that *just* missed the
        # threshold. This is a second ORDER BY distance scan, so it's gated on
        # DEBUG — production (INFO) must not pay for it on every cache miss.
        nearest = db.execute(
            select(PartEmbedding.part_key, distance_expr.label("distance"))
            .where(
                PartEmbedding.raw_payload.is_not(None),
                PartEmbedding.cached_at.is_not(None),
                PartEmbedding.cached_at >= fresh_after,
            )
            .order_by(distance_expr)
            .limit(1)
        ).first()
        if nearest:
            logger.debug(
                "vector_cache_miss keywords=%r nearest_key=%s nearest_distance=%.4f threshold=%.4f",
                keywords, nearest[0], nearest[1], similarity_threshold,
            )
        else:
            logger.debug(
                "vector_cache_miss keywords=%r reason=no_fresh_candidates threshold=%.4f",
                keywords, similarity_threshold,
            )
    else:
        # Cheap miss log for production — no extra query.
        logger.info(
            "vector_cache_miss keywords=%r threshold=%.4f", keywords, similarity_threshold,
        )

    return results
