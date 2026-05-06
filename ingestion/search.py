from ingestion import db
from ingestion.embed import generate_embedding


async def search_components(
    pool,
    user_query: str,
    filters: dict = {},
) -> list[dict]:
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
