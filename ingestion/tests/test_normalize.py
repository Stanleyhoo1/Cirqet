"""Pure-unit tests for cross-supplier normalization keys (`ingestion.normalize`)."""
from ingestion.normalize import normalize_mpn, normalize_manufacturer


def test_normalize_mpn_strips_case_punct_whitespace():
    assert normalize_mpn(" ATmega328P-PU ") == "ATMEGA328PPU"
    assert normalize_mpn("rc0603fr-0710kl") == "RC0603FR0710KL"


def test_normalize_mpn_none_and_empty():
    assert normalize_mpn(None) == ""
    assert normalize_mpn("") == ""


def test_normalize_manufacturer_drops_legal_suffixes():
    assert normalize_manufacturer("Texas Instruments Inc.") == "TEXAS INSTRUMENTS"
    assert normalize_manufacturer("Analog Devices, Inc") == "ANALOG DEVICES"
    assert normalize_manufacturer("Some Company GmbH") == "SOME COMPANY"


def test_normalize_manufacturer_collapses_whitespace_and_case():
    assert normalize_manufacturer("  texas   instruments ") == "TEXAS INSTRUMENTS"


def test_normalize_manufacturer_equivalent_variants_collapse():
    a = normalize_manufacturer("Texas Instruments")
    b = normalize_manufacturer("TEXAS INSTRUMENTS INC.")
    c = normalize_manufacturer("Texas Instruments Incorporated")
    assert a == b == c


def test_normalize_manufacturer_none():
    assert normalize_manufacturer(None) == ""


def test_normalize_manufacturer_only_strips_one_trailing_suffix():
    # Suffixes are checked in list order and the loop breaks on the first
    # match: " LTD." is stripped before " CO., LTD." is ever considered, so
    # the trailing "Co." survives (as "CO" after punctuation removal).
    assert normalize_manufacturer("Shenzhen LCSC Co., Ltd.") == "SHENZHEN LCSC CO"
