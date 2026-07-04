"""
Deterministic post-processing rules for Claude-generated schematics.

Each public function inspects the netlist and adds any passives that should
always be present but may be missing. Rules are isolated so new ones can be
added without touching existing logic.

All functions mutate `nodes` and `nets` in place.
"""
from __future__ import annotations
import logging

_log = logging.getLogger(__name__)
_Conn = str  # "nodeId.pinId"

# ─────────────────────────────────────────────────────────────────────────────
# Internal helpers
# ─────────────────────────────────────────────────────────────────────────────

def _net_for_conn(nets: list[dict], conn: _Conn) -> str | None:
    """Return the net id that contains this connection string, or None."""
    for net in nets:
        if conn in (net.get("connections") or []):
            return net["id"]
    return None


def _find_net_by_type(nets: list[dict], net_type: str) -> str | None:
    for net in nets:
        if net.get("type") == net_type:
            return net["id"]
    return None


def _find_power_net(nets: list[dict]) -> str | None:
    # Prefer the regulated MCU supply (3.3V/VCC/VDD) over raw input (VIN/5V).
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if any(x in lbl for x in ("3V3", "3.3V")):
            return net["id"]
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if any(x in lbl for x in ("VCC", "VDD")):
            return net["id"]
    # Any power-type net that is not an unregulated input.
    for net in nets:
        if net.get("type") == "power":
            lbl = (net.get("label") or "").upper()
            if not any(x in lbl for x in ("VIN", "INPUT", "RAW")):
                return net["id"]
    # Fallback: first power-type net, then 5V labels.
    for net in nets:
        if net.get("type") == "power":
            return net["id"]
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if "5V" in lbl:
            return net["id"]
    return None


def _find_gnd_net(nets: list[dict]) -> str | None:
    nid = _find_net_by_type(nets, "ground")
    if nid:
        return nid
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if "GND" in lbl or "GROUND" in lbl or "VSS" in lbl:
            return net["id"]
    return None


def _node_exists(nodes: list[dict], node_id: str) -> bool:
    return any(n["id"] == node_id for n in nodes)


def _passive_node(node_id: str, label: str, pins: list[dict]) -> dict:
    return {"id": node_id, "label": label, "type": "passive", "pins": pins}


def _resistor(node_id: str, label: str) -> dict:
    return _passive_node(node_id, label, [
        {"id": "1", "label": "1", "type": "other", "side": "left"},
        {"id": "2", "label": "2", "type": "other", "side": "right"},
    ])


def _capacitor(node_id: str, label: str) -> dict:
    return _passive_node(node_id, label, [
        {"id": "+", "label": "+", "type": "power_in", "side": "left"},
        {"id": "-", "label": "-", "type": "ground", "side": "right"},
    ])


def _add_to_net(nets: list[dict], net_id: str, conn: _Conn) -> None:
    for net in nets:
        if net["id"] == net_id:
            conns: list = net.setdefault("connections", [])
            if conn not in conns:
                conns.append(conn)
            return


def _ensure_net(nets: list[dict], net_id: str, label: str, net_type: str, initial: list[_Conn]) -> None:
    if not any(n["id"] == net_id for n in nets):
        nets.append({"id": net_id, "label": label, "type": net_type, "connections": list(initial)})


def _remove_from_net(nets: list[dict], conn: _Conn) -> str | None:
    """Remove conn from whichever net contains it. Returns the net id, or None."""
    for net in nets:
        conns: list = net.get("connections") or []
        if conn in conns:
            conns.remove(conn)
            return net["id"]
    return None


# ─────────────────────────────────────────────────────────────────────────────
# Rules
# ─────────────────────────────────────────────────────────────────────────────

_NAMED_SUPPLY_PINS = ("VCC", "VDD", "3V3", "5V")
_ANALOG_SUPPLY_PINS = ("AVCC", "AVDD", "AREF")


def _pick_supply_pin(node: dict) -> dict | None:
    """Pick the pin a decoupling cap should bind to.

    Named main-supply pins (VCC/VDD/...) win over generic power_in pins, so the
    cap never lands on an analog supply (AVCC) that add_avcc_filter may later
    move to its own filtered net.
    """
    pins = node.get("pins", [])
    for pin in pins:
        if pin["id"].upper() in _NAMED_SUPPLY_PINS:
            return pin
    for pin in pins:
        if pin.get("type") == "power_in" and pin["id"].upper() not in _ANALOG_SUPPLY_PINS:
            return pin
    for pin in pins:
        if pin.get("type") == "power_in":
            return pin
    return None


def add_decoupling_caps(nodes: list[dict], nets: list[dict]) -> None:
    """100nF bypass cap from VCC to GND for every IC that has a power-in pin."""
    gnd_net = _find_gnd_net(nets)
    if gnd_net is None:
        return

    ic_types = {"microcontroller", "sensor", "driver", "display", "wireless", "memory"}
    existing = {n["id"] for n in nodes}
    # Snapshot before the loop so caps we add don't suppress subsequent ICs.
    original_ids = frozenset(existing)
    # Pre-existing caps bridging a rail to GND each cover one IC on that rail —
    # not the whole rail, or a single bulk cap would suppress every IC's cap.
    bridge_budget: dict[str, int] = {}

    for node in list(nodes):
        if node.get("type") not in ic_types:
            continue
        cap_id = f"C_DECOUP_{node['id']}"
        if cap_id in existing:
            continue
        pin = _pick_supply_pin(node)
        if pin is None:
            continue
        conn = f"{node['id']}.{pin['id']}"
        vcc_net = _net_for_conn(nets, conn) or _find_power_net(nets)
        if vcc_net is None:
            continue
        if vcc_net not in bridge_budget:
            bridge_budget[vcc_net] = _count_cap_bridges(nets, original_ids, vcc_net, gnd_net)
        if bridge_budget[vcc_net] > 0:
            bridge_budget[vcc_net] -= 1
            continue
        nodes.append(_capacitor(cap_id, "100nF decoupling"))
        existing.add(cap_id)
        _add_to_net(nets, vcc_net, f"{cap_id}.+")
        _add_to_net(nets, gnd_net, f"{cap_id}.-")


