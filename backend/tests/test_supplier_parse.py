"""Pure-unit tests for each supplier client's response-parsing layer.

These exercise the deterministic `_normalize` / `_parse_price` / `_parse_stock`
methods with synthetic API payloads — no HTTP, no credentials. The clients read
env only in `__init__`; the parse methods are (mostly) static and pure."""
from app.services.suppliers.mouser import MouserClient
from app.services.suppliers.digikey import DigiKeyClient
from app.services.suppliers.adafruit import AdafruitClient
from app.services.suppliers.lcsc import LCSCClient
from app.services.suppliers.element14 import Element14Client
from app.services.suppliers.tme import TMEClient
from app.services.suppliers.rs_components import RSComponentsClient


# ----- Mouser ----------------------------------------------------------------
def test_mouser_normalize():
    part = {
        "ManufacturerPartNumber": "RC0603FR-0710KL",
        "MouserPartNumber": "603-RC0603FR",
        "Manufacturer": "Yageo",
        "Description": "10k 0603 resistor",
        "Availability": "5,000 In Stock",
        "PriceBreaks": [{"Price": "$0.10", "Currency": "USD", "Quantity": 1}],
        "DataSheetUrl": "http://d/ds.pdf",
        "ProductDetailUrl": "http://d/p",
    }
    out = MouserClient()._normalize(part)
    assert out["manufacturer_part_number"] == "RC0603FR-0710KL"
    assert out["in_stock_quantity"] == 5000
    assert out["unit_price"] == 0.10
    assert out["price_currency"] == "USD"


def test_mouser_parse_stock_variants():
    assert MouserClient._parse_stock("1,234 In Stock") == 1234
    assert MouserClient._parse_stock(None) is None
    assert MouserClient._parse_stock("Call for availability") is None


def test_mouser_parse_price_rejects_sub_cent_and_missing():
    assert MouserClient._parse_price({"PriceBreaks": []}) == (None, None, 1)
    price, cur, moq = MouserClient._parse_price(
        {"PriceBreaks": [{"Price": "$0.001", "Currency": "USD", "Quantity": 10}]}
    )
    assert price is None  # below the 0.01 floor
    assert moq == 10


# ----- DigiKey ---------------------------------------------------------------
def test_digikey_normalize_nested_shapes():
    product = {
        "Description": {"ProductDescription": "ATmega328P"},
        "Manufacturer": {"Name": "Microchip"},
        "ManufacturerProductNumber": "ATMEGA328P-PU",
        "ProductVariations": [
            {
                "DigiKeyProductNumber": "150-ATMEGA328P",
                "MinimumOrderQuantity": 1,
                "StandardPricing": [{"BreakQuantity": 1, "UnitPrice": 1.95}],
            }
        ],
        "QuantityAvailable": 300,
        "DatasheetUrl": "http://d/ds.pdf",
    }
    out = DigiKeyClient._normalize_product(product)
    assert out["manufacturer"] == "Microchip"
    assert out["manufacturer_part_number"] == "ATMEGA328P-PU"
    assert out["digikey_part_number"] == "150-ATMEGA328P"
    assert out["description"] == "ATmega328P"
    assert out["unit_price"] == 1.95
    assert out["in_stock_quantity"] == 300


def test_digikey_parse_price_picks_break_at_or_below_moq():
    product = {
        "ProductVariations": [
            {"StandardPricing": [
                {"BreakQuantity": 1, "UnitPrice": 2.0},
                {"BreakQuantity": 10, "UnitPrice": 1.0},
            ]}
        ]
    }
    assert DigiKeyClient._parse_price(product, moq=1) == 2.0
    assert DigiKeyClient._parse_price(product, moq=10) == 1.0


def test_digikey_parse_moq_defaults_to_one():
    assert DigiKeyClient._parse_moq({}) == 1
    assert DigiKeyClient._parse_moq({"MinimumOrderQuantity": 25}) == 25


def test_digikey_parse_stock_types():
    assert DigiKeyClient._parse_stock({"QuantityAvailable": 5}) == 5
    assert DigiKeyClient._parse_stock({"QuantityAvailable": 5.0}) == 5
    assert DigiKeyClient._parse_stock({}) is None


