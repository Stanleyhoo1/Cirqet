"""
Verification for the relay / switched-load / ADC-domain completion rules.

Builds a realistic "plant waterer" netlist as Claude tends to emit it — a
capacitive moisture sensor with an analog output, a G5Q-14 relay modeled as a
hybrid (module VCC/IN/GND pins *and* COM/NO contacts), a 5V pump, and a
mis-wired flyback diode — then runs it through complete_schematic +
validate_netlist and asserts every rule held.
"""
import pytest

from app.services.claude import validate_netlist
from app.services.schematic_completions import (
    bind_adc_sensor_supply_to_3v3,
    resolve_relay_to_discrete,
    add_relay_driver,
    fix_flyback_diode_nets,
    complete_schematic,
)


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _node_ids(nodes):
    return {n["id"] for n in nodes}


def _node(nodes, node_id):
    return next((n for n in nodes if n["id"] == node_id), None)


def _pin_ids(node):
    return {p["id"] for p in node.get("pins", [])}


def _net_conns(nets, net_id):
    for net in nets:
        if net["id"] == net_id:
            return set(net.get("connections") or [])
    return set()


def _net_of(nets, conn):
    for net in nets:
        if conn in (net.get("connections") or []):
            return net["id"]
    return None


def _dangling_refs(netlist):
    """Every 'node.pin' connection must reference a pin that still exists."""
    pins = {n["id"]: _pin_ids(n) for n in netlist["nodes"]}
    bad = []
    for net in netlist["nets"]:
        for conn in net.get("connections") or []:
            node_id, _, pin_id = conn.partition(".")
            if node_id not in pins or pin_id not in pins[node_id]:
                bad.append(conn)
    return bad


# ─────────────────────────────────────────────────────────────────────────────
# Fixtures
# ─────────────────────────────────────────────────────────────────────────────

def _plant_waterer_hybrid():
    """High-side switched 5V pump via a hybrid-modeled G5Q-14 relay.

    Intentional defects this exercise must repair:
      * U2 moisture sensor VCC sits on the 5V rail; its AOUT drives an ADC pin,
        so VCC must move to 3.3V (RP2040/ATmega ADC pins are not 5V tolerant).
      * K1 is a hybrid: module pins VCC/IN/GND AND contacts COM/NO. It must
        collapse to a discrete coil + contacts with a MOSFET driver + flyback.
      * K1.VCC is wired to the 12V VIN net — the 5V coil must end up on 5V.
      * D1 (the pump's flyback) sits on two unrelated nets and must be rerouted
        across the pump's own two terminals.
    """
    return {
        "nodes": [
            {"id": "U1", "label": "ATmega328P", "type": "microcontroller", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "ADC0", "label": "PC0/ADC0", "type": "analog_in", "side": "right"},
                {"id": "PD3", "label": "PD3", "type": "digital_out", "side": "right"},
            ]},
            {"id": "U2", "label": "Capacitive Soil Moisture Sensor", "type": "sensor", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "AOUT", "label": "AOUT", "type": "analog_out", "side": "right"},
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
            {"id": "D1", "label": "1N4007 Flyback Diode", "type": "diode", "pins": [
                {"id": "A", "label": "Anode", "type": "other", "side": "left"},
                {"id": "K", "label": "Cathode", "type": "other", "side": "right"},
            ]},
            {"id": "J1", "label": "12V Barrel Jack", "type": "connector", "pins": [
                {"id": "VIN", "label": "VIN", "type": "power_out", "side": "top"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
            ]},
        ],
        "nets": [
            {"id": "net_vin", "label": "VIN", "type": "power", "connections": ["J1.VIN", "K1.VCC"]},
            {"id": "net_5v", "label": "5V", "type": "power", "connections": ["K1.COM", "U2.VCC"]},
            {"id": "net_3v3", "label": "3.3V", "type": "power", "connections": ["U1.VCC"]},
            {"id": "net_gnd", "label": "GND", "type": "ground",
             "connections": ["U1.GND", "U2.GND", "K1.GND", "M1.N", "J1.GND"]},
            {"id": "net_adc", "label": "MOISTURE_AOUT", "type": "signal", "connections": ["U1.ADC0", "U2.AOUT"]},
            {"id": "net_relay_ctrl", "label": "RELAY_CTRL", "type": "signal", "connections": ["U1.PD3", "K1.IN"]},
            {"id": "net_pump_sw", "label": "PUMP+", "type": "signal", "connections": ["K1.NO", "M1.P"]},
            # D1 mis-wired onto two unrelated, otherwise-empty nets:
            {"id": "net_d1_bad_a", "label": "STRAY_A", "type": "signal", "connections": ["D1.A"]},
            {"id": "net_d1_bad_k", "label": "STRAY_K", "type": "signal", "connections": ["D1.K"]},
        ],
        "warnings": [],
    }


