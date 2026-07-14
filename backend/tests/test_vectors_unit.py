"""Pure-unit tests for the deterministic hash embedding + part-key builder
(`app.services.vectors`)."""
import math

from app.services.vectors import text_to_embedding, build_part_key
from app.schemas import AggregatedSearchItem


def _item(**kw) -> AggregatedSearchItem:
    base = dict(
        provider="digikey",
        title="Some Part",
        manufacturer=None,
        manufacturer_part_number=None,
        supplier_part_number=None,
        unit_price=None,
        price_currency=None,
        in_stock_quantity=None,
        datasheet_url=None,
        product_url=None,
    )
    base.update(kw)
    return AggregatedSearchItem(**base)


def test_embedding_has_expected_dimension():
    vec = text_to_embedding("ATmega328P microcontroller")
    assert len(vec) == 1536


def test_embedding_is_deterministic():
    a = text_to_embedding("10k resistor 0603")
    b = text_to_embedding("10k resistor 0603")
    assert a == b


def test_embedding_is_unit_normalized_when_nonempty():
    vec = text_to_embedding("capacitor 100nF")
    norm = math.sqrt(sum(v * v for v in vec))
    assert math.isclose(norm, 1.0, rel_tol=1e-9)


def test_embedding_differs_for_different_text():
    assert text_to_embedding("resistor") != text_to_embedding("capacitor")


def test_embedding_empty_and_noise_returns_zero_vector():
    # Only single-char / punctuation tokens are dropped → all-zero vector.
    zero = [0.0] * 1536
    assert text_to_embedding("") == zero
    assert text_to_embedding("- _ a b") == zero  # every token len <= 1


def test_build_part_key_prefers_supplier_part_number():
    item = _item(supplier_part_number="SPN1", manufacturer_part_number="MPN1")
    assert build_part_key(item) == "digikey:SPN1"


def test_build_part_key_falls_back_to_mpn():
    item = _item(supplier_part_number="  ", manufacturer_part_number="MPN1")
    assert build_part_key(item) == "digikey:MPN1"


def test_build_part_key_hashes_title_when_no_part_numbers():
    item = _item(title="Widget X")
    key = build_part_key(item)
    assert key.startswith("digikey:")
    # Deterministic 20-char hex hash tail.
    assert len(key.split(":", 1)[1]) == 20
    assert build_part_key(_item(title="Widget X")) == key
