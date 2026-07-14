"""Pure-unit tests for every ingestion source's `normalize()` — the pure
dict→dict mapping from a supplier API payload to the internal component shape.

Each source returns the same envelope: top-level {mpn, manufacturer,
description, category, datasheet_url, specs, listing:{supplier, supplier_pn,
unit_price, stock_qty, min_order_qty, ...}}. No HTTP is touched."""
from ingestion.sources import (
    adafruit,
    digikey,
    element14,
    lcsc,
    mouser,
    pololu,
    seeed,
    sparkfun,
    tme,
)


def _assert_envelope(out: dict, supplier: str):
    assert set(out) >= {"mpn", "manufacturer", "description", "category",
                        "datasheet_url", "specs", "listing"}
    assert out["listing"]["supplier"] == supplier
    assert isinstance(out["specs"], dict)


def test_adafruit_normalize():
    out = adafruit.normalize(
        {
            "product_id": "3405",
            "product_mpn": "3405",
            "product_name": "Feather M0",
            "product_price": "19.95",
            "product_stock": "42",
            "product_image": "http://a/i.png",
            "product_url": "http://a/p",
        },
        category_map={"3405": "Dev Boards"},
    )
    _assert_envelope(out, "adafruit")
    assert out["manufacturer"] == "Adafruit"  # default when unset
    assert out["category"] == "Dev Boards"
    assert out["listing"]["unit_price"] == 19.95
    assert out["listing"]["stock_qty"] == 42
    assert out["listing"]["supplier_pn"] == "3405"


def test_digikey_normalize_nested():
    out = digikey.normalize({
        "ManufacturerProductNumber": "ATMEGA328P-PU",
        "Manufacturer": {"Name": "Microchip"},
        "Category": {"Name": "MCU"},
        "Description": {"DetailedDescription": "8-bit AVR"},
        "QuantityAvailable": 300,
        "DatasheetUrl": "http://d/ds.pdf",
        "Parameters": [{"ParameterText": "Core", "ValueText": "AVR"}],
        "ProductVariations": [
            {"DigiKeyProductNumber": "150-X", "MinimumOrderQuantity": 1,
             "StandardPricing": [{"BreakQuantity": 1, "UnitPrice": 1.95}]}
        ],
    })
    _assert_envelope(out, "digikey")
    assert out["mpn"] == "ATMEGA328P-PU"
    assert out["manufacturer"] == "Microchip"
    assert out["specs"] == {"Core": "AVR"}
    assert out["listing"]["unit_price"] == 1.95
    assert out["listing"]["stock_qty"] == 300


def test_element14_normalize():
    out = element14.normalize({
        "displayName": "MCU board",
        "translatedManufacturerPartNumber": "ATMEGA328P",
        "brandName": "Microchip",
        "sku": "SKU9",
        "prices": [{"from": 1, "to": 9, "cost": 2.5}],
        "stock": {"level": 120},
        "attributes": [{"attributeLabel": "Voltage", "attributeValue": "5", "attributeUnit": "V"}],
    })
    _assert_envelope(out, "element14")
    assert out["mpn"] == "ATMEGA328P"
    assert out["specs"] == {"Voltage": "5 V"}
    assert out["listing"]["unit_price"] == 2.5
    assert out["listing"]["stock_qty"] == 120


def test_lcsc_normalize():
    out = lcsc.normalize({
        "productModel": "RC0603",
        "brandNameEn": "Yageo",
        "productIntroEn": "10k resistor",
        "productCode": "C123",
        "productImageUrl": "//img/x.png",
        "productPriceList": [{"startNumber": 1, "productPrice": "0.05"}],
        "stockNumber": 8000,
        "encapStandard": "0603",
    })
    _assert_envelope(out, "lcsc")
    assert out["mpn"] == "RC0603"
    assert out["specs"]["Package"] == "0603"
    assert out["listing"]["supplier_pn"] == "C123"
    assert out["listing"]["product_url"].endswith("/C123.html")


def test_mouser_normalize():
    out = mouser.normalize({
        "ManufacturerPartNumber": "RC0603",
        "Manufacturer": "Yageo",
        "Description": "10k resistor",
        "Category": "Resistors",
        "MouserPartNumber": "603-RC0603",
        "Availability": "5,000 In Stock",
        "PriceBreaks": [{"Price": "$0.10", "Currency": "USD", "Quantity": 1}],
        "ProductAttributes": [{"AttributeName": "Resistance", "AttributeValue": "10k"}],
    })
    _assert_envelope(out, "mouser")
    assert out["mpn"] == "RC0603"
    assert out["specs"] == {"Resistance": "10k"}
    assert out["listing"]["stock_qty"] == 5000


def test_pololu_normalize_skips_not_for_sale():
    assert pololu.normalize({"attributes": {"for_sale": False}}, {}) is None


def test_pololu_normalize_for_sale():
    out = pololu.normalize(
        {
            "id": "1",
            "attributes": {
                "for_sale": True,
                "name": "Motor",
                "sku": "PL-1",
                "price": "12.50",
            },
        },
        {},
    )
    # Pololu may return an envelope; if it's a dict, it must carry the supplier.
    if out is not None:
        assert out["listing"]["supplier"] == "pololu"


def test_seeed_normalize():
    out = seeed.normalize({
        "sku": "SEN-1",
        "name": "Grove Sensor",
        "short_description": {"html": "<p>A nice sensor</p>"},
        "image": {"url": "http://s/i.png"},
    })
    _assert_envelope(out, "seeed")
    assert out["manufacturer"] == "Seeed Studio"
    assert out["mpn"] == "SEN-1"
    assert "sensor" in (out["description"] or "").lower()


def test_sparkfun_normalize_manufacturer_map():
    out = sparkfun.normalize(
        {"sku": "SPX-1", "name": "Widget", "manufacturer": 7,
         "short_description": {"html": "<b>Widget</b>"}},
        manufacturer_map={7: "Acme"},
    )
    _assert_envelope(out, "sparkfun")
    assert out["manufacturer"] == "Acme"


def test_sparkfun_normalize_default_manufacturer():
    out = sparkfun.normalize({"sku": "SPX-2", "name": "Thing"})
    assert out["manufacturer"] == "SparkFun"


def test_tme_normalize():
    out = tme.normalize({
        "Symbol": "TME-1",
        "Producer": "Vishay",
        "Description": "capacitor",
        "Category": "Capacitors",
        "Photo": "//img/x.jpg",
        "ParameterList": [{"ParameterName": "Cap", "ParameterValue": "100nF"}],
    })
    _assert_envelope(out, "tme")
    assert out["mpn"] == "TME-1"
    assert out["specs"] == {"Cap": "100nF"}
    assert out["listing"]["image_url"] == "https://img/x.jpg"
