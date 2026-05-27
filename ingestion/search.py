from ingestion import db
from ingestion.embed import generate_embedding


def _sanitize(text: str) -> str:
    """Strip NUL bytes and outer whitespace before a string hits Postgres
    or OpenAI. NUL is rejected by libpq and can cause confusing errors;
    trim avoids accidental whitespace-only queries dropping through to
    expensive search paths."""
    if not text:
        return text
    return text.replace("\x00", "").strip()


async def search_components(
    pool,
    user_query: str,
    filters: dict = {},
) -> list[dict]:
    user_query = _sanitize(user_query)
    embedding = await generate_embedding(user_query)
    return await db.filtered_search(
        pool,
        query_embedding=embedding,
        query_text=user_query,
        category=filters.get("category"),
        max_price=filters.get("max_price"),
        min_stock=filters.get("min_stock"),
        limit=filters.get("limit", 10),
    )