def add_i2c_pullups(nodes: list[dict], nets: list[dict]) -> None:
    """4.7kohm pull-up resistors on SCL and SDA whenever I2C nets are present."""
    vcc_net = _find_power_net(nets)
    if vcc_net is None:
        return

    scl_net = sda_net = None
    for net in nets:
        nid_lower = net["id"].lower()
        lbl_lower = (net.get("label") or "").lower()
        if scl_net is None and ("scl" in nid_lower or "scl" in lbl_lower or "i2c_clk" in nid_lower):
            scl_net = net["id"]
        if sda_net is None and ("sda" in nid_lower or "sda" in lbl_lower or "i2c_data" in nid_lower):
            sda_net = net["id"]

    # Also detect from pin names when nets aren't labelled obviously
    if scl_net is None or sda_net is None:
        for node in nodes:
            for pin in node.get("pins", []):
                pid = pin["id"].upper()
                conn = f"{node['id']}.{pin['id']}"
                net_id = _net_for_conn(nets, conn)
                if net_id is None:
                    continue
                if scl_net is None and pid == "SCL":
                    scl_net = net_id
                if sda_net is None and pid == "SDA":
                    sda_net = net_id

    original_ids = frozenset(n["id"] for n in nodes)

    if scl_net and not _node_exists(nodes, "R_I2C_SCL"):
        if not _net_has_node_prefix(nets, original_ids, scl_net, "R"):
            nodes.append(_resistor("R_I2C_SCL", "4.7kohm I2C SCL pull-up"))
            _add_to_net(nets, vcc_net, "R_I2C_SCL.1")
            _add_to_net(nets, scl_net, "R_I2C_SCL.2")

    if sda_net and not _node_exists(nodes, "R_I2C_SDA"):
        if not _net_has_node_prefix(nets, original_ids, sda_net, "R"):
            nodes.append(_resistor("R_I2C_SDA", "4.7kohm I2C SDA pull-up"))
            _add_to_net(nets, vcc_net, "R_I2C_SDA.1")
            _add_to_net(nets, sda_net, "R_I2C_SDA.2")


def _net_has_node_prefix(nets: list[dict], node_ids: set[str], net_id: str, prefix: str) -> bool:
    """Return True if any node whose ID starts with `prefix` is connected to net_id."""
    for net in nets:
        if net["id"] != net_id:
            continue
        for conn in net.get("connections", []):
            nid = conn.split(".", 1)[0]
            if nid in node_ids and nid.startswith(prefix):
                return True
    return False


def _net_has_capacitor(nets: list[dict], node_ids: set[str], net_id: str) -> bool:
    """Return True if any C-prefixed node is already connected to net_id."""
    return _net_has_node_prefix(nets, node_ids, net_id, "C")


def _count_cap_bridges(nets: list[dict], node_ids: set[str], net_a: str, net_b: str) -> int:
    """Count C-prefixed nodes with connections on both net_a and net_b."""
    on_a: set[str] = set()
    on_b: set[str] = set()
    for net in nets:
        if net["id"] not in (net_a, net_b):
            continue
        for conn in net.get("connections", []):
            nid = conn.split(".", 1)[0]
            if nid not in node_ids or not nid.startswith("C"):
                continue
            if net["id"] == net_a:
                on_a.add(nid)
            else:
                on_b.add(nid)
    return len(on_a & on_b)


def add_crystal_load_caps(nodes: list[dict], nets: list[dict]) -> None:
    """18pF load caps on XTAL1 and XTAL2 nets if not already present.

    Detection order:
    1. Scan nets whose ID or label contains "xtal1"/"xtal2".
    2. Fall back to scanning non-passive node pins by pin ID *or* pin label.
    Skips adding a cap if a C-prefixed node is already on that net.
    """
    gnd_net = _find_gnd_net(nets)
    if gnd_net is None:
        return

    # --- Step 1: locate XTAL nets by net ID / label ---
    xtal_nets: dict[str, str] = {}
    for net in nets:
        nid_lower = net["id"].lower()
        lbl_lower = (net.get("label") or "").lower()
        for name in ("xtal1", "xtal2"):
            if name not in xtal_nets and (name in nid_lower or name in lbl_lower):
                xtal_nets[name.upper()] = net["id"]

    # --- Step 2: fall back to scanning pin IDs and labels ---
    if len(xtal_nets) < 2:
        for node in nodes:
            if node.get("type") == "passive":
                continue
            for pin in node.get("pins", []):
                pid = pin["id"].upper()
                plabel = pin.get("label", "").upper()
                conn = f"{node['id']}.{pin['id']}"
                for xtal_name in ("XTAL1", "XTAL2"):
                    if xtal_name in xtal_nets:
                        continue
                    if xtal_name in pid or xtal_name in plabel:
                        net_id = _net_for_conn(nets, conn)
                        if net_id is None:
                            net_id = f"net_{xtal_name.lower()}"
                            _ensure_net(nets, net_id, xtal_name, "signal", [conn])
                        xtal_nets[xtal_name] = net_id

    # --- Add caps where missing ---
    node_ids = {n["id"] for n in nodes}
    for xtal_name, net_id in xtal_nets.items():
        cap_id = f"C_{xtal_name}_LOAD"
        if _node_exists(nodes, cap_id):
            continue
        if _net_has_capacitor(nets, node_ids, net_id):
            continue  # Cap already present (e.g. Claude added it)
        nodes.append(_capacitor(cap_id, f"18pF {xtal_name} load cap"))
        node_ids.add(cap_id)
        _add_to_net(nets, net_id, f"{cap_id}.+")
        _add_to_net(nets, gnd_net, f"{cap_id}.-")


def add_reset_pullup(nodes: list[dict], nets: list[dict]) -> None:
    """10kohm pull-up to VCC on the RESET pin of every MCU."""
    vcc_net = _find_power_net(nets)
    if vcc_net is None:
        return

    original_ids = frozenset(n["id"] for n in nodes)

    for node in nodes:
        if node.get("type") != "microcontroller":
            continue
        for pin in node.get("pins", []):
            if pin["id"].upper() not in ("RESET", "RST", "/RESET", "NRST"):
                continue
            res_id = f"R_RESET_{node['id']}"
            if _node_exists(nodes, res_id):
                break
            conn = f"{node['id']}.{pin['id']}"
            reset_net = _net_for_conn(nets, conn)
            if reset_net is None:
                reset_net = f"net_reset_{node['id'].lower()}"
                _ensure_net(nets, reset_net, "RESET", "signal", [conn])
            # Skip if the reset net already has an R-prefixed pull-up.
            if _net_has_node_prefix(nets, original_ids, reset_net, "R"):
                break
            nodes.append(_resistor(res_id, "10kohm RESET pull-up"))
            _add_to_net(nets, vcc_net, f"{res_id}.1")
            _add_to_net(nets, reset_net, f"{res_id}.2")
            break


def add_aref_decoupling(nodes: list[dict], nets: list[dict]) -> None:
    """100nF from AREF to GND on AVR MCUs (any MCU with an AREF pin)."""
    gnd_net = _find_gnd_net(nets)
    if gnd_net is None:
        return

    original_ids = frozenset(n["id"] for n in nodes)

    for node in nodes:
        if node.get("type") != "microcontroller":
            continue
        for pin in node.get("pins", []):
            if pin["id"].upper() != "AREF":
                continue
            cap_id = f"C_AREF_{node['id']}"
            if _node_exists(nodes, cap_id):
                break
            conn = f"{node['id']}.{pin['id']}"
            aref_net = _net_for_conn(nets, conn)
            if aref_net is None:
                aref_net = f"net_aref_{node['id'].lower()}"
                _ensure_net(nets, aref_net, "AREF", "signal", [conn])
            # Skip if the AREF net already has a decoupling cap.
            if _net_has_node_prefix(nets, original_ids, aref_net, "C"):
                break
            nodes.append(_capacitor(cap_id, "100nF AREF decoupling"))
            _add_to_net(nets, aref_net, f"{cap_id}.+")
            _add_to_net(nets, gnd_net, f"{cap_id}.-")
            break


