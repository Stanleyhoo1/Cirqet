"""
Tests for schematic_completions — each rule tested in isolation, plus an
integration test that runs complete_schematic against a realistic parts list
and asserts all eight passive categories are present.
"""
import pytest
from app.services.schematic_completions import (
    add_aref_decoupling,
    add_avcc_filter,
    add_button_pullup,
    add_crystal_load_caps,
    add_decoupling_caps,
    add_i2c_pullups,
    add_led_resistors,
    add_reset_pullup,
    complete_schematic,
)


# ─────────────────────────────────────────────────────────────────────────────
# Fixtures / helpers
# ─────────────────────────────────────────────────────────────────────────────

def _avr_mcu(node_id="U1"):
    return {
        "id": node_id,
        "label": "ATmega328P",
        "type": "microcontroller",
        "pins": [
            {"id": "VCC",   "label": "VCC",   "type": "power_in", "side": "left"},
            {"id": "AVCC",  "label": "AVCC",  "type": "power_in", "side": "left"},
            {"id": "AREF",  "label": "AREF",  "type": "other",    "side": "left"},
            {"id": "GND",   "label": "GND",   "type": "ground",   "side": "bottom"},
            {"id": "RESET", "label": "RESET", "type": "other",    "side": "left"},
            {"id": "SCL",   "label": "SCL",   "type": "clock",    "side": "right"},
            {"id": "SDA",   "label": "SDA",   "type": "data",     "side": "right"},
            {"id": "XTAL1", "label": "XTAL1", "type": "other",    "side": "right"},
            {"id": "XTAL2", "label": "XTAL2", "type": "other",    "side": "right"},
        ],
    }