def _low_side_relay():
    """Low-side switch: 5V -> pump+, pump- -> COM, NO -> GND. Already discrete.

    Confirms validate_switched_loads accepts a closed loop where COM is NOT on
    the supply (the supply feeds the load directly). Pinning COM to the supply
    role would false-error here.
    """
    return {
        "nodes": [
            {"id": "U1", "label": "ATmega328P", "type": "microcontroller", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "PD3", "label": "PD3", "type": "digital_out", "side": "right"},
            ]},
            {"id": "K1", "label": "Relay", "type": "relay", "pins": [
                {"id": "COIL+", "label": "COIL+", "type": "power_in", "side": "left"},
                {"id": "COIL-", "label": "COIL-", "type": "other", "side": "left"},
                {"id": "COM", "label": "COM", "type": "other", "side": "right"},
                {"id": "NO", "label": "NO", "type": "other", "side": "right"},
            ]},
            {"id": "M1", "label": "5V Pump", "type": "motor", "pins": [
                {"id": "P", "label": "+", "type": "power_in", "side": "left"},
                {"id": "N", "label": "-", "type": "ground", "side": "left"},
            ]},
            {"id": "Q1", "label": "2N7002 N-MOSFET", "type": "mosfet_n", "pins": [
                {"id": "G", "label": "G", "type": "digital_in", "side": "left"},
                {"id": "D", "label": "D", "type": "other", "side": "right"},
                {"id": "S", "label": "S", "type": "ground", "side": "bottom"},
            ]},
            {"id": "D_RELAY_K1", "label": "Coil Flyback", "type": "diode", "pins": [
                {"id": "A", "label": "A", "type": "other", "side": "left"},
                {"id": "K", "label": "K", "type": "other", "side": "right"},
            ]},
        ],
        "nets": [
            {"id": "net_5v", "label": "5V", "type": "power", "connections": ["K1.COIL+", "M1.P", "D_RELAY_K1.K"]},
            {"id": "net_gnd", "label": "GND", "type": "ground", "connections": ["U1.GND", "Q1.S"]},
            {"id": "net_coil_lo", "label": "COIL_LO", "type": "signal", "connections": ["K1.COIL-", "Q1.D", "D_RELAY_K1.A"]},
            {"id": "net_gate", "label": "GATE", "type": "signal", "connections": ["U1.PD3", "Q1.G"]},
            {"id": "net_pump_lo", "label": "PUMP-", "type": "signal", "connections": ["M1.N", "K1.COM"]},
            {"id": "net_no_gnd", "label": "NO_GND", "type": "ground", "connections": ["K1.NO"]},
        ],
        "warnings": [],
    }


# ─────────────────────────────────────────────────────────────────────────────
# Integration: the hybrid plant-waterer must be repaired end-to-end
# ─────────────────────────────────────────────────────────────────────────────