def add_avcc_filter(nodes: list[dict], nets: list[dict]) -> None:
    """10ohm resistor + 100nF cap LC filter between VCC and AVCC on AVR MCUs."""
    gnd_net = _find_gnd_net(nets)
    vcc_net = _find_power_net(nets)
    if gnd_net is None or vcc_net is None:
        return

    for node in nodes:
        if node.get("type") != "microcontroller":
            continue
        for pin in node.get("pins", []):
            if pin["id"].upper() != "AVCC":
                continue
            res_id = f"R_AVCC_{node['id']}"
            cap_id = f"C_AVCC_{node['id']}"
            if _node_exists(nodes, res_id):
                break

            conn = f"{node['id']}.{pin['id']}"
            filt_net_id = f"net_avcc_filt_{node['id'].lower()}"

            # Move AVCC pin off whatever net it's currently on (usually raw VCC)
            _remove_from_net(nets, conn)

            _ensure_net(nets, filt_net_id, "AVCC Filter", "power", [conn])
            nodes.append(_resistor(res_id, "10ohm AVCC filter resistor"))
            nodes.append(_capacitor(cap_id, "100nF AVCC filter cap"))
            _add_to_net(nets, vcc_net, f"{res_id}.1")
            _add_to_net(nets, filt_net_id, f"{res_id}.2")
            _add_to_net(nets, filt_net_id, f"{cap_id}.+")
            _add_to_net(nets, gnd_net, f"{cap_id}.-")
            break


def add_led_resistors(nodes: list[dict], nets: list[dict]) -> None:
    """330ohm current-limiting resistor in series with each LED's anode."""
    node_map = {n["id"]: n for n in nodes}

    for node in list(nodes):
        nid = node["id"]
        # Skip non-LED passives (resistors, caps) but allow D-prefixed passives (LEDs).
        if node.get("type") == "passive" and not nid.upper().startswith("D"):
            continue

        label = (node.get("label") or "").upper()
        is_led = "LED" in label or (
            nid.startswith("D") and not any(x in label for x in ("DIODE", "SCHOTTKY", "ZENER", "RECTIFIER"))
        )
        if not is_led:
            continue

        anode_pin = next(
            (p["id"] for p in node.get("pins", []) if p["id"].upper() in ("A", "ANODE", "+", "1")),
            None,
        )
        if anode_pin is None:
            continue

        res_id = f"R_LED_{nid}"
        if _node_exists(nodes, res_id):
            continue

        conn = f"{nid}.{anode_pin}"
        signal_net = _net_for_conn(nets, conn)
        if signal_net is None:
            continue

        # Skip if the anode net already has an R-prefixed passive (existing series resistor).
        net_obj = next((n for n in nets if n["id"] == signal_net), None)
        if net_obj:
            if any(
                c.split(".", 1)[0].startswith("R") and c.split(".", 1)[0] in node_map
                for c in net_obj.get("connections", [])
            ):
                continue

        # Insert resistor: signal_net → R_LED.1 → R_LED.2 → new_anode_net → LED.A
        anode_net_id = f"net_led_{nid.lower()}_a"
        _remove_from_net(nets, conn)
        _ensure_net(nets, anode_net_id, f"LED {nid} anode", "signal", [conn])
        nodes.append(_resistor(res_id, "330ohm LED current-limiting resistor"))
        node_map[res_id] = nodes[-1]
        _add_to_net(nets, signal_net, f"{res_id}.1")
        _add_to_net(nets, anode_net_id, f"{res_id}.2")


def add_button_pullup(nodes: list[dict], nets: list[dict]) -> None:
    """10kohm pull-up + 100nF debounce cap for buttons and switches."""
    vcc_net = _find_power_net(nets)
    gnd_net = _find_gnd_net(nets)
    if vcc_net is None or gnd_net is None:
        return

    node_map = {n["id"]: n for n in nodes}

    for node in list(nodes):
        if node.get("type") == "passive":
            continue
        nid = node["id"]
        label = (node.get("label") or "").upper()
        is_btn = (
            nid.upper().startswith("SW")
            or "BUTTON" in label
            or "BTN" in label
            or "TACTILE" in label
            or "PUSHBUTTON" in label
            or (label == "SWITCH")
        )
        if not is_btn:
            continue

        # A button with one side tied to VCC is active-high and needs a
        # pull-DOWN; adding a pull-up there would fight the wiring. Only
        # active-low (GND-side or floating-return) buttons get a pull-up.
        if any(
            _net_for_conn(nets, f"{nid}.{p['id']}") == vcc_net
            for p in node.get("pins", [])
        ):
            continue

        res_id = f"R_BTN_{nid}"
        if _node_exists(nodes, res_id):
            continue

        # Find the signal pin: the pin connected to a non-GND, non-VCC signal net.
        # Avoids picking the GND side of the button as the "output".
        sig_net = None
        out_pin = None
        for p in node.get("pins", []):
            conn_check = f"{nid}.{p['id']}"
            net_id = _net_for_conn(nets, conn_check)
            if net_id and net_id != gnd_net and net_id != vcc_net:
                sig_net = net_id
                out_pin = p["id"]
                break

        # Fallback: prefer pin IDs commonly used as the output/NO contact.
        if out_pin is None:
            out_pin = next(
                (p["id"] for p in node.get("pins", []) if p["id"].upper() in ("2", "NO", "OUT", "B")),
                node["pins"][-1]["id"] if node.get("pins") else None,
            )
            if out_pin is not None:
                conn = f"{nid}.{out_pin}"
                sig_net = _net_for_conn(nets, conn)

        if out_pin is None or sig_net is None:
            continue

        # Skip if the signal net already has an R-prefixed passive (existing pull-up).
        net_obj = next((n for n in nets if n["id"] == sig_net), None)
        if net_obj and any(
            c.split(".", 1)[0].startswith("R") and c.split(".", 1)[0] in node_map
            for c in net_obj.get("connections", [])
        ):
            continue

        cap_id = f"C_BTN_{nid}"
        nodes.append(_resistor(res_id, "10kohm button pull-up"))
        nodes.append(_capacitor(cap_id, "100nF button debounce cap"))
        node_map[res_id] = nodes[-2]
        node_map[cap_id] = nodes[-1]
        _add_to_net(nets, vcc_net, f"{res_id}.1")
        _add_to_net(nets, sig_net, f"{res_id}.2")
        _add_to_net(nets, sig_net, f"{cap_id}.+")
        _add_to_net(nets, gnd_net, f"{cap_id}.-")


