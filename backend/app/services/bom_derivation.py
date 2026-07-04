"""
Derive a Bill of Materials from a POST-completion netlist.

The netlist is the single source of truth: completion rules synthesize nodes
(drivers, passives, protection parts) that the original project BOM never knew
about. This module turns the finished netlist into one sourcing slot per
electrical, purchasable node — so the parts list the compatibility checker sees
is a complete function of what's actually wired, not a stale pre-completion list.

Pipeline contract (see assert_bom_covers_netlist):

    complete_schematic(netlist)            # synthesize every node
    slots = derive_bom_from_netlist(netlist)
    assert_bom_covers_netlist(netlist, slots)
    # ... then run the compatibility checker on `slots`

Each slot describes REQUIREMENTS (role, search query, electrical constraints
implied by the wiring); it never names a part number. Sourcing fills the slot.
"""
from __future__ import annotations

import re

# ─────────────────────────────────────────────────────────────────────────────
# Node classification — kept in step with the schematic's electrical filter so
# the BOM and the drawing are derived from the same node set and cannot diverge.
# ─────────────────────────────────────────────────────────────────────────────

# Virtual / symbolic nodes that render but are not purchasable parts.
_VIRTUAL_TYPES = {
    "ground", "gnd", "vcc", "vdd", "power_flag", "net_tie", "net_label",
    "test_point", "testpoint", "mounting_hole", "fiducial", "logo",
}

# Recognised electrical component types (mirrors the frontend ELECTRICAL_TYPES,
# minus the virtual symbols handled above).
_ELECTRICAL_TYPES = {
    "mcu", "microcontroller", "ic", "soc", "cpu", "fpga", "mpu",
    "resistor", "capacitor", "inductor", "ferrite", "ferrite_bead", "choke",
    "led", "diode", "zener", "rectifier", "tvs", "photodiode", "optocoupler",
    "transistor", "mosfet", "mosfet_n", "mosfet_p", "bjt", "npn", "pnp", "igbt",
    "crystal", "oscillator", "resonator",
    "button", "switch", "relay", "encoder",
    "voltage_regulator", "regulator", "ldo", "power_supply", "dcdc", "buck", "boost",
    "sensor", "display", "transducer", "thermistor",
    "connector", "header", "terminal", "barrel_jack", "jack", "socket", "jumper", "usb",
    "battery", "power",
    "motor", "pump", "actuator", "speaker", "buzzer", "solenoid", "fan", "servo",
    "driver", "transformer", "potentiometer", "pot", "fuse", "antenna", "opamp", "op_amp",
    "passive", "module",
}

# Mechanical / structural keywords — never a sourceable electronic part here.
_NON_ELECTRICAL_RX = re.compile(
    r"\b(tubing|tube|hose|enclosure|case|housing|chassis|breadboard|protoboard|"
    r"perfboard|mount|mounting|bracket|standoff|spacer|screw|nut|bolt|washer|"
    r"fastener|panel|knob|sticker|cable|sleeve|heat[-\s]?shrink|gasket|o-?ring|"
    r"bearing|gear|coupler|shaft|frame|clip|magnet|adhesive|tape|velcro|foam|"
    r"grommet|chamber|reservoir|nozzle|funnel|tray|lid|cover|plate)\b",
    re.IGNORECASE,
)

# Standard reference-designator prefixes for electronic parts (TP/test points and
# virtual designators are deliberately excluded).
_REF_RX = re.compile(r"^(R|C|L|D|Q|U|J|Y|X|SW|BT|F|FB|RV|RN|VR|LED|IC|T|K|SP|M)[\d_]", re.IGNORECASE)

_PART_LABEL_RX = re.compile(
    r"resistor|capacitor|inductor|diode|transistor|mosfet|crystal|oscillator|"
    r"sensor|regulator|microcontroller|\bmcu\b|\bled\b|\bic\b|connector|header|"
    r"battery|\bmotor\b|\bpump\b|relay|switch|button|amplifier|potentiometer|"
    r"\bfuse\b|antenna|speaker|buzzer|module|solenoid|valve",
    re.IGNORECASE,
)


def is_sourceable_node(node: dict) -> bool:
    """True if this node maps to a purchasable BOM slot.

    Electrical AND a real part: mechanical/structural nodes and virtual symbols
    (ground/VCC/power_flag/net_tie/test_point) are excluded.
    """
    t = (node.get("type") or "").lower().strip()
    label = node.get("label") or ""
    nid = node.get("id") or ""

    if t in _VIRTUAL_TYPES:
        return False
    if _NON_ELECTRICAL_RX.search(t) or _NON_ELECTRICAL_RX.search(label):
        return False
    if t in _ELECTRICAL_TYPES:
        return True
    if _REF_RX.match(nid):
        return True
    if _PART_LABEL_RX.search(label):
        return True
    return False


