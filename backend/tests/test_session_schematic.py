"""Unit tests for the server-side BOM derivation that feeds the per-session
schematic endpoint (POST /chat/sessions/{id}/schematic). The endpoint itself is
DB-backed (no DB fixtures in this suite), but the derivation from a stored
find_parts `build` into `bom_items` is pure — and the part most likely to drift
from the Builder's client-side mapping — so it's locked down here."""
from app.routes.chat import _bom_items_from_find_parts


def test_derives_bom_from_selected_mpn():
    build = [
        {
            "component_type": "microcontroller",
            "role": "MCU",
            "selected": {
                "manufacturer": "Microchip",
                "manufacturer_part_number": "ATmega328P-PU",
                "supplier_part_number": "1234",
            },
        }
    ]
    items = _bom_items_from_find_parts(build)
    assert items == [
        {
            "id": "0",
            "mpn": "ATmega328P-PU",
            "manufacturer": "Microchip",
            "role": "MCU",
            "category": "microcontroller",
        }
    ]


def test_falls_back_to_supplier_pn_then_component_type():
    build = [
        # no MPN → supplier PN
        {"component_type": "resistor", "selected": {"supplier_part_number": "RC0805"}},
        # no selected at all → component_type, role defaults to component_type
        {"component_type": "capacitor", "selected": None},
    ]
    items = _bom_items_from_find_parts(build)
    assert items[0]["mpn"] == "RC0805"
    assert items[0]["role"] == "resistor"  # role falls back to component_type
    assert items[1]["mpn"] == "capacitor"
    assert items[1]["manufacturer"] == ""


def test_skips_malformed_and_unnamed_slots():
    build = [
        "not a dict",
        {"selected": {}},  # no component_type and no part numbers → no usable mpn
        {"component_type": "diode", "selected": {"manufacturer_part_number": "1N4148"}},
    ]
    items = _bom_items_from_find_parts(build)
    assert len(items) == 1
    assert items[0]["mpn"] == "1N4148"
    # id reflects the original slot index, not the filtered position.
    assert items[0]["id"] == "2"


def test_empty_build_yields_no_items():
    assert _bom_items_from_find_parts([]) == []