# ─────────────────────────────────────────────────────────────────────────────
# Relay / switched-load / ADC-domain helpers
# ─────────────────────────────────────────────────────────────────────────────

import re as _re

_ADC_RE = _re.compile(r"(^|[^A-Z])A[0-7]([^0-9]|$)|ADC")


def _find_3v3_net(nets: list[dict]) -> str | None:
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if "3V3" in lbl or "3.3V" in lbl:
            return net["id"]
    return None


def _ensure_3v3_rail_from_pin(nodes: list[dict], nets: list[dict]) -> str | None:
    """Create (or find) a 3.3V rail sourced from a regulated 3V3 OUTPUT pin.

    Many 5V-fed boards (RP2040, ESP) regulate 3.3V internally and expose it on a
    `3V3` power_out pin that Claude often leaves unconnected. When no 3.3V net
    exists, promote that pin to the 3.3V rail so ADC-domain sensors have somewhere
    correct to bind. Returns the net id, or None if no 3V3 source pin exists.
    """
    for node in nodes:
        for pin in node.get("pins", []):
            if pin.get("type") != "power_out":
                continue
            pid = pin["id"].upper()
            plbl = (pin.get("label") or "").upper()
            if not any(tok in pid or tok in plbl for tok in ("3V3", "3.3V")):
                continue
            conn = f"{node['id']}.{pin['id']}"
            existing = _net_for_conn(nets, conn)
            if existing:
                return existing
            _ensure_net(nets, "net_3v3", "3.3V", "power", [conn])
            return "net_3v3"
    return None


def _find_5v_net(nets: list[dict]) -> str | None:
    """The 5V rail, explicitly excluding an unregulated VIN/RAW input.

    A 5V relay coil on a 9-12V+ VIN net cooks, so the 5V rail must be found by
    its own label and VIN never substituted for it.
    """
    for net in nets:
        lbl = (net.get("label") or "").upper()
        if "5V" in lbl and not any(x in lbl for x in ("VIN", "INPUT", "RAW")):
            return net["id"]
    return None


def _is_high_rail(nets: list[dict], net_id: str | None) -> bool:
    """True if net_id is a 5V/VIN-class rail an ADC pin must not be exposed to."""
    if net_id is None:
        return False
    for net in nets:
        if net["id"] == net_id:
            lbl = (net.get("label") or "").upper()
            return any(x in lbl for x in ("5V", "VIN", "RAW", "INPUT", "9V", "12V", "24V"))
    return False


def _net_type(nets: list[dict], net_id: str | None) -> str:
    for net in nets:
        if net["id"] == net_id:
            return (net.get("type") or "").lower()
    return ""


def _is_ground_net(nets: list[dict], net_id: str | None) -> bool:
    if net_id is None:
        return False
    if _net_type(nets, net_id) in ("ground", "gnd"):
        return True
    for net in nets:
        if net["id"] == net_id:
            lbl = (net.get("label") or "").upper()
            return "GND" in lbl or "GROUND" in lbl or "VSS" in lbl
    return False


def _is_power_net(nets: list[dict], net_id: str | None) -> bool:
    return net_id is not None and _net_type(nets, net_id) == "power"


def _is_relay(node: dict) -> bool:
    if node.get("type") == "relay":
        return True
    lbl = (node.get("label") or "").lower()
    return "relay" in lbl or "g5q" in lbl


_INDUCTIVE_TYPES = {"motor", "pump", "fan", "solenoid", "valve", "actuator"}
_INDUCTIVE_KW = ("motor", "pump", "fan", "solenoid", "valve")


def _is_inductive_load(node: dict) -> bool:
    if node.get("type") in _INDUCTIVE_TYPES:
        return True
    lbl = (node.get("label") or "").lower()
    return any(k in lbl for k in _INDUCTIVE_KW)


def _load_terminals(node: dict) -> tuple[str, str] | None:
    """Return (positive_pin_id, negative_pin_id) for a 2-terminal load."""
    pos = neg = None
    for pin in node.get("pins", []):
        pid = pin["id"].upper()
        plbl = (pin.get("label") or "").upper()
        if pos is None and (pid in ("P", "+", "POS", "VCC", "V+") or plbl in ("+", "POS", "V+")):
            pos = pin["id"]
        if neg is None and (pid in ("N", "-", "NEG", "GND", "V-") or plbl in ("-", "NEG", "V-")):
            neg = pin["id"]
    pins = node.get("pins", [])
    if pos is None and len(pins) == 2:
        pos = pins[0]["id"]
    if neg is None and len(pins) == 2:
        neg = pins[1]["id"]
    if pos is None or neg is None or pos == neg:
        return None
    return pos, neg


# ─────────────────────────────────────────────────────────────────────────────
# Rule: ADC voltage domain
# ─────────────────────────────────────────────────────────────────────────────

def bind_adc_sensor_supply_to_3v3(nodes: list[dict], nets: list[dict]) -> None:
    """Bind an analog sensor's supply to 3.3V when its output drives an MCU ADC.

    MCU ADC pins (e.g. RP2040, ATmega) are 3.3V-domain and not 5V tolerant, so a
    sensor feeding one must be powered from 3.3V, not 5V.

    NOTE: this assumes the sensor can run at 3.3V (true for the common 3.3-5V
    capacitive/analog parts). A genuinely 5V-only sensor would instead need
    output level conditioning, but the netlist schema carries no supply-voltage
    field to tell them apart, so a 3.3V rebind is the pragmatic default.

    If the design has no 3.3V net yet (common on 5V-fed RP2040/ESP boards whose
    regulated 3V3 output pin is left dangling), the rail is sourced from that
    MCU 3V3 output pin rather than giving up. With no 3.3V source at all the rule
    leaves the sensor alone (the ADC is presumably a 5V-tolerant domain).
    """
    adc_conns: set[str] = set()
    for node in nodes:
        if node.get("type") != "microcontroller":
            continue
        for pin in node.get("pins", []):
            pid = pin["id"].upper()
            plbl = (pin.get("label") or "").upper()
            if pin.get("type") == "analog_in" or _ADC_RE.search(pid) or _ADC_RE.search(plbl):
                adc_conns.add(f"{node['id']}.{pin['id']}")
    if not adc_conns:
        return

    v3_net = _find_3v3_net(nets) or _ensure_3v3_rail_from_pin(nodes, nets)
    if v3_net is None:
        return

    adc_nets = {
        net["id"] for net in nets
        if any(c in adc_conns for c in net.get("connections", []))
    }

    for node in nodes:
        if node.get("type") != "sensor":
            continue
        on_adc = any(
            _net_for_conn(nets, f"{node['id']}.{p['id']}") in adc_nets
            for p in node.get("pins", [])
        )
        if not on_adc:
            continue
        supply_pin = _pick_supply_pin(node)
        if supply_pin is None:
            continue
        conn = f"{node['id']}.{supply_pin['id']}"
        cur_net = _net_for_conn(nets, conn)
        if cur_net == v3_net or not _is_high_rail(nets, cur_net):
            continue
        _remove_from_net(nets, conn)
        _add_to_net(nets, v3_net, conn)
        # Bring the sensor's own decoupling cap along, so it isn't stranded on the
        # old rail and add_decoupling_caps doesn't synthesize a duplicate on 3.3V.
        _relocate_decoupling_for_owner(nodes, nets, node["id"], cur_net, v3_net)


