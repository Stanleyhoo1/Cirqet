"""Pure-unit tests for the text-search helpers in `ingestion.db`.

`db` imports `config` (placeholder env from conftest) but these helpers never
touch the pool."""
from ingestion.db import (
    _sanitize,
    _tokenize_query,
    _build_strict_token_filters,
    _query_asks_for_accessory,
)


def test_sanitize_strips_nul_and_trims():
    assert _sanitize("  a\x00b ") == "ab"
    assert _sanitize("") == ""


def test_tokenize_query_drops_short_tokens_and_lowercases():
    assert _tokenize_query("Arduino Giga R1 a") == ["arduino", "giga", "r1"]


def test_tokenize_query_splits_on_punctuation():
    assert _tokenize_query("esp32-s3/wroom") == ["esp32", "s3", "wroom"]


def test_build_strict_token_filters_shape():
    params: list = []
    fragments = _build_strict_token_filters([["10k", "10000"], ["resistor"]], params)
    assert len(fragments) == 2
    # First group has two variants × three default columns → six ILIKE clauses.
    assert fragments[0].count("ILIKE") == 6
    assert fragments[1].count("ILIKE") == 3
    # Params are the %-wrapped variants, positionally referenced ($1..$3).
    assert params == ["%10k%", "%10000%", "%resistor%"]
    assert "$1" in fragments[0] and "$3" in fragments[1]


def test_build_strict_token_filters_skips_empty_group():
    params: list = []
    fragments = _build_strict_token_filters([[], ["x"]], params)
    assert len(fragments) == 1


def test_build_strict_token_filters_custom_columns():
    params: list = []
    fragments = _build_strict_token_filters([["x"]], params, columns=("c.mpn",))
    assert fragments[0].count("ILIKE") == 1


def test_query_asks_for_accessory_true_for_accessory_terms():
    assert _query_asks_for_accessory(["arduino", "shield"]) is True
    assert _query_asks_for_accessory(["breakout"]) is True
    assert _query_asks_for_accessory(["antenna"]) is True


def test_query_asks_for_accessory_false_for_standalone_parts():
    assert _query_asks_for_accessory(["resistor", "10k"]) is False
    assert _query_asks_for_accessory([]) is False