def test_hybrid_plant_waterer_is_repaired():
    netlist = _plant_waterer_hybrid()
    complete_schematic(netlist)
    nodes, nets = netlist["nodes"], netlist["nets"]

    # 1. Sensor VCC moved off 5V onto the 3.3V rail (ADC domain rule).
    assert "U2.VCC" in _net_conns(nets, "net_3v3"), "sensor VCC not rebound to 3.3V"
    assert "U2.VCC" not in _net_conns(nets, "net_5v"), "sensor VCC still on 5V"

    # 2. Relay collapsed to a single discrete model: module pins gone, coil added.
    k1 = _node(nodes, "K1")
    pins = _pin_ids(k1)
    assert not (pins & {"VCC", "IN"}), f"module logic pins survived: {pins}"
    assert any("COIL" in p.upper() for p in pins), f"no coil pins on relay: {pins}"
    assert {"COM", "NO"} <= pins, "relay contacts lost"

    # Driver stage: a MOSFET + a coil flyback were added.
    assert any(n["id"].startswith("Q_RELAY") for n in nodes), "no relay MOSFET driver"
    assert any(n["id"].startswith("D_RELAY") for n in nodes), "no coil flyback diode"

    # 3. Coil+ on the 5V rail, never on VIN.
    coil_p = next(p for p in _pin_ids(k1) if p.upper() in ("COIL+", "COIL_P"))
    coil_p_net = _net_of(nets, f"K1.{coil_p}")
    assert (nets_label(nets, coil_p_net) or "").upper() == "5V", "coil+ not on 5V rail"
    assert "K1.VCC" not in _all_conns(nets) and coil_p_net != "net_vin", "coil on VIN"

    # 4. Switched-load loop closed: COM on a power net, NO -> pump+, pump- -> GND.
    com_net = _net_of(nets, "K1.COM")
    assert net_type(nets, com_net) == "power", "relay COM not on a power net"
    no_net = _net_of(nets, "K1.NO")
    assert "M1.P" in _net_conns(nets, no_net), "NO not tied to pump+"
    assert _net_of(nets, "M1.N") == "net_gnd", "pump return not on ground"

    # 5. D1 (pump flyback) sits on the pump's own two terminal nets.
    d1_nets = {_net_of(nets, "D1.A"), _net_of(nets, "D1.K")}
    pump_nets = {_net_of(nets, "M1.P"), _net_of(nets, "M1.N")}
    assert d1_nets == pump_nets, f"D1 nets {d1_nets} != pump nets {pump_nets}"
    # cathode on the positive/switched net, anode on the return.
    assert _net_of(nets, "D1.K") == _net_of(nets, "M1.P"), "D1 cathode not on pump+"
    assert _net_of(nets, "D1.A") == _net_of(nets, "M1.N"), "D1 anode not on pump-"

    # 6. No dangling node.pin references survive completion.
    assert _dangling_refs(netlist) == [], f"dangling refs: {_dangling_refs(netlist)}"

    # 7. No spurious validation errors on a correctly-repaired netlist.
    errors = validate_netlist(netlist)["errors"]
    assert errors == [], f"unexpected validation errors: {errors}"


def test_low_side_switch_does_not_false_error():
    netlist = _low_side_relay()
    complete_schematic(netlist)
    errors = validate_netlist(netlist)["errors"]
    switched = [e for e in errors if "switched" in e.lower() or "relay" in e.lower()]
    assert switched == [], f"low-side loop wrongly flagged: {switched}"
    assert _dangling_refs(netlist) == [], _dangling_refs(netlist)


# ─────────────────────────────────────────────────────────────────────────────
# Unit: each rule in isolation
# ─────────────────────────────────────────────────────────────────────────────

def test_adc_sensor_supply_rebound_to_3v3():
    netlist = _plant_waterer_hybrid()
    bind_adc_sensor_supply_to_3v3(netlist["nodes"], netlist["nets"])
    assert "U2.VCC" in _net_conns(netlist["nets"], "net_3v3")