# ─────────────────────────────────────────────────────────────────────────────
# Net / wiring helpers
# ─────────────────────────────────────────────────────────────────────────────

def _net_for_conn(nets: list[dict], conn: str) -> dict | None:
    for net in nets:
        if conn in (net.get("connections") or []):
            return net
    return None


def _net_conns(nets: list[dict], net_id: str | None) -> list[str]:
    for net in nets:
        if net["id"] == net_id:
            return list(net.get("connections") or [])
    return []


def _node_by_id(nodes: list[dict], node_id: str) -> dict | None:
    return next((n for n in nodes if n["id"] == node_id), None)


_VOLT_RX = re.compile(r"(\d+(?:\.\d+)?)\s*V\b", re.IGNORECASE)
_V3V3_RX = re.compile(r"3V3", re.IGNORECASE)


def _net_voltage(net: dict | None) -> float | None:
    """Parse a rail voltage from a net's label, if any (3V3 -> 3.3)."""
    if net is None:
        return None
    lbl = net.get("label") or ""
    if _V3V3_RX.search(lbl):
        return 3.3
    m = _VOLT_RX.search(lbl)
    return float(m.group(1)) if m else None


# ─────────────────────────────────────────────────────────────────────────────
# Constraint derivation (per node, from label + wiring context)
# ─────────────────────────────────────────────────────────────────────────────

_RES_RX = re.compile(r"(\d+(?:\.\d+)?)\s*(M|k)?\s*(?:ohm|Ω|R)\b", re.IGNORECASE)
_CAP_RX = re.compile(r"(\d+(?:\.\d+)?)\s*(p|n|u|µ)\s*F\b", re.IGNORECASE)


def _parse_resistance(label: str) -> str | None:
    m = _RES_RX.search(label or "")
    if not m:
        return None
    val, mult = m.group(1), (m.group(2) or "").lower()
    unit = {"m": "Mohm", "k": "kohm"}.get(mult, "ohm")
    return f"{_trim(val)}{unit}"


def _parse_capacitance(label: str) -> str | None:
    m = _CAP_RX.search(label or "")
    if not m:
        return None
    val, mult = m.group(1), m.group(2).lower().replace("µ", "u")
    return f"{_trim(val)}{mult}F"


def _trim(num: str) -> str:
    return num[:-2] if num.endswith(".0") else num


def _is_mosfet(node: dict) -> bool:
    t = (node.get("type") or "").lower()
    return t.startswith("mosfet") or t in ("transistor", "bjt", "npn", "pnp", "igbt")


def _gate_pin(node: dict) -> str | None:
    for p in node.get("pins", []):
        if p["id"].upper() in ("G", "GATE", "B", "BASE"):
            return p["id"]
    return None


def _mcu_logic_level(mcu: dict, nets: list[dict]) -> float | None:
    """The MCU's supply-rail voltage = the logic level it drives at."""
    for p in mcu.get("pins", []):
        if p["id"].upper() in ("VCC", "VDD", "3V3", "5V") or p.get("type") == "power_in":
            v = _net_voltage(_net_for_conn(nets, f"{mcu['id']}.{p['id']}"))
            if v is not None:
                return v
    return None


def _driving_logic_level(node: dict, nets: list[dict], nodes: list[dict]) -> float | None:
    """Logic level of the GPIO driving this transistor's gate.

    Follows the gate net, hops through any series gate resistor, and reads the
    supply voltage of the MCU whose pin sits on the resulting drive net.
    """
    gp = _gate_pin(node)
    if gp is None:
        return None
    gate_net = _net_for_conn(nets, f"{node['id']}.{gp}")
    if gate_net is None:
        return None
    scan = {gate_net["id"]}
    for conn in gate_net.get("connections", []):
        nid = conn.split(".", 1)[0]
        n = _node_by_id(nodes, nid)
        if n is None or n is node:
            continue
        if (n.get("type") == "resistor") or nid.upper().startswith("R"):
            for p in n.get("pins", []):
                other = _net_for_conn(nets, f"{nid}.{p['id']}")
                if other:
                    scan.add(other["id"])
    for net_id in scan:
        for conn in _net_conns(nets, net_id):
            n = _node_by_id(nodes, conn.split(".", 1)[0])
            if n and n.get("type") == "microcontroller":
                return _mcu_logic_level(n, nets)
    # Fallback: any MCU's logic level.
    for n in nodes:
        if n.get("type") == "microcontroller":
            lvl = _mcu_logic_level(n, nets)
            if lvl is not None:
                return lvl
    return None