def _relocate_decoupling_for_owner(nodes: list[dict], nets: list[dict],
                                   owner_id: str, old_net: str, new_net: str) -> None:
    """Move any decoupling cap labelled for `owner_id` from old_net to new_net.

    Only the pin sitting on old_net is moved (the other stays on GND), so a cap
    bridging the old rail to ground re-bridges the new rail to ground.
    """
    for cap in nodes:
        cid = cap["id"]
        if not (cid.upper().startswith("C") or cap.get("type") in ("capacitor", "passive")):
            continue
        if owner_id not in (cap.get("label") or ""):
            continue
        for p in cap.get("pins", []):
            c = f"{cid}.{p['id']}"
            if _net_for_conn(nets, c) == old_net:
                _remove_from_net(nets, c)
                _add_to_net(nets, new_net, c)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: resolve a hybrid relay to a single discrete model
# ─────────────────────────────────────────────────────────────────────────────

_RELAY_CONTACTS = ("COM", "NO", "NC")
_RELAY_MODULE_LOGIC = ("VCC", "VDD", "IN", "CONTROL", "CTRL", "TRIG", "SIG")


def resolve_relay_to_discrete(nodes: list[dict], nets: list[dict]) -> None:
    """Collapse a hybrid relay (module VCC/IN/GND + contacts) to a coil + contacts.

    A bare G5Q-14 is a discrete relay, so module-style logic pins are removed and
    replaced with an explicit coil. Crucially this REWIRES rather than just
    deleting: the GPIO that drove the old IN pin is moved onto the new coil-
    (so add_relay_driver can insert a MOSFET between them), and coil+ is bound to
    the 5V rail. Every connection string referencing a removed pin is dropped, so
    no dangling node.pin refs remain.
    """
    five_v = _find_5v_net(nets)

    for node in nodes:
        if not _is_relay(node):
            continue
        nid = node["id"]
        pins = node.get("pins", [])
        upper = {p["id"].upper() for p in pins}
        has_contacts = bool(upper & set(_RELAY_CONTACTS))
        has_coil = any("COIL" in u for u in upper)
        module_logic = [p for p in pins if p["id"].upper() in _RELAY_MODULE_LOGIC]
        # Only a hybrid (module logic pins + real contacts, no explicit coil) needs
        # collapsing. A relay already modeled with a coil is left untouched.
        if has_coil or not has_contacts or not module_logic:
            continue

        # Net the GPIO drove through the module IN pin becomes the coil-control net.
        in_pin = next(
            (p for p in pins if p["id"].upper() in ("IN", "CONTROL", "CTRL", "TRIG", "SIG")),
            None,
        )
        ctrl_net = _net_for_conn(nets, f"{nid}.{in_pin['id']}") if in_pin else None

        # Drop every module-side pin; keep only contacts.
        kept = []
        for p in pins:
            if p["id"].upper() in _RELAY_CONTACTS:
                kept.append(p)
            else:
                _remove_from_net(nets, f"{nid}.{p['id']}")

        coil_p = {"id": "COIL+", "label": "COIL+", "type": "power_in", "side": "left"}
        coil_n = {"id": "COIL-", "label": "COIL-", "type": "other", "side": "left"}
        node["pins"] = [coil_p, coil_n] + kept

        # coil+ -> 5V rail (never VIN).
        if five_v:
            _add_to_net(nets, five_v, f"{nid}.COIL+")
        # coil- inherits the old control net so the GPIO still reaches the coil
        # side; add_relay_driver then inserts the MOSFET on this net.
        if ctrl_net:
            _add_to_net(nets, ctrl_net, f"{nid}.COIL-")
        else:
            _ensure_net(nets, f"net_coil_{nid.lower()}", "Coil Low Side", "signal", [f"{nid}.COIL-"])


def add_relay_driver(nodes: list[dict], nets: list[dict]) -> None:
    """Insert a logic-level N-MOSFET + flyback when a GPIO drives a relay coil.

    A 3.3V GPIO cannot sink a 5V coil directly. Where a relay coil- shares a net
    with an MCU GPIO, this lifts the GPIO onto a gate-drive net (series resistor +
    pull-down), puts the MOSFET drain on coil-, source on GND, and adds a flyback
    diode across the coil (cathode on coil+, anode on coil-).
    """
    gnd_net = _find_gnd_net(nets)
    if gnd_net is None:
        return

    mcu_ids = {n["id"] for n in nodes if n.get("type") == "microcontroller"}

    for node in nodes:
        if not _is_relay(node):
            continue
        nid = node["id"]
        q_id = f"Q_RELAY_{nid}"
        if _node_exists(nodes, q_id):
            continue
        coil_n_pin = next((p for p in node.get("pins", []) if p["id"].upper() in ("COIL-", "COIL_N")), None)
        coil_p_pin = next((p for p in node.get("pins", []) if p["id"].upper() in ("COIL+", "COIL_P")), None)
        if coil_n_pin is None or coil_p_pin is None:
            continue

        coil_lo_net = _net_for_conn(nets, f"{nid}.{coil_n_pin['id']}")
        coil_hi_net = _net_for_conn(nets, f"{nid}.{coil_p_pin['id']}")
        if coil_lo_net is None:
            continue

        # Only drive the coil if a GPIO is wired straight to coil-. A coil already
        # going to a transistor drain (no MCU pin on the net) is left alone.
        gpio_conns = [
            c for c in _net_conns_list(nets, coil_lo_net)
            if c.split(".", 1)[0] in mcu_ids
        ]
        if not gpio_conns:
            # No direct GPIO: just guarantee the coil flyback exists.
            _ensure_coil_flyback(nodes, nets, nid, coil_hi_net, coil_lo_net)
            continue

        # Lift the GPIO(s) off the coil net onto a fresh gate-drive net.
        gate_net = f"net_relay_gate_{nid.lower()}"
        for gc in gpio_conns:
            _remove_from_net(nets, gc)
        res_id = f"R_RELAY_{nid}"          # series gate resistor
        gpd_id = f"R_RELAY_PD_{nid}"       # gate pull-down
        nodes.append(_resistor(res_id, "100ohm relay gate resistor"))
        nodes.append(_resistor(gpd_id, "100kohm relay gate pull-down"))
        # GPIO conns were removed from the coil net; put them on their own drive
        # net alongside the series resistor input. GPIO -> R_RELAY.1 ;
        # R_RELAY.2 -> gate_net -> MOSFET gate.
        drive_net = f"net_relay_drv_{nid.lower()}"
        _ensure_net(nets, drive_net, "Relay Drive", "signal", list(gpio_conns) + [f"{res_id}.1"])
        _ensure_net(nets, gate_net, "Relay Gate", "signal", [f"{res_id}.2", f"{gpd_id}.1"])
        _add_to_net(nets, gnd_net, f"{gpd_id}.2")

        # MOSFET: gate on gate_net, drain on coil-, source on GND.
        q = _passive_node(q_id, "Logic-level N-MOSFET (relay driver)", [
            {"id": "G", "label": "G", "type": "digital_in", "side": "left"},
            {"id": "D", "label": "D", "type": "other", "side": "right"},
            {"id": "S", "label": "S", "type": "ground", "side": "bottom"},
        ])
        q["type"] = "mosfet_n"
        nodes.append(q)
        _add_to_net(nets, gate_net, f"{q_id}.G")
        _add_to_net(nets, coil_lo_net, f"{q_id}.D")
        _add_to_net(nets, gnd_net, f"{q_id}.S")

        _ensure_coil_flyback(nodes, nets, nid, coil_hi_net, coil_lo_net)


