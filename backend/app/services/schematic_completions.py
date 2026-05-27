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

def add_decoupling_caps(nodes: list[dict], nets: list[dict]) -> None:
    """100nF bypass cap from VCC to GND for every IC that has a power-in pin."""
    gnd_net = _find_gnd_net(nets)
    if gnd_net is None:
        return

    ic_types = {"microcontroller", "sensor", "driver", "display", "wireless", "memory"}
    existing = {n["id"] for n in nodes}
    # Snapshot before the loop so caps we add don't suppress subsequent ICs.
    original_ids = frozenset(existing)

    for node in list(nodes):
        if node.get("type") not in ic_types:
            continue
        for pin in node.get("pins", []):
            pid = pin["id"].upper()
            if pid in ("VCC", "VDD", "3V3", "5V") or pin.get("type") == "power_in":
                cap_id = f"C_DECOUP_{node['id']}"
                if cap_id in existing:
                    break
                conn = f"{node['id']}.{pin['id']}"
                vcc_net = _net_for_conn(nets, conn) or _find_power_net(nets)
                if vcc_net is None:
                    break
                # Skip if the original netlist already had a cap bridging this rail to GND.
                if _nets_have_cap_bridge(nets, original_ids, vcc_net, gnd_net):
                    break
                nodes.append(_capacitor(cap_id, "100nF decoupling"))
                existing.add(cap_id)
                _add_to_net(nets, vcc_net, f"{cap_id}.+")
                _add_to_net(nets, gnd_net, f"{cap_id}.-")
                break  # one cap per IC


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


def _nets_have_cap_bridge(nets: list[dict], node_ids: set[str], net_a: str, net_b: str) -> bool:
    """Return True if a C-prefixed node has connections on both net_a and net_b."""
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
    return bool(on_a & on_b)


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

            _ensure_net(nets, filt_net_id, "AVCC_FILT", "power", [conn])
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

    # Find the LDO IN pin: first non-MCU, non-battery node with a pin labelled IN
    ldo_in_conn: str | None = None
    for node in nodes:
        if node["id"] in battery_ids or node["id"] in mcu_ids:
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


# Order matters: decoupling must run first so power/GND nets are populated
# before I2C pull-ups and AVCC filter try to locate them.
_RULES = [
    fix_battery_to_mcu_connection,
    add_decoupling_caps,
    add_i2c_pullups,
    add_crystal_load_caps,
    add_reset_pullup,
    add_aref_decoupling,
    add_avcc_filter,
    add_led_resistors,
    add_button_pullup,
]


def complete_schematic(netlist: dict, debug: bool = False) -> dict:
    """Apply all completion rules to a netlist. Mutates and returns the dict."""
    nodes: list[dict] = netlist.setdefault("nodes", [])
    nets: list[dict] = netlist.setdefault("nets", [])

    if debug:
        before_ids = {n["id"] for n in nodes}
        print(f"[complete_schematic] nodes BEFORE: {len(before_ids)}")

    for rule in _RULES:
        rule(nodes, nets)

    if debug:
        after = [(n["id"], n.get("type", "?"), n.get("label", "")) for n in nodes]
        added = [(nid, ntype, lbl) for nid, ntype, lbl in after if nid not in before_ids]
        print(f"[complete_schematic] nodes AFTER:  {len(nodes)}")
        print(f"[complete_schematic] added {len(added)} node(s):")
        for nid, ntype, lbl in added:
            print(f"  + {nid:<25} type={ntype:<15} label={lbl!r}")

    return netlist
