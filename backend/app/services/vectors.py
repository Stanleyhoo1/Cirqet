import hashlib
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PartEmbedding
from app.schemas import AggregatedSearchItem


def text_to_embedding(text: str, dim: int = 1536) -> list[float]:
    """Deterministic hash-based embedding for bootstrap indexing."""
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
    for item in items:
        part_key = build_part_key(item)
        content = " | ".join(
            value
            for value in [item.title, item.manufacturer, item.manufacturer_part_number, item.supplier_part_number]
            if value
        )
        embedding = text_to_embedding(content)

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