def _ensure_coil_flyback(nodes: list[dict], nets: list[dict], relay_id: str,
                         coil_hi_net: str | None, coil_lo_net: str | None) -> None:
    """Add D_RELAY_<id> across the coil if no diode already bridges its two nets."""
    if coil_hi_net is None or coil_lo_net is None:
        return
    d_id = f"D_RELAY_{relay_id}"
    if _node_exists(nodes, d_id):
        return
    node_ids = {n["id"] for n in nodes}
    # Skip if some diode already bridges the coil's two nets.
    on_hi = {c.split(".", 1)[0] for c in _net_conns_list(nets, coil_hi_net)
             if c.split(".", 1)[0] in node_ids and c.split(".", 1)[0].startswith("D")}
    on_lo = {c.split(".", 1)[0] for c in _net_conns_list(nets, coil_lo_net)
             if c.split(".", 1)[0] in node_ids and c.split(".", 1)[0].startswith("D")}
    if on_hi & on_lo:
        return
    diode = _passive_node(d_id, "Coil flyback diode", [
        {"id": "A", "label": "Anode", "type": "other", "side": "left"},
        {"id": "K", "label": "Cathode", "type": "other", "side": "right"},
    ])
    diode["type"] = "diode"
    nodes.append(diode)
    _add_to_net(nets, coil_hi_net, f"{d_id}.K")   # cathode -> coil+ (supply)
    _add_to_net(nets, coil_lo_net, f"{d_id}.A")   # anode   -> coil- (drain)


def _net_conns_list(nets: list[dict], net_id: str | None) -> list[str]:
    for net in nets:
        if net["id"] == net_id:
            return list(net.get("connections") or [])
    return []


# ─────────────────────────────────────────────────────────────────────────────
# Rule: flyback diode must sit on its load's own two nets
# ─────────────────────────────────────────────────────────────────────────────

def fix_flyback_diode_nets(nodes: list[dict], nets: list[dict]) -> None:
    """Force each inductive load's flyback diode onto the load's two terminals.

    Cathode lands on the load's positive/switched net, anode on its negative/
    return net. A diode found on unrelated nets is rerouted. Diodes named
    D_RELAY_* are owned by add_relay_driver and skipped here so the two rules do
    not fight over the same part.
    """
    diodes = [
        n for n in nodes
        if (n.get("type") == "diode" or n["id"].upper().startswith("D"))
        and not n["id"].upper().startswith("D_RELAY")
        and {p["id"].upper() for p in n.get("pins", [])} >= {"A", "K"}
    ]
    if not diodes:
        return
    used: set[str] = set()

    for load in nodes:
        if not _is_inductive_load(load):
            continue
        terms = _load_terminals(load)
        if terms is None:
            continue
        pos_pin, neg_pin = terms
        pos_net = _net_for_conn(nets, f"{load['id']}.{pos_pin}")
        neg_net = _net_for_conn(nets, f"{load['id']}.{neg_pin}")
        if pos_net is None or neg_net is None or pos_net == neg_net:
            continue

        # Already covered by a diode bridging exactly these two nets?
        if _diode_bridges(nets, nodes, pos_net, neg_net):
            continue
        # Otherwise claim an unassigned flyback diode and reroute it.
        diode = next((d for d in diodes if d["id"] not in used), None)
        if diode is None:
            continue
        used.add(diode["id"])
        did = diode["id"]
        a_pin = next(p["id"] for p in diode["pins"] if p["id"].upper() == "A")
        k_pin = next(p["id"] for p in diode["pins"] if p["id"].upper() == "K")
        _remove_from_net(nets, f"{did}.{a_pin}")
        _remove_from_net(nets, f"{did}.{k_pin}")
        _add_to_net(nets, pos_net, f"{did}.{k_pin}")   # cathode -> positive/switched
        _add_to_net(nets, neg_net, f"{did}.{a_pin}")   # anode   -> return


def _diode_bridges(nets: list[dict], nodes: list[dict], net_a: str, net_b: str) -> bool:
    node_ids = {n["id"] for n in nodes}
    on_a = {c.split(".", 1)[0] for c in _net_conns_list(nets, net_a)
            if c.split(".", 1)[0] in node_ids and c.split(".", 1)[0].upper().startswith("D")}
    on_b = {c.split(".", 1)[0] for c in _net_conns_list(nets, net_b)
            if c.split(".", 1)[0] in node_ids and c.split(".", 1)[0].upper().startswith("D")}
    return bool(on_a & on_b)


# ─────────────────────────────────────────────────────────────────────────────
# Rule: rewire a hardwired load so the relay actually switches it
# ─────────────────────────────────────────────────────────────────────────────