def _rp2040_5v_board_no_3v3_rail():
    """An RP2040 board fed 5V whose 3.3V output pin is left unconnected.

    Mirrors the live failure: the whole logic rail is 5V, the moisture sensor is
    on 5V, and its analog output drives A0 — but A0 is a 3.3V-only ADC. There is
    NO 3.3V net, only the MCU's dangling 3V3 power_out pin, which the rule must
    turn into the 3.3V rail to rebind the sensor onto.
    """
    return {
        "nodes": [
            {"id": "U1", "label": "Maker UNO RP2040", "type": "microcontroller", "pins": [
                {"id": "5V", "label": "5V", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "A0", "label": "A0", "type": "analog_in", "side": "right"},
                {"id": "3V3", "label": "3V3", "type": "power_out", "side": "left"},
            ]},
            {"id": "U3", "label": "Capacitive Soil Moisture Sensor", "type": "sensor", "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "AOUT", "label": "AOUT", "type": "analog_out", "side": "right"},
            ]},
        ],
        "nets": [
            {"id": "net_5v", "label": "5V", "type": "power", "connections": ["U1.5V", "U3.VCC"]},
            {"id": "net_gnd", "label": "GND", "type": "ground", "connections": ["U1.GND", "U3.GND"]},
            {"id": "net_moisture", "label": "MOISTURE", "type": "signal", "connections": ["U3.AOUT", "U1.A0"]},
        ],
        "warnings": [],
    }


def _sensor_with_own_decoupling_on_5v():
    """As above, but Claude already added the sensor's decoupling cap on 5V.

    When the sensor is rebound to 3.3V its decoupling cap must follow, otherwise
    it is stranded on 5V and a second (duplicate) cap gets synthesized on 3.3V.
    """
    nl = _rp2040_5v_board_no_3v3_rail()
    nl["nodes"].append({"id": "C_S", "label": "100nF Decoupling Cap (U3)", "type": "passive", "pins": [
        {"id": "+", "label": "+", "type": "power_in", "side": "left"},
        {"id": "-", "label": "-", "type": "ground", "side": "right"},
    ]})
    for net in nl["nets"]:
        if net["id"] == "net_5v":
            net["connections"].append("C_S.+")
        if net["id"] == "net_gnd":
            net["connections"].append("C_S.-")
    return nl


def test_sensor_decoupling_follows_rebind_no_duplicate():
    netlist = _sensor_with_own_decoupling_on_5v()
    complete_schematic(netlist)
    nets, nodes = netlist["nets"], netlist["nodes"]

    v3 = _net_of(nets, "U3.VCC")
    # The sensor's existing cap moved with it; not stranded on 5V.
    assert _net_of(nets, "C_S.+") == v3, "sensor decoupling cap did not follow to 3.3V"
    assert "C_S.+" not in _net_conns(nets, "net_5v")
    # No duplicate decoupling cap was synthesized for the sensor.
    assert "C_DECOUP_U3" not in _node_ids(nodes), "duplicate sensor decoupling cap added"
    # Exactly one cap bridges the 3.3V rail to GND.
    caps_on_v3 = [
        n["id"] for n in nodes
        if n["id"].upper().startswith("C")
        and f"{n['id']}.+" in _net_conns(nets, v3)
        and f"{n['id']}.-" in _net_conns(nets, "net_gnd")
    ]
    assert len(caps_on_v3) == 1, f"expected one 3.3V decoupling cap, got {caps_on_v3}"


