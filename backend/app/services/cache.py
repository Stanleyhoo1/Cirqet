import time
from threading import Lock
from typing import Any, Callable

from app.config import SEARCH_CACHE_TTL_SECONDS

_search_cache: dict[tuple[str, str, int], tuple[float, list[Any]]] = {}
_search_cache_lock = Lock()


def _normalize_keywords(keywords: str) -> str:
    return " ".join(keywords.strip().lower().split())


def cached_supplier_search(
    provider: str,
    keywords: str,
    limit: int,
    searcher: Callable[[str, int], list[Any]],
) -> list[Any]:
    cache_key = (provider, _normalize_keywords(keywords), limit)

    with _search_cache_lock:
        entry = _search_cache.get(cache_key)
        if entry is not None:
            created_at, cached_results = entry
            if time.time() - created_at <= SEARCH_CACHE_TTL_SECONDS:
                return list(cached_results)
            del _search_cache[cache_key]

    results = searcher(keywords, limit)

    with _search_cache_lock:
        _search_cache[cache_key] = (time.time(), list(results))

    return list(results)
