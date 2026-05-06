"""Tool implementations exposed to the LLM via tool-calling.

Each public coroutine matches the JSON schema declared in services.llm.TOOL_SCHEMAS
and returns a dict that gets JSON-serialized back to the model.

Keep payloads small: the model pays for every token it sees, and our context
window is precious. Trim to ~10 results, ~3 alternative listings each.
"""
from __future__ import annotations

import logging
from typing import Any

from ingestion.db import semantic_search_components
from ingestion.embed import generate_embedding

log = logging.getLogger(__name__)


def _best_listing(listings: list[dict]) -> dict | None:
    """Pick the cheapest in-stock listing (or cheapest overall if none in stock)."""
    if not listings:
        return None
    in_stock = [l for l in listings if (l.get("stock_qty") or 0) > 0]
    pool = sorted(
        in_stock or listings,
        key=lambda l: (l.get("unit_price") if l.get("unit_price") is not None else float("inf")),
    )
    l = pool[0]
    return {
        "supplier": l.get("supplier"),
        "supplier_pn": l.get("supplier_pn"),
        "price": l.get("unit_price"),
        "stock": l.get("stock_qty"),
        "product_url": l.get("product_url"),
    }


async def search_components(
    *,
    pool: Any,
    query: str,
    max_price: float | None = None,
    in_stock_only: bool | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    if not query or not query.strip():
        return {"error": "query is required", "results": [], "count": 0}

    raw_query = query.strip()
    from ingestion.query_expand import expand_query  # local import: light, but avoids cycles
    expanded = expand_query(raw_query)
    embed_text = expanded.expanded_text or raw_query
    try:
        embedding = await generate_embedding(embed_text)
    except Exception as exc:  # noqa: BLE001
        log.exception("Embedding generation failed in chat tool")
        return {"error": f"embedding failed: {exc}", "results": [], "count": 0}

    try:
        rows = await semantic_search_components(
            pool,
            embedding,
            query_text=raw_query,
            limit=min(int(limit or 10), 25),
            max_price=max_price,
            min_stock=1 if in_stock_only else None,
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("semantic_search_components failed in chat tool")
        return {"error": f"search failed: {exc}", "results": [], "count": 0}

    trimmed = []
    for r in rows:
        listings = r.get("listings") or []
        trimmed.append({
            "id": r.get("id"),
            "mpn": r.get("mpn"),
            "manufacturer": r.get("manufacturer"),
            "category": r.get("category"),
            "description": (r.get("description") or "")[:280],
            "datasheet_url": r.get("datasheet_url"),
            "image_url": r.get("image_url"),
            "best": _best_listing(listings),
            "listings": [
                {
                    "supplier": l.get("supplier"),
                    "supplier_pn": l.get("supplier_pn"),
                    "price": l.get("unit_price"),
                    "stock": l.get("stock_qty"),
                    "product_url": l.get("product_url"),
                }
                for l in listings[:5]
            ],
            "specs": r.get("specs") or {},
        })
    return {"results": trimmed, "count": len(trimmed)}


async def build_bom(
    *,
    pool: Any,  # noqa: ARG001 — unused; kept for dispatch signature symmetry
    description: str,
    platform: str | None = None,
    voltage: str | None = None,
    urgency: str = "standard",
    budget: str | None = None,
    special_requirements: list[str] | None = None,
) -> dict[str, Any]:
    """Generate a BOM via Claude (existing /build-components pipeline).

    Returns just the components list — the LLM can then call search_components
    for any specific item it (or the user) wants supplier matches on.
    """
    from app.services.claude import call_claude  # local import: heavy dep

    constraints = {
        k: v
        for k, v in {
            "platform": platform,
            "voltage": voltage,
            "urgency": urgency,
            "budget": budget,
            "special_requirements": special_requirements,
        }.items()
        if v
    }
    try:
        result = call_claude(description, constraints)
    except Exception as exc:  # noqa: BLE001
        log.exception("call_claude failed in chat tool")
        return {"error": f"BOM generation failed: {exc}", "components": []}

    components = result.get("components", []) if isinstance(result, dict) else []
    trimmed = [
        {
            "type": c.get("type"),
            "specs": c.get("specs", {}),
            "quantity": c.get("quantity", 1),
            "required": c.get("required", True),
            "role": c.get("role"),
        }
        for c in components
    ]
    return {"components": trimmed, "count": len(trimmed)}


# ---------------------------------------------------------------------------
# Dispatcher
# ---------------------------------------------------------------------------
async def dispatch(*, pool: Any, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    if name == "search_components":
        return await search_components(pool=pool, **arguments)
    if name == "build_bom":
        return await build_bom(pool=pool, **arguments)
    return {"error": f"Unknown tool: {name}"}