def test_adc_sensor_rebound_sources_3v3_from_mcu_pin_when_no_rail():
    netlist = _rp2040_5v_board_no_3v3_rail()
    complete_schematic(netlist)
    nets = netlist["nets"]

    sensor_net = _net_of(nets, "U3.VCC")
    assert sensor_net is not None and sensor_net != "net_5v", "sensor VCC still on 5V"
    assert (nets_label(nets, sensor_net) or "").upper() in ("3.3V", "3V3"), \
        f"sensor not on a 3.3V rail: {nets_label(nets, sensor_net)}"
    # The rail is sourced from the MCU's own 3V3 output pin.
    assert "U1.3V3" in _net_conns(nets, sensor_net), "3.3V rail not sourced from MCU 3V3 pin"
    assert "U3.VCC" not in _net_conns(nets, "net_5v")


def test_relay_normalization_leaves_no_dangling_refs():
    netlist = _plant_waterer_hybrid()
    resolve_relay_to_discrete(netlist["nodes"], netlist["nets"])
    add_relay_driver(netlist["nodes"], netlist["nets"])
    assert _dangling_refs(netlist) == [], _dangling_refs(netlist)


def test_flyback_reroute_is_idempotent():
    netlist = _plant_waterer_hybrid()
    complete_schematic(netlist)
    nets = netlist["nets"]
    before = {_net_of(nets, "D1.A"), _net_of(nets, "D1.K")}
    fix_flyback_diode_nets(netlist["nodes"], nets)
    after = {_net_of(nets, "D1.A"), _net_of(nets, "D1.K")}
    assert before == after, "second flyback pass moved D1"


def test_completion_is_idempotent():
    netlist = _plant_waterer_hybrid()
    complete_schematic(netlist)
    count = len(netlist["nodes"])
    complete_schematic(netlist)
    assert len(netlist["nodes"]) == count, "second completion added duplicate nodes"


# ─────────────────────────────────────────────────────────────────────────────
# Auto-repair: a load Claude hardwired across the rail, with the relay contacts
# left dangling, must be rewired so the relay actually switches it.
# ─────────────────────────────────────────────────────────────────────────────