# ----- Adafruit --------------------------------------------------------------
def test_adafruit_normalize():
    out = AdafruitClient._normalize_product({
        "product_id": "3405",
        "product_name": "Feather M0",
        "product_mpn": "3405",
        "product_price": "19.95",
        "product_stock": "42",
        "product_url": "http://a/p",
        "product_image": "http://a/i",
    })
    assert out["product_id"] == 3405
    assert out["price"] == 19.95
    assert out["in_stock_quantity"] == 42


def test_adafruit_extract_datasheet_from_downloads():
    product = {"product_downloads": [{"url": "http://a/manual.pdf"}]}
    assert AdafruitClient._extract_datasheet_url(product) == "http://a/manual.pdf"


def test_adafruit_extract_datasheet_none():
    assert AdafruitClient._extract_datasheet_url({"product_downloads": []}) is None


# ----- LCSC ------------------------------------------------------------------
def test_lcsc_normalize_builds_product_url_and_protocol_relative_image():
    out = LCSCClient()._normalize({
        "productCode": "C123",
        "productModel": "RC0603",
        "brandNameEn": "Yageo",
        "productIntroEn": "10k resistor",
        "productImageUrl": "//img.lcsc.com/x.png",
        "productPriceList": [{"startNumber": 1, "productPrice": "0.05"}],
        "stockNumber": 8000,
        "pdfUrl": "http://l/ds.pdf",
    })
    assert out["lcsc_part_number"] == "C123"
    assert out["image_url"] == "https://img.lcsc.com/x.png"  # protocol prepended
    assert out["product_url"].endswith("/C123.html")  # synthesized from code
    assert out["unit_price"] == 0.05
    assert out["in_stock_quantity"] == 8000


def test_lcsc_parse_stock_from_string():
    assert LCSCClient._parse_stock({"stock": "1,024 pcs"}) == 1024
    assert LCSCClient._parse_stock({}) is None


# ----- Element14 -------------------------------------------------------------
def test_element14_normalize():
    out = Element14Client()._normalize_product({
        "displayName": "MCU",
        "translatedManufacturerPartNumber": "ATMEGA328P",
        "brandName": "Microchip",
        "sku": "SKU9",
        "prices": [{"from": 1, "to": 9, "cost": 2.5}],
        "stock": {"level": 120},
    })
    assert out["product_name"] == "MCU"
    assert out["manufacturer_part_number"] == "ATMEGA328P"
    assert out["farnell_part_number"] == "SKU9"
    assert out["unit_price"] == 2.5
    assert out["in_stock_quantity"] == 120


def test_element14_parse_stock_nested_and_flat():
    assert Element14Client._parse_stock({"stock": {"level": 50}}) == 50
    assert Element14Client._parse_stock({"inv": "2,000"}) == 2000
    assert Element14Client._parse_stock({}) is None


# ----- TME -------------------------------------------------------------------
def test_tme_normalize_merges_product_price_stock():
    out = TMEClient._normalize(
        {"Symbol": "TME-1", "Producer": "Vishay", "Description": "cap", "Photo": "//img/x.jpg"},
        {"PriceList": [{"Amount": 1, "PriceValue": "0.20"}]},
        {"Amount": "500"},
    )
    assert out["manufacturer_part_number"] == "TME-1"
    assert out["tme_part_number"] == "TME-1"
    assert out["unit_price"] == 0.20
    assert out["in_stock_quantity"] == 500
    assert out["image_url"] == "https://img/x.jpg"


# ----- RS Components ---------------------------------------------------------
def test_rs_extract_best_price_prefers_cheapest_and_converted():
    price, currency = RSComponentsClient._extract_best_price([
        {"convertedPrice": 3.0, "convertedCurrency": "USD"},
        {"convertedPrice": 1.5, "convertedCurrency": "USD"},
    ])
    assert price == 1.5
    assert currency == "USD"


def test_rs_extract_best_price_empty():
    assert RSComponentsClient._extract_best_price([]) == (None, None)


def test_rs_normalize_row():
    out = RSComponentsClient._normalize_row(
        {"name": "Resistor", "mpn": "RC0603", "manufacturer": {"name": "Yageo"},
         "octopartUrl": "http://rs/p"},
        seller_name="RS",
        offer={"sku": "RS123", "inventoryLevel": "250",
               "prices": [{"price": 0.9, "currency": "GBP"}]},
    )
    assert out["manufacturer_part_number"] == "RC0603"
    assert out["manufacturer_name"] == "Yageo"
    assert out["rs_part_number"] == "RS123"
    assert out["in_stock_quantity"] == 250
    assert out["unit_price"] == 0.9