def repair_switched_load_loop(nodes: list[dict], nets: list[dict]) -> None:
    """Rewire a load Claude hardwired across a rail so the relay switches it.

    The model intermittently wires an inductive load permanently across a power
    rail and ground while leaving the relay's COM/NO contacts shorted onto a stub
    net that reaches no load — the relay switches nothing and the load is always
    on. This rewires to high-side switching: COM is moved onto the load's own
    rail, NO carries the load's positive terminal, and the return stays on ground,
    so closing the contacts energises the load.

    REWIRE, don't delete: the load keeps its original supply rail (its voltage
    domain isn't second-guessed) and the existing NO/COM stub becomes the switched
    net. Untouched: a relay already switching a load (a contact net already reaches
    a load terminal) and low-side designs (the load return is not on ground).
    """
    loads = [n for n in nodes if _is_inductive_load(n)]
    if not loads:
        return

    for relay in nodes:
        if not _is_relay(relay):
            continue
        rid = relay["id"]
        com_net = _net_for_conn(nets, f"{rid}.COM")
        no_net = _net_for_conn(nets, f"{rid}.NO")
        if com_net is None and no_net is None:
            continue
        contact_nets = {n for n in (com_net, no_net) if n}

        hardwired = None  # (load_node, pos_pin, rail_net)
        already_switching = False
        for load in loads:
            terms = _load_terminals(load)
            if terms is None:
                continue
            pos_net = _net_for_conn(nets, f"{load['id']}.{terms[0]}")
            neg_net = _net_for_conn(nets, f"{load['id']}.{terms[1]}")
            if contact_nets & {pos_net, neg_net}:
                already_switching = True
                break
            # Hardwired across a rail: positive on a power net, return on ground.
            if (hardwired is None
                    and _is_power_net(nets, pos_net)
                    and _is_ground_net(nets, neg_net)):
                hardwired = (load, terms[0], pos_net)
        if already_switching or hardwired is None:
            continue

        load, pos_pin, rail_net = hardwired
        # COM <- the load's own rail.
        _remove_from_net(nets, f"{rid}.COM")
        _add_to_net(nets, rail_net, f"{rid}.COM")
        # The NO stub becomes the switched net; create one if NO is unconnected.
        switched_net = no_net
        if switched_net is None:
            switched_net = f"net_{rid.lower()}_switched"
            _ensure_net(nets, switched_net, "SWITCHED", "signal", [f"{rid}.NO"])
        # Lift the load positive off the rail onto the switched net.
        _remove_from_net(nets, f"{load['id']}.{pos_pin}")
        _add_to_net(nets, switched_net, f"{load['id']}.{pos_pin}")


# ─────────────────────────────────────────────────────────────────────────────
# Semantic validation: switched-load loop completeness
# ─────────────────────────────────────────────────────────────────────────────

def validate_switched_loads(nodes: list[dict], nets: list[dict]) -> tuple[list[str], list[str]]:
    """Check that every relay-switched load forms a closed supply->load->ground loop.

    Returns (errors, warnings). The loop is accepted in EITHER orientation:
      high-side: supply -> COM, NO -> load+, load- -> GND
      low-side:  supply -> load+, load- -> COM, NO -> GND
    so COM is never pinned to the supply role.

    Channel split: genuine miswiring (a contact/return on a plain signal net, or
    NO/COM not reaching any load) is an error; a loop left open only because the
    design has no load node yet (WIP) is a warning.
    """
    errors: list[str] = []
    warnings: list[str] = []

    loads = [n for n in nodes if _is_inductive_load(n)]

    for relay in nodes:
        if not _is_relay(relay):
            continue
        rid = relay["id"]
        com_net = _net_for_conn(nets, f"{rid}.COM")
        no_net = _net_for_conn(nets, f"{rid}.NO")
        if com_net is None and no_net is None:
            continue  # relay without standard contacts wired — not our concern
        contact_nets = {n for n in (com_net, no_net) if n}

        switched = []
        for load in loads:
            terms = _load_terminals(load)
            if terms is None:
                continue
            pos = _net_for_conn(nets, f"{load['id']}.{terms[0]}")
            neg = _net_for_conn(nets, f"{load['id']}.{terms[1]}")
            if contact_nets & {pos, neg}:
                switched.append((load["id"], pos, neg))

        if not switched:
            if loads:
                errors.append(
                    f"Relay {rid!r} switched-load loop open: contacts COM/NO reach no load terminal"
                )
            else:
                warnings.append(
                    f"Relay {rid!r} has no load wired to its contacts yet (incomplete design)"
                )
            continue

        for load_id, pos, neg in switched:
            path_nets = contact_nets | {pos, neg}
            has_power = any(_is_power_net(nets, n) for n in path_nets)
            has_gnd = any(_is_ground_net(nets, n) for n in path_nets)
            if not has_power:
                errors.append(
                    f"Relay {rid!r} switched load {load_id!r} not closed: "
                    f"no supply (power net) on the COM/NO/load path"
                )
            if not has_gnd:
                errors.append(
                    f"Relay {rid!r} switched load {load_id!r} return is not on ground"
                )

    return errors, warnings


# ─────────────────────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────────────────────

def fix_battery_to_mcu_connection(nodes: list[dict], nets: list[dict]) -> None:
    """Reroute any net that connects a battery positive pin directly to an MCU.

    If Claude wires a CR2032/battery positive pin straight to an MCU power
    pin (e.g. a hallucinated VIN pin), this rule finds the LDO IN pin and
    moves the battery connection there instead. Ground nets are never touched.
    """
    # Battery detection: match on type OR on node ID prefix (BT) OR on label keywords.
    # Claude may return type "battery", "power", or even "other" for a coin cell.
    battery_labels = ("cr2032", "battery", "cell", "lipo", "lion", "alkaline", "coin")
    mcu_types = {"microcontroller"}

    battery_ids = {
        n["id"] for n in nodes
        if n.get("type") == "battery"
        or n["id"].upper().startswith("BT")
        or any(kw in (n.get("label") or "").lower() for kw in battery_labels)
    }
    mcu_ids = {n["id"] for n in nodes if n.get("type") in mcu_types}

    _log.info(
        "[fix_battery] nodes=%s battery_ids=%s mcu_ids=%s",
        [n["id"] for n in nodes],
        sorted(battery_ids),
        sorted(mcu_ids),
    )

    if not battery_ids or not mcu_ids:
        _log.info("[fix_battery] early exit: battery_ids=%s mcu_ids=%s", battery_ids, mcu_ids)
        return

    # Build a set of positive pins per battery node (exclude ground/negative pins)
    _NEGATIVE_PIN_IDS = {"-", "gnd", "neg", "cathode", "vss"}
    bat_positive_pins: set[str] = set()
    for node in nodes:
        if node["id"] not in battery_ids:
            continue
        for pin in node.get("pins", []):
            if pin["id"].lower() not in _NEGATIVE_PIN_IDS and pin.get("type") != "ground":
                bat_positive_pins.add(f"{node['id']}.{pin['id']}")

    _log.info("[fix_battery] bat_positive_pins=%s", sorted(bat_positive_pins))

    if not bat_positive_pins:
        return

    # Find the regulator IN pin. Only consider nodes that actually look like a
    # regulator (type "power" or a regulator-ish label) — a bare IN/VIN pin is
    # not enough, or a motor driver's VIN would be mistaken for an LDO input.
    regulator_keywords = ("ldo", "regulator", "vreg", "buck", "boost", "converter")

    def _is_regulator(node: dict) -> bool:
        label = (node.get("label") or "").lower()
        return node.get("type") == "power" or any(kw in label for kw in regulator_keywords)

    ldo_in_conn: str | None = None
    for node in nodes:
        if node["id"] in battery_ids or node["id"] in mcu_ids:
            continue
        if not _is_regulator(node):
            continue
        for pin in node.get("pins", []):
            if pin["id"].upper() in ("IN", "VIN", "INPUT"):
                ldo_in_conn = f"{node['id']}.{pin['id']}"
                break
        if ldo_in_conn:
            break

    _log.info("[fix_battery] ldo_in_conn=%s", ldo_in_conn)

    if ldo_in_conn is None:
        return

    ldo_net_id: str | None = _net_for_conn(nets, ldo_in_conn)

    for net in nets:
        conns: list = net.get("connections") or []
        # Only act on nets that carry a battery POSITIVE pin AND an MCU pin
        bat_pos_here = [c for c in conns if c in bat_positive_pins]
        mcu_conns = [c for c in conns if c.split(".", 1)[0] in mcu_ids]
        if not bat_pos_here or not mcu_conns:
            continue
        _log.info(
            "[fix_battery] Fixing battery connection: [%s] -> [%s] (moving %s to ldo net %s)",
            net["id"], ldo_net_id, bat_pos_here, ldo_in_conn,
        )
        # Move battery positive pins to the LDO net
        for bc in bat_pos_here:
            conns.remove(bc)
            if ldo_net_id:
                _add_to_net(nets, ldo_net_id, bc)
            else:
                # LDO IN not yet on any net — attach it to this net and keep bc here
                ldo_net_id = net["id"]
                conns.append(bc)
                _add_to_net(nets, ldo_net_id, ldo_in_conn)
        # Drop any hallucinated MCU VIN pins from the net and the node's pin list
        for mc in mcu_conns:
            node_id, pin_id = mc.split(".", 1)
            if pin_id.upper() in ("VIN", "INPUT"):
                if mc in conns:
                    conns.remove(mc)
                mcu_node = next((n for n in nodes if n["id"] == node_id), None)
                if mcu_node:
                    mcu_node["pins"] = [
                        p for p in mcu_node.get("pins", [])
                        if p["id"] != pin_id
                    ]


