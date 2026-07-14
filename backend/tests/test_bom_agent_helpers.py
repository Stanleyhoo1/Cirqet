"""Pure-unit tests for the BOM-agent helper functions (`app.services.bom_agent`).
These are the deterministic, no-LLM/no-DB pieces of the agentic sourcing loop."""
import pytest

from app.services import bom_agent as ba
from app.services.bom_agent import _SlotPlan, _SlotPick
from app.schemas import PartOption


def _plan(role, constraints=None, interfaces=None):
    return _SlotPlan(
        component_role=role,
        criticality_rank=1,
        constraints=constraints or [],
        interfaces=interfaces or [],
    )


# ----- role classification / sanitization -----------------------------------
@pytest.mark.parametrize("role", ["mounting bracket", "aluminum chassis", "M3 screw", "3d printed frame"])
def test_is_non_electronic_role_true(role):
    assert ba._is_non_electronic_role(role) is True


@pytest.mark.parametrize("role", ["main MCU", "TB6612 motor driver", "5V LDO regulator"])
def test_is_non_electronic_role_false(role):
    assert ba._is_non_electronic_role(role) is False


def test_sanitize_role_strips_trailing_hardware_tail():
    assert ba._sanitize_role("DC gear motor with mounting brackets") == "DC gear motor"


def test_sanitize_role_strips_parenthetical_hardware():
    assert ba._sanitize_role("DC motor (with bracket)") == "DC motor"


def test_sanitize_role_only_strips_connector_tails_not_bare_phrases():
    # _sanitize_role removes "… with/and/+ <hardware>" tails and parentheticals,
    # but leaves a bare hardware phrase untouched — the caller relies on
    # _is_non_electronic_role to drop those slots.
    assert ba._sanitize_role("mounting bracket") == "mounting bracket"
    assert ba._is_non_electronic_role("mounting bracket") is True


# ----- JSON extraction -------------------------------------------------------
def test_parse_json_plain():
    assert ba._parse_json('{"a": 1}') == {"a": 1}


def test_parse_json_strips_code_fence():
    assert ba._parse_json('```json\n{"a": 2}\n```') == {"a": 2}


def test_parse_json_invalid_raises():
    with pytest.raises(ValueError):
        ba._parse_json("not json")


# ----- row → PartOption ------------------------------------------------------
def test_row_to_part_option_maps_fields():
    row = {
        "supplier": "digikey",
        "description": "ATmega328P",
        "manufacturer": "Microchip",
        "mpn": "ATMEGA328P-PU",
        "supplier_pn": "150-ATMEGA328P",
        "unit_price": "1.95",
        "stock_qty": 100,
    }
    opt = ba._row_to_part_option(row)
    assert isinstance(opt, PartOption)
    assert opt.provider == "digikey"
    assert opt.manufacturer_part_number == "ATMEGA328P-PU"
    assert opt.unit_price == 1.95  # coerced from string
    assert opt.in_stock_quantity == 100
    assert opt.price_currency == "USD"


def test_row_to_part_option_null_price():
    opt = ba._row_to_part_option({"supplier": "lcsc", "unit_price": None})
    assert opt.unit_price is None


# ----- candidate dedupe ------------------------------------------------------
def test_dedupe_candidates_groups_by_mpn_manufacturer():
    rows = [
        {"mpn": "X1", "manufacturer": "M", "unit_price": 2.0, "stock_qty": 10},
        {"mpn": "X1", "manufacturer": "M", "unit_price": 1.0, "stock_qty": 10},  # cheaper
        {"mpn": "Y2", "manufacturer": "M", "unit_price": 5.0, "stock_qty": 3},
    ]
    out = ba._dedupe_candidates(rows)
    assert len(out) == 2
    x1 = next(r for r in out if r["mpn"] == "X1")
    assert x1["unit_price"] == 1.0  # cheapest representative chosen


def test_dedupe_prefers_in_stock_over_cheaper_out_of_stock():
    rows = [
        {"mpn": "X1", "manufacturer": "M", "unit_price": 0.5, "stock_qty": 0},  # cheap, no stock
        {"mpn": "X1", "manufacturer": "M", "unit_price": 2.0, "stock_qty": 50},  # in stock
    ]
    out = ba._dedupe_candidates(rows)
    assert len(out) == 1
    assert out[0]["stock_qty"] == 50


# ----- query normalization / widening ---------------------------------------
def test_normalize_search_query_battery_uses_voltage_hint():
    q = ba.normalize_search_query("main battery", ["7.4V pack"])
    assert "7.4V" in q
    assert "battery" in q.lower()


def test_normalize_search_query_motor_driver_family_names():
    q = ba.normalize_search_query("motor driver", [])
    assert "H-bridge" in q and "TB6612" in q


def test_normalize_search_query_default_role_plus_constraints():
    q = ba.normalize_search_query("temperature sensor", ["I2C", "3.3V", "extra", "ignored"])
    assert q.startswith("temperature sensor")
    assert "I2C" in q and "3.3V" in q
    assert "ignored" not in q  # only first two constraints folded in


def test_build_widened_query_maps_to_core_type():
    assert ba._build_widened_query(_plan("high-torque DC gear motor"), 1) == "DC motor"
    assert ba._build_widened_query(_plan("main MCU / microcontroller"), 1) == "microcontroller"


def test_build_widened_query_servo_beats_generic_motor():
    assert ba._build_widened_query(_plan("servo motor"), 1) == "servo motor"


def test_build_search_query_folds_prior_voltage_rail():
    plan = _plan("temperature sensor", ["I2C"])
    prior = _SlotPick(plan=_plan("MCU"), selected=None, selection_reason=None,
                      key_specs={"voltage_rails": ["3.3V"]})
    q = ba._build_search_query(plan, [prior])
    assert "3.3V" in q
    assert len(q) <= 160
