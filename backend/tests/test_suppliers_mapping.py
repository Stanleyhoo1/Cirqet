"""Pure-unit tests for the supplier → PartOption normalization layer
(`app.services.suppliers.item_value` / `row_to_part_option`)."""
import pytest

from app.services.suppliers import item_value, row_to_part_option
from app.schemas import PartOption


class _Row:
    """Attribute-style row (mirrors the ORM/object path in item_value)."""

    def __init__(self, **kw):
        self.__dict__.update(kw)


def test_item_value_dict_and_default():
    assert item_value({"a": 1}, "a") == 1
    assert item_value({"a": 1}, "missing") is None
    assert item_value({"a": 1}, "missing", "fallback") == "fallback"


def test_item_value_attribute_access():
    row = _Row(manufacturer="ACME")
    assert item_value(row, "manufacturer") == "ACME"
    assert item_value(row, "nope", 42) == 42


def test_row_to_part_option_digikey_maps_fields():
    row = {
        "description": "10k resistor",
        "manufacturer": "Yageo",
        "manufacturer_part_number": "RC0603FR-0710KL",
        "digikey_part_number": "311-10.0KHRCT-ND",
        "unit_price": 0.1,
        "min_order_qty": 1,
        "in_stock_quantity": 5000,
        "datasheet_url": "http://d/ds.pdf",
        "product_url": "http://d/p",
        "image_url": "http://d/i.png",
    }
    opt = row_to_part_option("digikey", row)
    assert isinstance(opt, PartOption)
    assert opt.provider == "digikey"
    assert opt.title == "10k resistor"
    assert opt.manufacturer == "Yageo"
    assert opt.supplier_part_number == "311-10.0KHRCT-ND"
    assert opt.price_currency == "USD"
    assert opt.in_stock_quantity == 5000


def test_row_to_part_option_mouser_uses_row_currency():
    opt = row_to_part_option(
        "mouser",
        {"description": "cap", "mouser_part_number": "M1", "price_currency": "EUR"},
    )
    assert opt.provider == "mouser"
    assert opt.supplier_part_number == "M1"
    assert opt.price_currency == "EUR"


def test_row_to_part_option_element14_field_names():
    opt = row_to_part_option(
        "element14",
        {
            "product_name": "MCU",
            "manufacturer_name": "Microchip",
            "farnell_part_number": "F123",
            "manufacturer_part_number": "ATMEGA328P",
        },
    )
    assert opt.title == "MCU"
    assert opt.manufacturer == "Microchip"
    assert opt.supplier_part_number == "F123"
    assert opt.price_currency is None


def test_row_to_part_option_adafruit_stringifies_product_id_and_no_manufacturer():
    opt = row_to_part_option(
        "adafruit",
        {"product_name": "Feather", "product_id": 3405, "product_image": "http://a/i"},
    )
    assert opt.manufacturer is None
    assert opt.supplier_part_number == "3405"  # stringified
    assert opt.image_url == "http://a/i"
    assert opt.min_order_qty is None


def test_row_to_part_option_adafruit_null_product_id():
    opt = row_to_part_option("adafruit", {"product_name": "x", "product_id": None})
    assert opt.supplier_part_number is None


@pytest.mark.parametrize("provider,pn_key", [("lcsc", "lcsc_part_number"), ("tme", "tme_part_number")])
def test_row_to_part_option_lcsc_tme(provider, pn_key):
    opt = row_to_part_option(provider, {"description": "d", pn_key: "PN9"})
    assert opt.provider == provider
    assert opt.supplier_part_number == "PN9"
    assert opt.price_currency == "USD"


def test_row_to_part_option_unknown_provider_raises():
    with pytest.raises(ValueError, match="Unknown provider"):
        row_to_part_option("sparkfun", {})