def _hardwired_load_dangling_contacts():
    """The intermittent real-Claude failure: the pump is wired permanently across
    the 5V rail and GND, while the relay's COM/NO contacts are shorted onto a net
    that reaches no load. The relay switches nothing; the pump is always on.

    Correct completion rewires it to high-side switching: COM -> rail, NO -> pump+,
    pump- -> GND, so the relay opens/closes the supply to the pump.
    """
    return {
        "nodes": [
            {"id": "U1", "label": "RP2040 Board", "type": "microcontroller", "pins": [
                {"id": "VCC", "label": "5V", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
                {"id": "D7", "label": "D7", "type": "digital_out", "side": "right"},
            ]},
            {"id": "U2", "label": "5V Power Module", "type": "power", "pins": [
                {"id": "VOUT", "label": "5V", "type": "power_out", "side": "right"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
            ]},
            {"id": "K1", "label": "G5Q-14 Relay", "type": "relay", "pins": [
                {"id": "COIL_P", "label": "Coil", "type": "power_in", "side": "left"},
                {"id": "COIL_N", "label": "Coil", "type": "other", "side": "left"},
                {"id": "COM", "label": "COM", "type": "other", "side": "right"},
                {"id": "NO", "label": "NO", "type": "other", "side": "right"},
            ]},
            {"id": "M1", "label": "Mini DC Water Pump", "type": "motor", "pins": [
                {"id": "PUMP_P", "label": "Pump", "type": "power_in", "side": "left"},
                {"id": "PUMP_N", "label": "Pump", "type": "ground", "side": "left"},
            ]},
        ],
        "nets": [
            # Pump is hardwired straight across the 5V rail and ground.
            {"id": "net_5v", "label": "5V Rail", "type": "power",
             "connections": ["U2.VOUT", "U1.VCC", "K1.COIL_P", "M1.PUMP_P"]},
            {"id": "net_gnd", "label": "GND", "type": "ground",
             "connections": ["U2.GND", "U1.GND", "M1.PUMP_N"]},
            # GPIO drives the coil low side (add_relay_driver inserts the MOSFET).
            {"id": "net_coil_n", "label": "Coil Low Side", "type": "signal",
             "connections": ["K1.COIL_N", "U1.D7"]},
            # The contacts are shorted onto a net that reaches no load.
            {"id": "net_pump_switch", "label": "Relay NO/COM", "type": "signal",
             "connections": ["K1.COM", "K1.NO"]},
        ],
        "warnings": [],
    }


def test_hardwired_load_is_rewired_through_relay():
    netlist = _hardwired_load_dangling_contacts()
    complete_schematic(netlist)
    nets = netlist["nets"]

    # The switched-load loop must now be closed: no validation error.
    assert validate_netlist(netlist)["errors"] == [], validate_netlist(netlist)["errors"]

    com_net = _net_of(nets, "K1.COM")
    no_net = _net_of(nets, "K1.NO")
    pump_p_net = _net_of(nets, "M1.PUMP_P")
    pump_n_net = _net_of(nets, "M1.PUMP_N")

    # COM feeds from a power rail; NO drives the pump positive.
    assert net_type(nets, com_net) == "power", f"COM not on a power rail: {com_net}"
    assert no_net == pump_p_net, "NO is not on the same net as the pump positive"
    # The pump positive is no longer wired straight to the 5V rail.
    assert pump_p_net != "net_5v", "pump+ still hardwired to the 5V rail"
    assert "M1.PUMP_P" not in _net_conns(nets, "net_5v"), "pump+ left on 5V rail"
    # The pump return stays on ground.
    assert net_type(nets, pump_n_net) == "ground", f"pump- not on ground: {pump_n_net}"
    # No dangling pin references introduced by the rewire.
    assert _dangling_refs(netlist) == [], _dangling_refs(netlist)


def test_hardwired_load_repair_is_idempotent():
    netlist = _hardwired_load_dangling_contacts()
    complete_schematic(netlist)
    snap = {n["id"]: {_net_of(netlist["nets"], f"{n['id']}.{p['id']}")
                      for p in n.get("pins", [])}
            for n in netlist["nodes"]}
    node_count = len(netlist["nodes"])
    complete_schematic(netlist)
    assert len(netlist["nodes"]) == node_count, "second pass added nodes"
    again = {n["id"]: {_net_of(netlist["nets"], f"{n['id']}.{p['id']}")
                       for p in n.get("pins", [])}
             for n in netlist["nodes"]}
    assert snap == again, "second pass moved a pin to a different net"
    assert validate_netlist(netlist)["errors"] == []


def test_correctly_switched_load_is_not_disturbed():
    """A relay already switching its load (low-side) must be left exactly alone."""
    netlist = _low_side_relay()
    complete_schematic(netlist)
    before = {n["id"]: {_net_of(netlist["nets"], f"{n['id']}.{p['id']}")
                        for p in n.get("pins", [])}
              for n in netlist["nodes"]}
    # COM stays on the pump-return path, NO stays on ground — not rewired high-side.
    assert _net_of(netlist["nets"], "K1.COM") == _net_of(netlist["nets"], "M1.N")
    assert net_type(netlist["nets"], _net_of(netlist["nets"], "K1.NO")) == "ground"
    complete_schematic(netlist)
    after = {n["id"]: {_net_of(netlist["nets"], f"{n['id']}.{p['id']}")
                       for p in n.get("pins", [])}
             for n in netlist["nodes"]}
    assert before == after


# ─────────────────────────────────────────────────────────────────────────────
# small net introspection helpers (defined late so the fixtures read top-down)
# ─────────────────────────────────────────────────────────────────────────────

def nets_label(nets, net_id):
    for net in nets:
        if net["id"] == net_id:
            return net.get("label")
    return None


def net_type(nets, net_id):
    for net in nets:
        if net["id"] == net_id:
            return (net.get("type") or "").lower()
    return None


def _all_conns(nets):
    return {c for net in nets for c in (net.get("connections") or [])}
