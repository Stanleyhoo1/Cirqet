"""
Verification that the BOM is a complete function of the POST-completion netlist.

Completion synthesizes nodes (a relay's MOSFET driver, gate resistors, coil
flyback, decoupling caps). The derived BOM must carry a sourcing slot for each
of them, with the electrical constraints implied by their wiring, while
non-electrical and virtual-symbol nodes produce no slots. assert_bom_covers_netlist
guards the invariant so a future rule that adds a node without a slot fails loudly.
"""
import pytest

from app.services.schematic_completions import complete_schematic
from app.services.bom_derivation import (
    is_sourceable_node,
    derive_bom_from_netlist,
    assert_bom_covers_netlist,
)


def _gpio_relay_load():
    """A 3.3V GPIO switching a 5V pump through a hybrid relay.

    Completion must synthesize a discrete driver (logic-level MOSFET + gate
    resistors + coil flyback) and decoupling caps. Also includes a non-electrical
    node (tubing) and a virtual ground symbol that must NOT become BOM slots.
    """
    return {
        "nodes": [
            {"id": "U1", "label": "ATmega328P", "type": "microcontroller", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "PD3", "label": "PD3", "type": "digital_out", "side": "right"},
            ]},
            {"id": "K1", "label": "G5Q-14 Relay", "type": "relay", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "IN", "label": "IN", "type": "digital_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "COM", "label": "COM", "type": "other", "side": "right"},
                {"id": "NO", "label": "NO", "type": "other", "side": "right"},
            ]},
            {"id": "M1", "label": "5V Submersible Water Pump", "type": "motor", "pins": [
                {"id": "P", "label": "+", "type": "power_in", "side": "left"},
                {"id": "N", "label": "-", "type": "ground", "side": "left"},
            ]},
            {"id": "D1", "label": "1N5819 Pump Flyback Diode", "type": "diode", "pins": [
                {"id": "A", "label": "Anode", "type": "other", "side": "left"},
                {"id": "K", "label": "Cathode", "type": "other", "side": "right"},
            ]},
            {"id": "J1", "label": "Barrel Jack", "type": "connector", "pins": [
                {"id": "POS", "label": "5V", "type": "power_out", "side": "top"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
            ]},
            # Non-electrical: must NOT generate a slot.
            {"id": "T1", "label": "6mm Silicone Tubing", "type": "tubing", "pins": []},
            # Virtual symbol: renders but is not a part — no slot.
            {"id": "PWR1", "label": "5V", "type": "power_flag", "pins": [
                {"id": "1", "label": "5V", "type": "power_out", "side": "top"},
            ]},
        ],
        "nets": [
            {"id": "net_5v", "label": "5V", "type": "power", "connections": ["J1.POS", "K1.COM", "PWR1.1"]},
            {"id": "net_3v3", "label": "3.3V", "type": "power", "connections": ["U1.VCC"]},
            {"id": "net_gnd", "label": "GND", "type": "ground", "connections": ["U1.GND", "K1.GND", "M1.N", "J1.GND", "D1.A"]},
            {"id": "net_relay_ctrl", "label": "RELAY_CTRL", "type": "signal", "connections": ["U1.PD3", "K1.IN"]},
            {"id": "net_pump_sw", "label": "PUMP+", "type": "signal", "connections": ["K1.NO", "M1.P", "D1.K"]},
        ],
        "warnings": [],
    }


def _synth_ids(before_ids, nodes):
    return {n["id"] for n in nodes} - before_ids


# ─────────────────────────────────────────────────────────────────────────────

def test_every_synthesized_node_has_exactly_one_slot():
    netlist = _gpio_relay_load()
    before = {n["id"] for n in netlist["nodes"]}
    complete_schematic(netlist)
    slots = derive_bom_from_netlist(netlist)

    synth = _synth_ids(before, netlist["nodes"])
    assert synth, "fixture did not force any synthesis"
    slot_ids = [s["id"] for s in slots]
    for nid in synth:
        if not is_sourceable_node(next(n for n in netlist["nodes"] if n["id"] == nid)):
            continue
        assert slot_ids.count(nid) == 1, f"{nid} has {slot_ids.count(nid)} slots, want 1"

    # The driver + protection that completion added are present in the BOM.
    assert any(n.startswith("Q_RELAY") for n in slot_ids), "no driver slot in BOM"
    assert any(n.startswith("D_RELAY") for n in slot_ids), "no coil-flyback slot in BOM"


