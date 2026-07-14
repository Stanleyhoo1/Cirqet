"""Pure-unit tests for embedding-text assembly (`ingestion.embed`).

Importing `embed` pulls in `config` + constructs an OpenAI client with a
placeholder key (see conftest) — no network happens at import or in these
tests, which only touch the pure text helpers."""
from ingestion.embed import build_embedding_text, _sanitize, _MAX_CHARS_PER_INPUT


def test_build_embedding_text_full_component():
    text = build_embedding_text({
        "manufacturer": "Microchip",
        "mpn": "ATMEGA328P-PU",
        "description": "8-bit AVR MCU",
        "specs": {"Flash": "32KB", "Package": "DIP-28"},
    })
    assert "Microchip ATMEGA328P-PU" in text
    assert "8-bit AVR MCU" in text
    assert "Flash: 32KB" in text
    assert "Package: DIP-28" in text


def test_build_embedding_text_minimal():
    text = build_embedding_text({"mpn": "X1"})
    assert text.strip() == "X1"


def test_build_embedding_text_empty_component():
    # No manufacturer/mpn/description/specs → empty-ish string, never raises.
    assert build_embedding_text({}) == ""


def test_build_embedding_text_truncates():
    text = build_embedding_text({"description": "d" * (_MAX_CHARS_PER_INPUT + 500)})
    assert len(text) <= _MAX_CHARS_PER_INPUT


def test_sanitize_strips_nul_and_whitespace():
    assert _sanitize("  hel\x00lo  ") == "hello"


def test_sanitize_empty_passthrough():
    assert _sanitize("") == ""