_INDUCTIVE_TYPES = {"motor", "pump", "fan", "solenoid", "valve", "actuator", "relay"}


def _is_inductive(node: dict) -> bool:
    if node.get("type") in _INDUCTIVE_TYPES:
        return True
    lbl = (node.get("label") or "").lower()
    return any(k in lbl for k in ("motor", "pump", "fan", "solenoid", "valve", "coil"))


def _is_flyback_diode(node: dict, nets: list[dict], nodes: list[dict]) -> bool:
    if (node.get("type") or "").lower() not in ("diode", "rectifier", "zener", "tvs"):
        if not node["id"].upper().startswith("D"):
            return False
    lbl = (node.get("label") or "").lower()
    if any(k in lbl for k in ("flyback", "freewheel", "snubber", "coil", "kickback")):
        return True
    # Or: physically across an inductive load (shares both its nets with one).
    dn = _diode_nets(node, nets)
    if dn is None:
        return False
    for load in nodes:
        if _is_inductive(load):
            lt = _two_terminal_nets(load, nets)
            if lt and set(dn) == set(lt):
                return True
    return False


def _diode_nets(node: dict, nets: list[dict]) -> list[str] | None:
    ids = []
    for p in node.get("pins", []):
        if p["id"].upper() in ("A", "K", "ANODE", "CATHODE", "+", "-", "1", "2"):
            n = _net_for_conn(nets, f"{node['id']}.{p['id']}")
            ids.append(n["id"] if n else None)
    ids = [i for i in ids if i]
    return ids[:2] if len(ids) >= 2 else None


def _two_terminal_nets(node: dict, nets: list[dict]) -> list[str] | None:
    ids = []
    for p in node.get("pins", []):
        n = _net_for_conn(nets, f"{node['id']}.{p['id']}")
        if n:
            ids.append(n["id"])
    return ids[:2] if len(ids) >= 2 else None


def _flyback_reverse_voltage(node: dict, nets: list[dict], nodes: list[dict]) -> str | None:
    """Reverse voltage = the load's supply rail with a 2x safety margin."""
    dn = _diode_nets(node, nets)
    candidate_nets: set[str] = set(dn or [])

    # Bring in the supply rails of any inductive load this diode protects, plus
    # the relay contact nets that switch it (so a switched 5V pump whose own nets
    # carry no voltage label still resolves to the 5V supply).
    for load in nodes:
        if not _is_inductive(load):
            continue
        lt = _two_terminal_nets(load, nets)
        if lt is None:
            continue
        if dn and not (set(dn) & set(lt)):
            continue
        candidate_nets.update(lt)
        for relay in nodes:
            if relay.get("type") != "relay":
                continue
            contact_nets = {
                _net_for_conn(nets, f"{relay['id']}.{c}")["id"]
                for c in ("COM", "NO", "NC")
                if _net_for_conn(nets, f"{relay['id']}.{c}")
            }
            if contact_nets & set(lt):
                candidate_nets.update(contact_nets)

    volts = [
        _net_voltage(next((n for n in nets if n["id"] == nid), None))
        for nid in candidate_nets
    ]
    volts = [v for v in volts if v]
    if not volts:
        return None
    return f"{_trim(str(round(max(volts) * 2, 1)))}V"


def _constraints(node: dict, nets: list[dict], nodes: list[dict]) -> dict:
    c: dict = {}
    t = (node.get("type") or "").lower()
    label = node.get("label") or ""

    if t == "resistor" or node["id"].upper().startswith("R"):
        r = _parse_resistance(label)
        if r:
            c["resistance"] = r
    if t == "capacitor" or node["id"].upper().startswith("C"):
        cap = _parse_capacitance(label)
        if cap:
            c["capacitance"] = cap

    if _is_mosfet(node) and _gate_pin(node) is not None:
        lvl = _driving_logic_level(node, nets, nodes)
        if lvl is not None:
            c["gate_logic_level"] = f"{_trim(str(lvl))}V"
            # A 3.3V gate must be a logic-level device (Vgs(th) well below 3.3V).
            c["drive"] = "logic-level" if lvl <= 3.6 else "standard"
        if t in ("mosfet_n", "npn") or "n-mos" in label.lower() or "n-channel" in label.lower():
            c["channel"] = "n"
        elif t in ("mosfet_p", "pnp") or "p-mos" in label.lower() or "p-channel" in label.lower():
            c["channel"] = "p"

    if _is_flyback_diode(node, nets, nodes):
        c["function"] = "flyback"
        rv = _flyback_reverse_voltage(node, nets, nodes)
        if rv:
            c["reverse_voltage_min"] = rv
        # Forward current can't be derived (no current field in the schema); the
        # requirement is qualitative and carried in the query.
        c["forward_current_min"] = "above load operating current"

    return c