def test_slots_carry_role_query_and_constraints():
    netlist = _gpio_relay_load()
    complete_schematic(netlist)
    slots = {s["id"]: s for s in derive_bom_from_netlist(netlist)}

    for s in slots.values():
        assert s.get("role"), f"slot {s['id']} missing role"
        assert s.get("query"), f"slot {s['id']} missing query"
        assert isinstance(s.get("constraints"), dict)

    # Gate-driving MOSFET: threshold compatible with the 3.3V driving pin.
    q = next(s for k, s in slots.items() if k.startswith("Q_RELAY"))
    assert "3.3V" in str(q["constraints"].get("gate_logic_level")), q["constraints"]

    # Coil flyback: reverse voltage with margin above the 5V coil rail.
    d_coil = next(s for k, s in slots.items() if k.startswith("D_RELAY"))
    rv = d_coil["constraints"].get("reverse_voltage_min")
    assert rv and _volts(rv) >= 5.0, f"coil flyback reverse voltage too low: {rv}"

    # Pump flyback: reverse voltage derived from the switched 5V load supply.
    d_pump = slots["D1"]
    assert d_pump["constraints"].get("function") == "flyback"
    assert _volts(d_pump["constraints"].get("reverse_voltage_min")) >= 5.0

    # Series / pull resistors carry their value.
    r_gate = next(s for k, s in slots.items() if k.startswith("R_RELAY") and not k.startswith("R_RELAY_PD"))
    assert r_gate["constraints"].get("resistance") == "100ohm", r_gate["constraints"]
    r_pd = next(s for k, s in slots.items() if k.startswith("R_RELAY_PD"))
    assert r_pd["constraints"].get("resistance") == "100kohm", r_pd["constraints"]

    # Decoupling cap value.
    c = next(s for k, s in slots.items() if k.startswith("C_DECOUP"))
    assert c["constraints"].get("capacitance") == "100nF", c["constraints"]


def test_non_electrical_and_virtual_nodes_produce_no_slots():
    netlist = _gpio_relay_load()
    complete_schematic(netlist)
    slot_ids = {s["id"] for s in derive_bom_from_netlist(netlist)}
    assert "T1" not in slot_ids, "non-electrical tubing got a BOM slot"
    assert "PWR1" not in slot_ids, "virtual power symbol got a BOM slot"
    assert not is_sourceable_node({"id": "T1", "label": "6mm Silicone Tubing", "type": "tubing"})
    assert not is_sourceable_node({"id": "PWR1", "label": "5V", "type": "power_flag"})


def test_slot_set_equals_sourceable_node_set():
    netlist = _gpio_relay_load()
    complete_schematic(netlist)
    slots = derive_bom_from_netlist(netlist)
    # Must not raise.
    assert_bom_covers_netlist(netlist, slots)

    sourceable = {n["id"] for n in netlist["nodes"] if is_sourceable_node(n)}
    assert {s["id"] for s in slots} == sourceable


def test_assertion_fails_loudly_on_uncovered_node():
    netlist = _gpio_relay_load()
    complete_schematic(netlist)
    slots = derive_bom_from_netlist(netlist)
    # Simulate a future rule adding a node without a slot.
    netlist["nodes"].append({"id": "Q_NEW", "label": "Extra MOSFET", "type": "mosfet_n", "pins": []})
    with pytest.raises(Exception):
        assert_bom_covers_netlist(netlist, slots)


def test_compat_inputs_no_longer_miss_driver_or_protection():
    """Structural stand-in for the compatibility checker: the BOM it would run on
    now contains the driver and protection parts, so it cannot report them as
    missing for parts that already exist in the netlist."""
    netlist = _gpio_relay_load()
    complete_schematic(netlist)
    slots = derive_bom_from_netlist(netlist)
    categories = {s["category"] for s in slots}
    assert "mosfet" in categories or "transistor" in categories, "no driver in BOM"
    assert any(s["constraints"].get("function") == "flyback" for s in slots), "no protection in BOM"


# helper
def _volts(s):
    import re
    if not s:
        return -1.0
    m = re.search(r"([\d.]+)", str(s))
    return float(m.group(1)) if m else -1.0
