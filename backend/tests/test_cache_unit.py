"""Pure-unit tests for the in-memory supplier-search cache
(`app.services.cache`). Injects a counting searcher to prove hit/miss/TTL
without any real supplier call."""
import pytest

from app.services import cache as cache_mod


@pytest.fixture(autouse=True)
def _clear_cache():
    cache_mod._search_cache.clear()
    yield
    cache_mod._search_cache.clear()


def _counting_searcher():
    calls = {"n": 0}

    def searcher(keywords, limit):
        calls["n"] += 1
        return [f"{keywords}:{limit}:{calls['n']}"]

    return searcher, calls


def test_normalize_keywords_collapses_whitespace_and_case():
    assert cache_mod._normalize_keywords("  10K   Resistor ") == "10k resistor"


def test_miss_then_hit_calls_searcher_once():
    searcher, calls = _counting_searcher()
    first = cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    second = cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    assert calls["n"] == 1  # second served from cache
    assert first == second


def test_normalized_key_shares_cache_entry():
    searcher, calls = _counting_searcher()
    cache_mod.cached_supplier_search("digikey", "10k Resistor", 5, searcher)
    cache_mod.cached_supplier_search("digikey", "  10k   resistor  ", 5, searcher)
    assert calls["n"] == 1  # same normalized key


def test_different_provider_or_limit_is_a_separate_entry():
    searcher, calls = _counting_searcher()
    cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    cache_mod.cached_supplier_search("mouser", "10k", 5, searcher)
    cache_mod.cached_supplier_search("digikey", "10k", 10, searcher)
    assert calls["n"] == 3


def test_expired_entry_triggers_refetch(monkeypatch):
    searcher, calls = _counting_searcher()
    t = {"now": 1000.0}
    monkeypatch.setattr(cache_mod.time, "time", lambda: t["now"])
    monkeypatch.setattr(cache_mod, "SEARCH_CACHE_TTL_SECONDS", 60)

    cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    t["now"] += 61  # past TTL
    cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    assert calls["n"] == 2


def test_returned_list_is_a_copy():
    searcher, _ = _counting_searcher()
    result = cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    result.append("mutation")
    # Cache copy is unaffected: a fresh hit returns the original single item.
    again = cache_mod.cached_supplier_search("digikey", "10k", 5, searcher)
    assert len(again) == 1