# Order matters: the battery reroute runs first so power nets are correct
# before any passives bind to them; ADC rebind / relay normalization / relay
# driver / flyback fix run before the generic passives so rails (3.3V, 5V coil,
# switched-load nets) are settled before decoupling/pull-ups bind to them;
# decoupling runs before the AVCC filter so caps bind to the main VCC net rather
# than the filtered AVCC net.
_RULES = [
    fix_battery_to_mcu_connection,
    bind_adc_sensor_supply_to_3v3,
    resolve_relay_to_discrete,
    add_relay_driver,
    repair_switched_load_loop,
    fix_flyback_diode_nets,
    add_decoupling_caps,
    add_i2c_pullups,
    add_crystal_load_caps,
    add_reset_pullup,
    add_aref_decoupling,
    add_avcc_filter,
    add_led_resistors,
    add_button_pullup,
]


def validate_degenerate_nets(nodes: list[dict], nets: list[dict]) -> list[str]:
    """Prune/flag netlist shapes that cannot mean what they say.

    - A net whose connections all touch ONE node (an LLM 'pull-up' wired to
      itself) is removed: a self-loop wire is not a connection.
    - A pin appearing on two nets is contradictory (a relay COIL- both
      grounded and transistor-switched) - warn, do not guess a fix.
    - A 'flyback' diode whose both pins sit on power/ground rails protects
      nothing - it belongs across a coil; warn.
    Returns warnings; mutates nets (self-loop removal) in place.
    """
    warnings: list[str] = []

    # A single-connection net is a legitimate placeholder (completion rules
    # attach loads to them); only >= 2 pins all on ONE node is a self-loop.
    self_loops = [
        net for net in nets
        if len(net.get("connections", [])) >= 2
        and len({c.split(".")[0] for c in net.get("connections", [])}) == 1
    ]
    for net in self_loops:
        nid = net["connections"][0].split(".")[0]
        warnings.append(
            f"Net {net['id']} only connected {nid} to itself and was removed; "
            f"check whether {nid} is actually needed"
        )
        nets.remove(net)

    # A pin on several nets of ONE power class is a fragmented rail (two nets
    # naming the same supply through a shared pin) - the renderer unions those.
    # Mixed classes (a coil pin both grounded and transistor-switched) are a
    # genuine contradiction.
    def net_class(net: dict) -> str:
        t = (net.get("type") or "").lower()
        if t == "power":
            return "power"
        if t in ("ground", "gnd"):
            return "ground"
        return "signal"

    pin_nets: dict[str, list[dict]] = {}
    for net in nets:
        for conn in net.get("connections", []):
            pin_nets.setdefault(conn, []).append(net)
    for conn, owners in pin_nets.items():
        ids = sorted({n["id"] for n in owners})
        classes = {net_class(n) for n in owners}
        if len(ids) > 1 and (len(classes) > 1 or classes == {"signal"}):
            warnings.append(
                f"Pin {conn} appears on multiple nets ({', '.join(ids)}) - "
                "these are electrically contradictory"
            )

    power_types = {"power", "ground", "gnd"}
    net_by_conn = {c: net for net in nets for c in net.get("connections", [])}
    for node in nodes:
        if "flyback" not in (node.get("label", "") or "").lower():
            continue
        pins = node.get("pins", [])
        if len(pins) != 2:
            continue
        pin_net_types = [
            (net_by_conn.get(f"{node['id']}.{p['id']}") or {}).get("type", "").lower()
            for p in pins
        ]
        if all(t in power_types for t in pin_net_types):
            warnings.append(
                f"{node['id']} is labeled a flyback diode but spans two supply rails; "
                "a flyback belongs directly across the inductive coil it protects"
            )
    return warnings


def complete_schematic(netlist: dict, debug: bool = False) -> dict:
    """Apply all completion rules to a netlist. Mutates and returns the dict."""
    nodes: list[dict] = netlist.setdefault("nodes", [])
    nets: list[dict] = netlist.setdefault("nets", [])

    if debug:
        before_ids = {n["id"] for n in nodes}
        print(f"[complete_schematic] nodes BEFORE: {len(before_ids)}")

    for rule in _RULES:
        rule(nodes, nets)

    # Semantic switched-load warnings ride the netlist's warnings channel; hard
    # errors are surfaced separately through validate_netlist. Dedup so repeated
    # completion passes don't stack identical warnings.
    # Degenerate-net cleanup runs AFTER the rules: a same-node contact net
    # ([K1.COM, K1.NO]) is the cue the relay-repair rule consumes — pruning it
    # first would delete the repair's input.
    deg_warnings = validate_degenerate_nets(nodes, nets)

    _, sl_warnings = validate_switched_loads(nodes, nets)
    existing = set(netlist.setdefault("warnings", []))
    for w in deg_warnings + sl_warnings:
        if w not in existing:
            netlist["warnings"].append(w)
            existing.add(w)

    if debug:
        after = [(n["id"], n.get("type", "?"), n.get("label", "")) for n in nodes]
        added = [(nid, ntype, lbl) for nid, ntype, lbl in after if nid not in before_ids]
        print(f"[complete_schematic] nodes AFTER:  {len(nodes)}")
        print(f"[complete_schematic] added {len(added)} node(s):")
        for nid, ntype, lbl in added:
            print(f"  + {nid:<25} type={ntype:<15} label={lbl!r}")

    return netlist