# ─────────────────────────────────────────────────────────────────────────────
# Slot assembly
# ─────────────────────────────────────────────────────────────────────────────

_CATEGORY_BY_TYPE = {
    "microcontroller": "mcu", "mcu": "mcu",
    "mosfet_n": "mosfet", "mosfet_p": "mosfet", "mosfet": "mosfet",
    "bjt": "transistor", "npn": "transistor", "pnp": "transistor", "transistor": "transistor",
    "voltage_regulator": "regulator", "ldo": "regulator",
}


def _category(node: dict) -> str:
    t = (node.get("type") or "").lower().strip()
    if t in _CATEGORY_BY_TYPE:
        return _CATEGORY_BY_TYPE[t]
    if t and t != "passive" and t != "other":
        return t
    # Infer passive/other from designator + label.
    nid = node["id"].upper()
    label = (node.get("label") or "").lower()
    if nid.startswith("R") or "resistor" in label:
        return "resistor"
    if nid.startswith("C") or "capacitor" in label:
        return "capacitor"
    if nid.startswith("D") or "diode" in label:
        return "diode"
    if nid.startswith("Q") or "mosfet" in label or "transistor" in label:
        return "mosfet" if "mosfet" in label else "transistor"
    return t or "other"


def _query(node: dict, category: str, constraints: dict) -> str:
    """Free-text supplier search string built from category + derived constraints."""
    parts: list[str] = []
    if constraints.get("resistance"):
        parts += [constraints["resistance"], "resistor"]
    elif constraints.get("capacitance"):
        parts += [constraints["capacitance"], "ceramic capacitor"]
    elif constraints.get("function") == "flyback":
        rv = constraints.get("reverse_voltage_min")
        parts += ["flyback diode"]
        if rv:
            parts += [f"{rv} reverse"]
    elif category in ("mosfet", "transistor"):
        if constraints.get("channel") == "n":
            parts.append("N-channel")
        elif constraints.get("channel") == "p":
            parts.append("P-channel")
        parts.append("MOSFET" if category == "mosfet" else "transistor")
        if constraints.get("drive") == "logic-level":
            lvl = constraints.get("gate_logic_level", "")
            parts.append(f"logic-level {lvl} gate".strip())
    else:
        # Fall back to the human label, stripped of parenthetical noise.
        lbl = re.sub(r"\s*\([^)]*\)", "", node.get("label") or "").strip()
        if lbl:
            parts.append(lbl)
        elif category:
            parts.append(category)
    return " ".join(p for p in parts if p).strip() or category or node["id"]


def _role(node: dict, category: str) -> str:
    lbl = (node.get("label") or "").strip()
    return lbl or category or node["id"]


def derive_bom_from_netlist(netlist: dict) -> list[dict]:
    """One sourcing slot per sourceable node in the post-completion netlist."""
    nodes = netlist.get("nodes", [])
    nets = netlist.get("nets", [])
    slots: list[dict] = []
    for node in nodes:
        if not is_sourceable_node(node):
            continue
        category = _category(node)
        constraints = _constraints(node, nets, nodes)
        slots.append({
            "id": node["id"],
            "role": _role(node, category),
            "query": _query(node, category, constraints),
            "category": category,
            "quantity": 1,
            "constraints": constraints,
        })
    return slots


class BomCoverageError(ValueError):
    """Raised when the derived BOM does not exactly cover the sourceable nodes."""


def assert_bom_covers_netlist(netlist: dict, slots: list[dict]) -> None:
    """Fail loudly if the slot set != the sourceable-node set.

    Guards the invariant that the BOM is a complete function of the netlist: any
    future completion rule that adds a node without emitting a slot trips this
    instead of silently shipping a stale BOM.
    """
    sourceable = {n["id"] for n in netlist.get("nodes", []) if is_sourceable_node(n)}
    slot_ids = [s["id"] for s in slots]
    slot_set = set(slot_ids)

    missing = sourceable - slot_set
    extra = slot_set - sourceable
    dupes = {sid for sid in slot_ids if slot_ids.count(sid) > 1}
    if missing or extra or dupes:
        raise BomCoverageError(
            f"BOM does not match netlist — missing slots: {sorted(missing)}; "
            f"slots for non-sourceable/unknown nodes: {sorted(extra)}; "
            f"duplicate slots: {sorted(dupes)}"
        )
