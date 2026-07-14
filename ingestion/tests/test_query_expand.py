"""Pure-unit tests for resistor-value query expansion (`ingestion.query_expand`)."""
from ingestion.query_expand import (
    expand_query,
    _fmt_number,
    _resistor_synonyms,
    _is_value_like,
)


def test_fmt_number_integers_and_fractions():
    assert _fmt_number(10.0) == "10"
    assert _fmt_number(4.70) == "4.7"
    assert _fmt_number(1000.0) == "1000"


def test_resistor_synonyms_includes_prefixed_and_full_forms():
    forms = _resistor_synonyms("10", "k", None)
    assert "10k" in forms
    assert "10kΩ" in forms
    assert "10kohm" in forms
    # 10k == 10000 ohms full form
    assert "10000" in forms
    assert "10000ohm" in forms


def test_expand_query_empty():
    result = expand_query("   ")
    assert result.expanded_text == ""
    assert result.token_groups == []
    assert result.has_value_token is False


def test_expand_query_resistor_value_sets_flag_and_synonyms():
    result = expand_query("10k resistor")
    assert result.has_value_token is True
    # The expanded text carries synonym variants for embedding/trigram.
    assert "10000" in result.expanded_text
    # 'resistor' survives as its own strict-filter token group.
    assert any("resistor" in g for g in result.token_groups)


def test_expand_query_smd_package_code_kept_literal():
    # 0805 is a package code, not an ohm value → not expanded to synonyms.
    result = expand_query("10k 0805 resistor")
    assert ["0805"] in result.token_groups
    assert result.has_value_token is True  # the 10k still counts


def test_expand_query_bare_number_without_hint_not_a_value():
    # "220" with no resistor hint stays literal, no value flag.
    result = expand_query("220 module")
    assert result.has_value_token is False


def test_expand_query_bare_number_with_hint_is_value():
    result = expand_query("220 ohm resistor")
    assert result.has_value_token is True


def test_is_value_like():
    assert _is_value_like("10k") is True
    assert _is_value_like("resistor") is False
