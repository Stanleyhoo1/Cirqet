"""Pure-unit tests for datasheet text parsing (`app.services.datasheet`).

The `_extract_text` PDF step is bypassed (it needs pypdf + a real PDF); every
other helper works on plain text and is exercised directly, plus `parse_datasheet`
end-to-end with `_extract_text` monkeypatched to return sample text."""
from app.services import datasheet as ds


SAMPLE = (
    "ACME Widget Datasheet\n"
    "Manufacturer: Texas Instruments (TI)\n"  # "(" stops the marker regex cleanly
    "Part Number: LM358N\n"
    "The LM358 is a dual operational amplifier suitable for many applications "
    "including active filters and general signal conditioning.\n"
    "Supply voltage: 3 to 32 V. Maximum current: 50 mA. "
    "Operating temperature: -40 to 85 C. Maximum frequency: 1 MHz. 8-pin package. "
    "Interfaces: supports I2C and SPI and UART.\n"
    "Absolute Maximum Ratings\n"
    "Supply Voltage: 32 V  Input Voltage: 30 V  Storage Temperature: -65 to 150 C\n"
    "Pin Configuration\n"
)


def test_looks_like_pdf():
    assert ds.looks_like_pdf(b"%PDF-1.7\n...") is True
    assert ds.looks_like_pdf(b"   %PDF-1.4") is True  # leading whitespace tolerated
    assert ds.looks_like_pdf(b"<html>") is False


def test_compact_whitespace():
    assert ds._compact_whitespace("a\n\n b   c\t d ") == "a b c d"


def test_extract_part_number():
    assert ds._extract_part_number("Part Number: LM358N rest") == "LM358N"


def test_extract_manufacturer_marker():
    assert ds._extract_manufacturer("Manufacturer: Analog Devices Inc") == "Analog Devices Inc"


def test_extract_manufacturer_known_name_fallback():
    assert ds._extract_manufacturer("built by texas instruments team") == "Texas Instruments"


def test_extract_manufacturer_none():
    assert ds._extract_manufacturer("no vendor mentioned here") is None


def test_find_interfaces_dedup_order():
    assert ds._find_interfaces("uses SPI and I2C and CAN") == "I2C, SPI, CAN"


def test_find_interfaces_none():
    assert ds._find_interfaces("plain analog device") is None


def test_extract_summary_first_sentence():
    text = "This is a reasonably long descriptive sentence about the device operation. More."
    assert ds._extract_summary(text).endswith("operation.")


def test_drop_empty():
    assert ds._drop_empty({"a": "1", "b": None, "c": ""}) == {"a": "1"}


def test_extract_section_metrics():
    metrics = ds._extract_section_metrics(
        SAMPLE, ["absolute maximum ratings"]
    )
    assert metrics  # found the section and pulled name→value pairs
    # keys are lowercased/whitespace-compacted
    assert all(k == k.lower() for k in metrics)


def test_parse_datasheet_end_to_end(monkeypatch):
    monkeypatch.setattr(ds, "_extract_text", lambda _b: SAMPLE)
    result = ds.parse_datasheet(b"ignored")
    assert result["part_number"] == "LM358N"
    assert result["manufacturer"] == "Texas Instruments"
    assert result["summary"]
    assert "I2C" in result["key_specs"]["interfaces"]
    assert result["text_length"] > 0
    # key_specs never carries None values (dropped by _drop_empty).
    assert all(v is not None for v in result["key_specs"].values())
