"""Pure-unit tests for chat-tool helper functions (`app.services.chat_tools`).
No LLM / DB — just the deterministic transforms."""
import pytest

from app.services import chat_tools as ct


# ----- keyword fallback + brand expansion -----------------------------------
def test_fallback_keywords_drops_stopwords_and_short_tokens():
    kws = ct._fallback_keywords("I need to find a 10k resistor for my board")
    assert "10k" in kws
    assert "resistor" in kws
    assert "board" in kws
    assert "i" not in kws and "a" not in kws and "find" not in kws


def test_fallback_keywords_dedups_and_caps_at_8():
    kws = ct._fallback_keywords(" ".join(f"tok{i}" for i in range(20)))
    assert len(kws) <= 8
    assert len(kws) == len(set(kws))


def test_maybe_brand_expand_adds_flagship_tokens():
    out = ct._maybe_brand_expand("arduino giga", ["arduino", "giga"])
    assert "r1" in out and "wifi" in out and "board" in out


def test_maybe_brand_expand_preserves_extra_tokens():
    out = ct._maybe_brand_expand("esp32", ["esp32", "8mb"])
    assert "8mb" in out  # LLM extras survive the merge
    assert "wroom" in out


def test_maybe_brand_expand_noop_for_unknown_query():
    assert ct._maybe_brand_expand("random query", ["a", "b"]) == ["a", "b"]


# ----- price coercion --------------------------------------------------------
from decimal import Decimal


@pytest.mark.parametrize("v,expected", [(None, None), ("1.5", 1.5), (2, 2.0), (Decimal("3.25"), 3.25), ("junk", None)])
def test_price_to_float(v, expected):
    assert ct._price_to_float(v) == expected


# ----- best-listing selection ------------------------------------------------
def test_best_listing_none_for_empty():
    assert ct._best_listing([]) is None


def test_best_listing_prefers_cheapest_in_stock():
    listings = [
        {"supplier": "a", "unit_price": 0.5, "stock_qty": 0},   # cheap, no stock
        {"supplier": "b", "unit_price": 2.0, "stock_qty": 10},  # in stock
        {"supplier": "c", "unit_price": 1.0, "stock_qty": 5},   # cheaper in-stock
    ]
    best = ct._best_listing(listings)
    assert best["supplier"] == "c"
    assert best["price"] == 1.0


def test_best_listing_falls_back_to_cheapest_when_none_in_stock():
    listings = [
        {"supplier": "a", "unit_price": 3.0, "stock_qty": 0},
        {"supplier": "b", "unit_price": 1.0, "stock_qty": 0},
    ]
    assert ct._best_listing(listings)["supplier"] == "b"


# ----- row trimming ----------------------------------------------------------
def test_trim_search_row_shape_and_truncation():
    row = {
        "id": "1",
        "mpn": "X",
        "manufacturer": "M",
        "category": "cat",
        "description": "d" * 400,
        "listings": [{"supplier": "s", "unit_price": 1.0, "stock_qty": 3}] * 8,
    }
    out = ct._trim_search_row(row)
    assert len(out["description"]) == 280  # truncated
    assert out["best"] is not None
    assert len(out["listings"]) == 5  # listing_limit default
    assert out["specs"] == {}


# ----- normalization ---------------------------------------------------------
def test_norm_collapses_and_lowercases():
    assert ct._norm("  Hello   World ") == "hello world"


def test_norm_non_string_is_empty():
    assert ct._norm(None) == ""
    assert ct._norm(123) == ""


# ----- role merge ------------------------------------------------------------
def test_merge_role_joins_distinct():
    assert ct._merge_role("Left wheel", "Right wheel") == "Left wheel / Right wheel"


def test_merge_role_dedups_case_insensitive():
    assert ct._merge_role("Motor", "motor") == "Motor"


def test_merge_role_handles_empty():
    assert ct._merge_role(None, "X") == "X"
    assert ct._merge_role("X", None) == "X"


def test_merge_role_caps_at_three():
    merged = ct._merge_role("A / B / C", "D")
    assert len(merged.split(" / ")) == 3


# ----- resolved dedupe -------------------------------------------------------
def test_dedup_resolved_merges_same_mpn():
    resolved = [
        {"type": "motor", "role": "Left", "quantity": 1, "match": {"mpn": "DCM-1"}, "reasoning": "drive"},
        {"type": "motor", "role": "Right", "quantity": 1, "match": {"mpn": "dcm-1"}},
    ]
    out = ct._dedup_resolved(resolved)
    assert len(out) == 1
    assert out[0]["quantity"] == 2
    assert "Left" in out[0]["role"] and "Right" in out[0]["role"]
    assert out[0]["reasoning"] == "drive"  # first reasoning kept


def test_dedup_resolved_merges_missing_slots():
    resolved = [
        {"type": "cap", "role": "decoupling", "quantity": 1},
        {"type": "cap", "role": "decoupling", "quantity": 2},
    ]
    out = ct._dedup_resolved(resolved)
    assert len(out) == 1
    assert out[0]["quantity"] == 3


def test_dedup_resolved_keeps_distinct_parts():
    resolved = [
        {"type": "motor", "role": "L", "quantity": 1, "match": {"mpn": "A"}},
        {"type": "mcu", "role": "brain", "quantity": 1, "match": {"mpn": "B"}},
    ]
    assert len(ct._dedup_resolved(resolved)) == 2


# ----- arg filtering ---------------------------------------------------------
def test_filter_args_drops_unknown_keys():
    args = {"query": "10k", "max_price": 1.0, "evil": "drop", "limit": 5}
    out = ct._filter_args("search_components", args)
    assert out == {"query": "10k", "max_price": 1.0, "limit": 5}


def test_filter_args_unknown_tool_returns_empty():
    assert ct._filter_args("nonexistent", {"a": 1}) == {}


def test_filter_args_non_dict_returns_empty():
    assert ct._filter_args("search_components", None) == {}


# ----- constraints formatting -----------------------------------------------
def test_format_constraints_omits_defaults_and_empties():
    out = ct._format_constraints(
        platform="ESP32", voltage=None, urgency="standard", budget=None,
        special_requirements=None,
    )
    assert "Platform: ESP32" in out
    assert "Urgency" not in out  # 'standard' is suppressed
    assert "Power source" not in out