def _sensor(node_id="U2"):
    return {
        "id": node_id,
        "label": "BME280",
        "type": "sensor",
        "pins": [
            {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
            {"id": "GND", "label": "GND", "type": "ground",   "side": "bottom"},
            {"id": "SCL", "label": "SCL", "type": "clock",    "side": "left"},
            {"id": "SDA", "label": "SDA", "type": "data",     "side": "left"},
        ],
    }


def _led(node_id="D1"):
    return {
        "id": node_id,
        "label": "Status LED",
        "type": "other",
        "pins": [
            {"id": "A", "label": "A", "type": "other", "side": "left"},
            {"id": "K", "label": "K", "type": "other", "side": "right"},
        ],
    }


def _button(node_id="SW1"):
    return {
        "id": node_id,
        "label": "Tactile Button",
        "type": "connector",
        "pins": [
            {"id": "1", "label": "1", "type": "other", "side": "left"},
            {"id": "2", "label": "2", "type": "other", "side": "right"},
        ],
    }


def _base_nets(mcu_id="U1", sensor_id=None):
    nets = [
        {"id": "net_3v3",  "label": "3.3V", "type": "power",  "connections": [f"{mcu_id}.VCC", f"{mcu_id}.AVCC"]},
        {"id": "net_gnd",  "label": "GND",  "type": "ground", "connections": [f"{mcu_id}.GND"]},
        {"id": "net_scl",  "label": "SCL",  "type": "clock",  "connections": [f"{mcu_id}.SCL"]},
        {"id": "net_sda",  "label": "SDA",  "type": "data",   "connections": [f"{mcu_id}.SDA"]},
        {"id": "net_aref", "label": "AREF", "type": "signal", "connections": [f"{mcu_id}.AREF"]},
        {"id": "net_xtal1","label": "XTAL1","type": "signal", "connections": [f"{mcu_id}.XTAL1"]},
        {"id": "net_xtal2","label": "XTAL2","type": "signal", "connections": [f"{mcu_id}.XTAL2"]},
        {"id": "net_reset","label": "RESET","type": "signal", "connections": [f"{mcu_id}.RESET"]},
    ]
    if sensor_id:
        nets[0]["connections"].append(f"{sensor_id}.VCC")
        nets[1]["connections"].append(f"{sensor_id}.GND")
        nets[2]["connections"].append(f"{sensor_id}.SCL")
        nets[3]["connections"].append(f"{sensor_id}.SDA")
    return nets


def _node_ids(nodes):
    return {n["id"] for n in nodes}


def _net_conns(nets, net_id):
    for net in nets:
        if net["id"] == net_id:
            return set(net.get("connections") or [])
    return set()


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_decoupling_caps
# ─────────────────────────────────────────────────────────────────────────────

def test_decoupling_cap_added_for_mcu():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_decoupling_caps(nodes, nets)

    assert "C_DECOUP_U1" in _node_ids(nodes)
    assert "C_DECOUP_U1.+" in _net_conns(nets, "net_3v3")
    assert "C_DECOUP_U1.-" in _net_conns(nets, "net_gnd")


def test_decoupling_cap_added_for_sensor():
    nodes = [_avr_mcu(), _sensor()]
    nets = _base_nets(sensor_id="U2")
    add_decoupling_caps(nodes, nets)

    assert "C_DECOUP_U1" in _node_ids(nodes)
    assert "C_DECOUP_U2" in _node_ids(nodes)


def test_decoupling_cap_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_decoupling_caps(nodes, nets)
    add_decoupling_caps(nodes, nets)  # second call is a no-op

    assert sum(1 for n in nodes if n["id"] == "C_DECOUP_U1") == 1


def test_decoupling_cap_skipped_for_passive():
    nodes = [{"id": "R1", "label": "10k", "type": "passive", "pins": [{"id": "VCC", "type": "power_in", "label": "VCC", "side": "left"}]}]
    nets = [{"id": "net_3v3", "type": "power", "label": "3V3", "connections": ["R1.VCC"]},
            {"id": "net_gnd", "type": "ground", "label": "GND", "connections": []}]
    add_decoupling_caps(nodes, nets)
    assert "C_DECOUP_R1" not in _node_ids(nodes)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_i2c_pullups
# ─────────────────────────────────────────────────────────────────────────────

def test_i2c_pullups_added():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_i2c_pullups(nodes, nets)

    ids = _node_ids(nodes)
    assert "R_I2C_SCL" in ids
    assert "R_I2C_SDA" in ids
    assert "R_I2C_SCL.1" in _net_conns(nets, "net_3v3")
    assert "R_I2C_SCL.2" in _net_conns(nets, "net_scl")
    assert "R_I2C_SDA.1" in _net_conns(nets, "net_3v3")
    assert "R_I2C_SDA.2" in _net_conns(nets, "net_sda")


def test_i2c_pullups_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_i2c_pullups(nodes, nets)
    add_i2c_pullups(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "R_I2C_SCL") == 1


def test_i2c_pullups_skipped_when_no_i2c():
    nodes = [{"id": "U1", "label": "SomeIC", "type": "microcontroller", "pins": []}]
    nets = [{"id": "net_3v3", "type": "power", "label": "3V3", "connections": []},
            {"id": "net_gnd", "type": "ground", "label": "GND", "connections": []}]
    add_i2c_pullups(nodes, nets)
    assert "R_I2C_SCL" not in _node_ids(nodes)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_crystal_load_caps
# ─────────────────────────────────────────────────────────────────────────────

def test_crystal_load_caps_added():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_crystal_load_caps(nodes, nets)

    ids = _node_ids(nodes)
    assert "C_XTAL1_LOAD" in ids
    assert "C_XTAL2_LOAD" in ids
    assert "C_XTAL1_LOAD.+" in _net_conns(nets, "net_xtal1")
    assert "C_XTAL1_LOAD.-" in _net_conns(nets, "net_gnd")
    assert "C_XTAL2_LOAD.+" in _net_conns(nets, "net_xtal2")
    assert "C_XTAL2_LOAD.-" in _net_conns(nets, "net_gnd")


def test_crystal_caps_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_crystal_load_caps(nodes, nets)
    add_crystal_load_caps(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "C_XTAL1_LOAD") == 1


def test_crystal_caps_skipped_when_no_xtal():
    nodes = [{"id": "U1", "label": "ESP32", "type": "microcontroller",
              "pins": [{"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"}]}]
    nets = [{"id": "net_gnd", "type": "ground", "label": "GND", "connections": []}]
    add_crystal_load_caps(nodes, nets)
    assert "C_XTAL1_LOAD" not in _node_ids(nodes)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_reset_pullup
# ─────────────────────────────────────────────────────────────────────────────

def test_reset_pullup_added():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_reset_pullup(nodes, nets)

    assert "R_RESET_U1" in _node_ids(nodes)
    assert "R_RESET_U1.1" in _net_conns(nets, "net_3v3")
    assert "R_RESET_U1.2" in _net_conns(nets, "net_reset")


def test_reset_pullup_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_reset_pullup(nodes, nets)
    add_reset_pullup(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "R_RESET_U1") == 1


def test_reset_pullup_creates_net_when_missing():
    nodes = [_avr_mcu()]
    nets = [
        {"id": "net_3v3", "type": "power",  "label": "3V3", "connections": ["U1.VCC", "U1.AVCC"]},
        {"id": "net_gnd", "type": "ground", "label": "GND", "connections": ["U1.GND"]},
    ]  # no reset net yet
    add_reset_pullup(nodes, nets)
    assert "R_RESET_U1" in _node_ids(nodes)
    assert any(n["id"] == "net_reset_u1" for n in nets)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_aref_decoupling
# ─────────────────────────────────────────────────────────────────────────────

def test_aref_cap_added():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_aref_decoupling(nodes, nets)

    assert "C_AREF_U1" in _node_ids(nodes)
    assert "C_AREF_U1.+" in _net_conns(nets, "net_aref")
    assert "C_AREF_U1.-" in _net_conns(nets, "net_gnd")


def test_aref_cap_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_aref_decoupling(nodes, nets)
    add_aref_decoupling(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "C_AREF_U1") == 1


def test_aref_cap_skipped_without_aref_pin():
    nodes = [{"id": "U1", "label": "STM32", "type": "microcontroller",
              "pins": [{"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"}]}]
    nets = [{"id": "net_gnd", "type": "ground", "label": "GND", "connections": []}]
    add_aref_decoupling(nodes, nets)
    assert "C_AREF_U1" not in _node_ids(nodes)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_avcc_filter
# ─────────────────────────────────────────────────────────────────────────────

def test_avcc_filter_added():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_avcc_filter(nodes, nets)

    ids = _node_ids(nodes)
    assert "R_AVCC_U1" in ids
    assert "C_AVCC_U1" in ids

    # AVCC pin should have been moved off net_3v3 onto the filtered net
    assert "U1.AVCC" not in _net_conns(nets, "net_3v3")
    filt_conns = _net_conns(nets, "net_avcc_filt_u1")
    assert "U1.AVCC" in filt_conns
    assert "R_AVCC_U1.2" in filt_conns
    assert "C_AVCC_U1.+" in filt_conns
    assert "R_AVCC_U1.1" in _net_conns(nets, "net_3v3")
    assert "C_AVCC_U1.-" in _net_conns(nets, "net_gnd")


def test_avcc_filter_not_duplicated():
    nodes = [_avr_mcu()]
    nets = _base_nets()
    add_avcc_filter(nodes, nets)
    add_avcc_filter(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "R_AVCC_U1") == 1


def test_avcc_filter_skipped_without_avcc_pin():
    nodes = [{"id": "U1", "label": "ESP32", "type": "microcontroller",
              "pins": [{"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"}]}]
    nets = [{"id": "net_3v3", "type": "power",  "label": "3V3", "connections": ["U1.VCC"]},
            {"id": "net_gnd", "type": "ground", "label": "GND", "connections": []}]
    add_avcc_filter(nodes, nets)
    assert "R_AVCC_U1" not in _node_ids(nodes)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_led_resistors
# ─────────────────────────────────────────────────────────────────────────────

def test_led_resistor_added():
    led = _led()
    nodes = [_avr_mcu(), led]
    nets = _base_nets()
    nets.append({"id": "net_d5", "label": "D5", "type": "signal",
                 "connections": ["U1.D5", "D1.A"]})
    nets[1]["connections"].append("D1.K")  # GND

    add_led_resistors(nodes, nets)

    assert "R_LED_D1" in _node_ids(nodes)
    # Resistor input on the MCU signal net
    assert "R_LED_D1.1" in _net_conns(nets, "net_d5")
    # LED anode now on the new intermediate net
    anode_conns = _net_conns(nets, "net_led_d1_a")
    assert "D1.A" in anode_conns
    assert "R_LED_D1.2" in anode_conns
    # LED anode removed from the original signal net
    assert "D1.A" not in _net_conns(nets, "net_d5")


def test_led_resistor_not_duplicated():
    nodes = [_avr_mcu(), _led()]
    nets = _base_nets()
    nets.append({"id": "net_d5", "type": "signal", "label": "D5", "connections": ["U1.D5", "D1.A"]})
    add_led_resistors(nodes, nets)
    add_led_resistors(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "R_LED_D1") == 1


# ─────────────────────────────────────────────────────────────────────────────
# Rule: add_button_pullup
# ─────────────────────────────────────────────────────────────────────────────

def test_button_pullup_added():
    btn = _button()
    nodes = [_avr_mcu(), btn]
    nets = _base_nets()
    nets.append({"id": "net_btn", "label": "BTN", "type": "signal",
                 "connections": ["SW1.2", "U1.D6"]})

    add_button_pullup(nodes, nets)

    ids = _node_ids(nodes)
    assert "R_BTN_SW1" in ids
    assert "C_BTN_SW1" in ids
    btn_net = _net_conns(nets, "net_btn")
    assert "R_BTN_SW1.2" in btn_net
    assert "C_BTN_SW1.+" in btn_net
    assert "R_BTN_SW1.1" in _net_conns(nets, "net_3v3")
    assert "C_BTN_SW1.-" in _net_conns(nets, "net_gnd")


def test_button_pullup_not_duplicated():
    nodes = [_avr_mcu(), _button()]
    nets = _base_nets()
    nets.append({"id": "net_btn", "type": "signal", "label": "BTN",
                 "connections": ["SW1.2", "U1.D6"]})
    add_button_pullup(nodes, nets)
    add_button_pullup(nodes, nets)
    assert sum(1 for n in nodes if n["id"] == "R_BTN_SW1") == 1


# ─────────────────────────────────────────────────────────────────────────────
# Integration: complete_schematic against a realistic parts list
# ─────────────────────────────────────────────────────────────────────────────

def _make_realistic_netlist():
    """ATmega328P + BME280 + Status LED + Tactile button — no passives yet."""
    return {
        "nodes": [
            _avr_mcu("U1"),
            _sensor("U2"),
            _led("D1"),
            _button("SW1"),
        ],
        "nets": [
            {"id": "net_3v3",  "label": "3.3V", "type": "power",  "connections": ["U1.VCC", "U1.AVCC", "U2.VCC"]},
            {"id": "net_gnd",  "label": "GND",  "type": "ground", "connections": ["U1.GND", "U2.GND", "D1.K", "SW1.1"]},
            {"id": "net_scl",  "label": "SCL",  "type": "clock",  "connections": ["U1.SCL", "U2.SCL"]},
            {"id": "net_sda",  "label": "SDA",  "type": "data",   "connections": ["U1.SDA", "U2.SDA"]},
            {"id": "net_aref", "label": "AREF", "type": "signal", "connections": ["U1.AREF"]},
            {"id": "net_xtal1","label": "XTAL1","type": "signal", "connections": ["U1.XTAL1"]},
            {"id": "net_xtal2","label": "XTAL2","type": "signal", "connections": ["U1.XTAL2"]},
            {"id": "net_reset","label": "RESET","type": "signal", "connections": ["U1.RESET"]},
            {"id": "net_d5",   "label": "D5",   "type": "signal", "connections": ["U1.D5", "D1.A"]},
            {"id": "net_d6",   "label": "D6",   "type": "signal", "connections": ["U1.D6", "SW1.2"]},
        ],
        "warnings": [],
    }


def test_complete_schematic_adds_all_passives():
    netlist = _make_realistic_netlist()
    complete_schematic(netlist)
    ids = _node_ids(netlist["nodes"])

    # 1. Decoupling caps for every IC
    assert "C_DECOUP_U1" in ids, "missing MCU decoupling cap"
    assert "C_DECOUP_U2" in ids, "missing sensor decoupling cap"

    # 2. I2C pull-ups
    assert "R_I2C_SCL" in ids, "missing I2C SCL pull-up"
    assert "R_I2C_SDA" in ids, "missing I2C SDA pull-up"

    # 3. Crystal load caps
    assert "C_XTAL1_LOAD" in ids, "missing XTAL1 load cap"
    assert "C_XTAL2_LOAD" in ids, "missing XTAL2 load cap"

    # 4. RESET pull-up
    assert "R_RESET_U1" in ids, "missing RESET pull-up"

    # 5. AREF decoupling
    assert "C_AREF_U1" in ids, "missing AREF decoupling cap"

    # 6. AVCC filter
    assert "R_AVCC_U1" in ids, "missing AVCC filter resistor"
    assert "C_AVCC_U1" in ids, "missing AVCC filter cap"

    # 7. LED current-limiting resistor
    assert "R_LED_D1" in ids, "missing LED resistor"

    # 8. Button pull-up + debounce
    assert "R_BTN_SW1" in ids, "missing button pull-up"
    assert "C_BTN_SW1" in ids, "missing button debounce cap"


def test_complete_schematic_is_idempotent():
    netlist = _make_realistic_netlist()
    complete_schematic(netlist)
    first_count = len(netlist["nodes"])
    complete_schematic(netlist)
    assert len(netlist["nodes"]) == first_count, "second run added duplicate nodes"


def test_complete_schematic_preserves_existing_nodes():
    netlist = _make_realistic_netlist()
    original_ids = _node_ids(netlist["nodes"])
    complete_schematic(netlist)
    after_ids = _node_ids(netlist["nodes"])
    assert original_ids.issubset(after_ids), "original nodes were removed"


def test_complete_schematic_all_new_nodes_in_nets():
    """Every newly-added node must appear in at least one net (no floating passives)."""
    netlist = _make_realistic_netlist()
    original_ids = _node_ids(netlist["nodes"])
    complete_schematic(netlist)

    all_conns: set[str] = set()
    for net in netlist["nets"]:
        for conn in net.get("connections") or []:
            node_id = conn.split(".")[0]
            all_conns.add(node_id)

    added_ids = _node_ids(netlist["nodes"]) - original_ids
    floating = added_ids - all_conns
    assert not floating, f"added nodes not in any net: {floating}"


# ─────────────────────────────────────────────────────────────────────────────
# Realistic Claude-output tests: verify rules handle what the API actually returns
# ─────────────────────────────────────────────────────────────────────────────

def _avr_mcu_claude_style(node_id="U2"):
    """ATmega328P as Claude actually generates it: PB6/PB7 for crystal, PC4/PC5 for I2C."""
    return {
        "id": node_id,
        "label": "ATmega328P Microcontroller",
        "type": "microcontroller",
        "pins": [
            {"id": "VCC",   "label": "VCC",        "type": "power_in",  "side": "left"},
            {"id": "GND",   "label": "GND",        "type": "ground",    "side": "bottom"},
            {"id": "AVCC",  "label": "AVCC",       "type": "power_in",  "side": "left"},
            {"id": "AREF",  "label": "AREF",       "type": "analog_in", "side": "left"},
            {"id": "PB6",   "label": "PB6/XTAL1",  "type": "other",     "side": "left"},
            {"id": "PB7",   "label": "PB7/XTAL2",  "type": "other",     "side": "left"},
            {"id": "PC4",   "label": "PC4/SDA",    "type": "data",      "side": "right"},
            {"id": "PC5",   "label": "PC5/SCL",    "type": "clock",     "side": "right"},
            {"id": "RESET", "label": "RESET",      "type": "reset",     "side": "left"},
        ],
    }


def _led_passive(node_id="D1"):
    """LED as Claude generates it: type='passive'."""
    return {
        "id": node_id,
        "label": "Status LED",
        "type": "passive",
        "pins": [
            {"id": "A", "label": "Anode",   "type": "other", "side": "left"},
            {"id": "K", "label": "Cathode", "type": "other", "side": "right"},
        ],
    }


def _button_gnd_on_pin2(node_id="SW1"):
    """Button where Claude puts pin 2 on GND (pin 1 is the signal side)."""
    return {
        "id": node_id,
        "label": "User Button",
        "type": "other",
        "pins": [
            {"id": "1", "label": "1", "type": "other", "side": "left"},
            {"id": "2", "label": "2", "type": "other", "side": "right"},
        ],
    }


def test_crystal_caps_detected_via_pin_label():
    """Crystal pin IDs 'PB6'/'PB7' with labels 'PB6/XTAL1'/'PB7/XTAL2' should trigger caps."""
    nodes = [_avr_mcu_claude_style()]
    nets = [
        {"id": "net_3v3",   "label": "3.3V",  "type": "power",  "connections": ["U2.VCC", "U2.AVCC"]},
        {"id": "net_gnd",   "label": "GND",   "type": "ground", "connections": ["U2.GND"]},
        {"id": "net_xtal1", "label": "XTAL1", "type": "signal", "connections": ["U2.PB6"]},
        {"id": "net_xtal2", "label": "XTAL2", "type": "signal", "connections": ["U2.PB7"]},
        {"id": "net_reset", "label": "RESET", "type": "signal", "connections": ["U2.RESET"]},
        {"id": "net_i2c_scl","label": "I2C_SCL","type": "clock","connections": ["U2.PC5"]},
        {"id": "net_i2c_sda","label": "I2C_SDA","type": "data", "connections": ["U2.PC4"]},
        {"id": "net_aref",  "label": "AREF",  "type": "signal", "connections": ["U2.AREF"]},
    ]
    add_crystal_load_caps(nodes, nets)
    ids = _node_ids(nodes)
    assert "C_XTAL1_LOAD" in ids, "XTAL1 load cap not added via pin label"
    assert "C_XTAL2_LOAD" in ids, "XTAL2 load cap not added via pin label"


def test_crystal_caps_skipped_when_already_present():
    """If Claude already added C5/C6 on the XTAL nets, don't add C_XTAL1_LOAD/C_XTAL2_LOAD."""
    c5 = {"id": "C5", "label": "Crystal Cap 22pF", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    c6 = {"id": "C6", "label": "Crystal Cap 22pF", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    nodes = [_avr_mcu_claude_style(), c5, c6]
    nets = [
        {"id": "net_gnd",   "label": "GND",   "type": "ground", "connections": ["U2.GND", "C5.2", "C6.2"]},
        {"id": "net_xtal1", "label": "XTAL1", "type": "signal", "connections": ["U2.PB6", "C5.1"]},
        {"id": "net_xtal2", "label": "XTAL2", "type": "signal", "connections": ["U2.PB7", "C6.1"]},
    ]
    add_crystal_load_caps(nodes, nets)
    assert "C_XTAL1_LOAD" not in _node_ids(nodes), "duplicate crystal cap added"
    assert "C_XTAL2_LOAD" not in _node_ids(nodes), "duplicate crystal cap added"


def test_led_resistor_added_for_passive_led():
    """LED with type='passive' (as Claude generates it) should still get a current-limiting resistor."""
    led = _led_passive()
    nodes = [led]
    nets = [
        {"id": "net_sig",  "label": "D5",  "type": "signal", "connections": ["D1.A"]},
        {"id": "net_gnd",  "label": "GND", "type": "ground", "connections": ["D1.K"]},
    ]
    add_led_resistors(nodes, nets)
    assert "R_LED_D1" in _node_ids(nodes), "LED resistor not added for passive LED"


def test_led_resistor_skipped_when_already_present():
    """If R3 is already in series with the LED anode, don't add R_LED_D1."""
    r3 = {"id": "R3", "label": "LED Current Limiting 330R", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    led = _led_passive()
    nodes = [r3, led]
    # net_led_anode already has R3.2 connecting the resistor to the LED anode
    nets = [
        {"id": "net_sig",       "label": "D5",       "type": "signal", "connections": ["R3.1"]},
        {"id": "net_led_anode", "label": "LED_ANODE","type": "signal", "connections": ["R3.2", "D1.A"]},
        {"id": "net_gnd",       "label": "GND",      "type": "ground", "connections": ["D1.K"]},
    ]
    add_led_resistors(nodes, nets)
    assert "R_LED_D1" not in _node_ids(nodes), "duplicate LED resistor added"


def test_button_pullup_finds_signal_pin_not_gnd():
    """Button with pin 2 on GND should use pin 1 (the signal side) for the pull-up."""
    btn = _button_gnd_on_pin2()
    nodes = [btn]
    nets = [
        {"id": "net_3v3",    "label": "3.3V",   "type": "power",  "connections": []},
        {"id": "net_button", "label": "BUTTON",  "type": "signal", "connections": ["SW1.1"]},
        {"id": "net_gnd",    "label": "GND",    "type": "ground", "connections": ["SW1.2"]},
    ]
    add_button_pullup(nodes, nets)
    ids = _node_ids(nodes)
    assert "R_BTN_SW1" in ids
    # Pull-up should go to 3V3, not GND
    assert "R_BTN_SW1.1" in _net_conns(nets, "net_3v3")
    assert "R_BTN_SW1.2" in _net_conns(nets, "net_button")


def test_button_pullup_skipped_when_already_present():
    """If R4 is already a pull-up on the button signal net, don't add R_BTN_SW1."""
    r4 = {"id": "R4", "label": "Button Pull-up 10k", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    btn = _button_gnd_on_pin2()
    nodes = [r4, btn]
    nets = [
        {"id": "net_3v3",    "label": "3.3V",   "type": "power",  "connections": ["R4.1"]},
        {"id": "net_button", "label": "BUTTON",  "type": "signal", "connections": ["SW1.1", "R4.2"]},
        {"id": "net_gnd",    "label": "GND",    "type": "ground", "connections": ["SW1.2"]},
    ]
    add_button_pullup(nodes, nets)
    assert "R_BTN_SW1" not in _node_ids(nodes), "duplicate button pull-up added"


def test_i2c_pullups_skipped_when_already_present():
    """If R1/R2 are already pull-ups on the I2C nets, don't add R_I2C_SCL/R_I2C_SDA."""
    r1 = {"id": "R1", "label": "I2C SCL Pull-up 4.7k", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    r2 = {"id": "R2", "label": "I2C SDA Pull-up 4.7k", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    nodes = [_avr_mcu_claude_style(), r1, r2]
    nets = [
        {"id": "net_3v3",     "label": "3.3V",    "type": "power",  "connections": ["U2.VCC", "R1.1", "R2.1"]},
        {"id": "net_gnd",     "label": "GND",     "type": "ground", "connections": ["U2.GND"]},
        {"id": "net_i2c_scl", "label": "I2C_SCL", "type": "clock",  "connections": ["U2.PC5", "R1.2"]},
        {"id": "net_i2c_sda", "label": "I2C_SDA", "type": "data",   "connections": ["U2.PC4", "R2.2"]},
    ]
    add_i2c_pullups(nodes, nets)
    assert "R_I2C_SCL" not in _node_ids(nodes), "duplicate I2C SCL pull-up added"
    assert "R_I2C_SDA" not in _node_ids(nodes), "duplicate I2C SDA pull-up added"


def test_reset_pullup_skipped_when_already_present():
    """If R5 is already a pull-up on the reset net, don't add R_RESET_U2."""
    r5 = {"id": "R5", "label": "Reset Pull-up 10k", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    nodes = [_avr_mcu_claude_style(), r5]
    nets = [
        {"id": "net_3v3",   "label": "3.3V",  "type": "power",  "connections": ["U2.VCC", "R5.1"]},
        {"id": "net_gnd",   "label": "GND",   "type": "ground", "connections": ["U2.GND"]},
        {"id": "net_reset", "label": "RESET", "type": "signal", "connections": ["U2.RESET", "R5.2"]},
    ]
    add_reset_pullup(nodes, nets)
    assert "R_RESET_U2" not in _node_ids(nodes), "duplicate RESET pull-up added"


def test_decoupling_skipped_when_already_present():
    """If C3 already bridges 3.3V to GND, don't add C_DECOUP_U2."""
    c3 = {"id": "C3", "label": "MCU Decoupling 100nF", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    nodes = [_avr_mcu_claude_style(), c3]
    nets = [
        {"id": "net_3v3", "label": "3.3V", "type": "power",  "connections": ["U2.VCC", "U2.AVCC", "C3.1"]},
        {"id": "net_gnd", "label": "GND",  "type": "ground", "connections": ["U2.GND", "C3.2"]},
    ]
    add_decoupling_caps(nodes, nets)
    assert "C_DECOUP_U2" not in _node_ids(nodes), "duplicate decoupling cap added"


def test_power_net_prefers_3v3_over_vin():
    """_find_power_net must return the 3.3V rail, not the raw VIN input."""
    from app.services.schematic_completions import _find_power_net
    nets = [
        {"id": "net_gnd", "label": "GND",  "type": "ground", "connections": []},
        {"id": "net_vin", "label": "VIN",  "type": "power",  "connections": []},
        {"id": "net_3v3", "label": "3.3V", "type": "power",  "connections": []},
    ]
    assert _find_power_net(nets) == "net_3v3"


# ─────────────────────────────────────────────────────────────────────────────
# Rule: fix_battery_to_mcu_connection
# ─────────────────────────────────────────────────────────────────────────────

def _battery(node_id="BT1"):
    return {
        "id": node_id, "label": "CR2032 Coin Cell", "type": "power",
        "pins": [
            {"id": "+", "label": "+", "type": "power_out", "side": "top"},
            {"id": "-", "label": "-", "type": "ground",    "side": "bottom"},
        ],
    }


def _ldo(node_id="U3"):
    return {
        "id": node_id, "label": "MCP1700 LDO Regulator", "type": "power",
        "pins": [
            {"id": "IN",  "label": "IN",  "type": "power_in",  "side": "left"},
            {"id": "OUT", "label": "OUT", "type": "power_out", "side": "right"},
            {"id": "GND", "label": "GND", "type": "ground",    "side": "bottom"},
        ],
    }


def _motor_driver(node_id="U4"):
    return {
        "id": node_id, "label": "DRV8833 Motor Driver", "type": "driver",
        "pins": [
            {"id": "VIN", "label": "VIN", "type": "power_in", "side": "left"},
            {"id": "GND", "label": "GND", "type": "ground",   "side": "bottom"},
        ],
    }


def test_battery_reroute_moves_positive_to_ldo():
    """Battery+ wired straight to the MCU must be moved to the LDO IN net."""
    from app.services.schematic_completions import fix_battery_to_mcu_connection
    nodes = [_avr_mcu(), _battery(), _ldo()]
    nets = [
        {"id": "net_vbat",   "label": "VBAT",   "type": "power",  "connections": ["BT1.+", "U1.VCC"]},
        {"id": "net_ldo_in", "label": "LDO_IN", "type": "power",  "connections": ["U3.IN"]},
        {"id": "net_gnd",    "label": "GND",    "type": "ground", "connections": ["BT1.-", "U1.GND", "U3.GND"]},
    ]
    fix_battery_to_mcu_connection(nodes, nets)
    assert "BT1.+" in _net_conns(nets, "net_ldo_in"), "battery+ not moved to LDO IN net"
    assert "BT1.+" not in _net_conns(nets, "net_vbat"), "battery+ still on the MCU net"


def test_battery_reroute_ignores_motor_driver():
    """With no regulator in the design, a motor driver's VIN must NOT be treated as an LDO."""
    from app.services.schematic_completions import fix_battery_to_mcu_connection
    nodes = [_avr_mcu(), _battery(), _motor_driver()]
    nets = [
        {"id": "net_vbat",  "label": "VBAT", "type": "power",  "connections": ["BT1.+", "U1.VCC"]},
        {"id": "net_motor", "label": "VM",   "type": "power",  "connections": ["U4.VIN"]},
        {"id": "net_gnd",   "label": "GND",  "type": "ground", "connections": ["BT1.-", "U1.GND", "U4.GND"]},
    ]
    fix_battery_to_mcu_connection(nodes, nets)
    assert "BT1.+" not in _net_conns(nets, "net_motor"), "battery+ wrongly rerouted to motor driver"
    assert "BT1.+" in _net_conns(nets, "net_vbat"), "battery+ removed despite no regulator present"


def test_battery_reroute_picks_regulator_over_motor_driver():
    """When both a motor driver and an LDO exist, the LDO wins even if listed later."""
    from app.services.schematic_completions import fix_battery_to_mcu_connection
    nodes = [_avr_mcu(), _battery(), _motor_driver(), _ldo()]  # driver before LDO
    nets = [
        {"id": "net_vbat",   "label": "VBAT",   "type": "power",  "connections": ["BT1.+", "U1.VCC"]},
        {"id": "net_motor",  "label": "VM",     "type": "power",  "connections": ["U4.VIN"]},
        {"id": "net_ldo_in", "label": "LDO_IN", "type": "power",  "connections": ["U3.IN"]},
        {"id": "net_gnd",    "label": "GND",    "type": "ground", "connections": ["BT1.-", "U1.GND"]},
    ]
    fix_battery_to_mcu_connection(nodes, nets)
    assert "BT1.+" in _net_conns(nets, "net_ldo_in"), "battery+ not routed to the regulator"
    assert "BT1.+" not in _net_conns(nets, "net_motor"), "battery+ wrongly routed to motor driver"


# ─────────────────────────────────────────────────────────────────────────────
# Decoupling: bulk-cap coverage and supply-pin selection
# ─────────────────────────────────────────────────────────────────────────────

def test_decoupling_added_for_second_ic_with_one_bulk_cap():
    """One pre-existing rail cap covers one IC; the other IC still needs its own cap."""
    c3 = {"id": "C3", "label": "Bulk Cap 10uF", "type": "passive",
          "pins": [{"id": "1", "label": "1", "type": "other", "side": "left"},
                   {"id": "2", "label": "2", "type": "other", "side": "right"}]}
    nodes = [_avr_mcu(), _sensor(), c3]
    nets = _base_nets(sensor_id="U2")
    nets[0]["connections"].append("C3.1")
    nets[1]["connections"].append("C3.2")

    add_decoupling_caps(nodes, nets)

    added = [n["id"] for n in nodes if n["id"].startswith("C_DECOUP_")]
    assert len(added) == 1, f"expected exactly one new cap (one IC already covered), got {added}"
    assert added == ["C_DECOUP_U2"], "the uncovered (second) IC should get the new cap"


def test_decoupling_attaches_to_vcc_not_avcc():
    """When AVCC is listed before VCC, the cap must still land on the main supply net."""
    mcu = {
        "id": "U1", "label": "ATmega328P", "type": "microcontroller",
        "pins": [
            {"id": "AVCC", "label": "AVCC", "type": "power_in", "side": "left"},
            {"id": "VCC",  "label": "VCC",  "type": "power_in", "side": "left"},
            {"id": "GND",  "label": "GND",  "type": "ground",   "side": "bottom"},
        ],
    }
    nodes = [mcu]
    nets = [
        {"id": "net_avcc", "label": "AVCC_FILT", "type": "power",  "connections": ["U1.AVCC"]},
        {"id": "net_3v3",  "label": "3.3V",      "type": "power",  "connections": ["U1.VCC"]},
        {"id": "net_gnd",  "label": "GND",       "type": "ground", "connections": ["U1.GND"]},
    ]
    add_decoupling_caps(nodes, nets)
    assert "C_DECOUP_U1.+" in _net_conns(nets, "net_3v3"), "cap not on the VCC net"
    assert "C_DECOUP_U1.+" not in _net_conns(nets, "net_avcc"), "cap wrongly bound to AVCC net"


# ─────────────────────────────────────────────────────────────────────────────
# Button pull-up: active-high wiring must not get a pull-up
# ─────────────────────────────────────────────────────────────────────────────

def test_button_pullup_skipped_for_active_high_button():
    """Button wired VCC→pin1, pin2→GPIO (active-high): a pull-up would defeat the wiring."""
    btn = _button()
    nodes = [_avr_mcu(), btn]
    nets = _base_nets()
    nets[0]["connections"].append("SW1.1")  # pin 1 on 3V3 — active-high wiring
    nets.append({"id": "net_btn", "label": "BTN", "type": "signal",
                 "connections": ["SW1.2", "U1.D6"]})
    add_button_pullup(nodes, nets)
    assert "R_BTN_SW1" not in _node_ids(nodes), "pull-up added to an active-high button"
