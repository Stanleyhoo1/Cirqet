import pytest
from app.services.claude import validate_netlist


def _make_netlist(**overrides):
    base = {
        "nodes": [
            {"id": "U1", "pins": [{"id": "VCC"}, {"id": "GND"}, {"id": "OUT"}]},
            {"id": "C1", "pins": [{"id": "+"}, {"id": "-"}]},
        ],
        "nets": [
            {"id": "net_3v3", "connections": ["U1.VCC", "C1.+"]},
            {"id": "net_gnd", "connections": ["U1.GND", "C1.-"]},
            {"id": "net_out", "connections": ["U1.OUT"]},
        ],
    }
    base.update(overrides)
    return base


def test_valid_netlist_returns_no_errors():
    result = validate_netlist(_make_netlist())
    assert result["valid"] is True
    assert result["errors"] == []


def test_invalid_connection_format():
    netlist = _make_netlist(nets=[
        {"id": "net_3v3", "connections": ["U1VCC"]},  # missing dot
        {"id": "net_gnd", "connections": ["U1.GND", "C1.-"]},
        {"id": "net_out", "connections": ["U1.OUT"]},
    ])
    result = validate_netlist(netlist)
    assert result["valid"] is False
    assert any("Invalid connection format" in e for e in result["errors"])


def test_unknown_node_in_connection():
    netlist = _make_netlist(nets=[
        {"id": "net_3v3", "connections": ["U1.VCC", "C1.+", "U99.VCC"]},  # U99 missing
        {"id": "net_gnd", "connections": ["U1.GND", "C1.-"]},
        {"id": "net_out", "connections": ["U1.OUT"]},
    ])
    result = validate_netlist(netlist)
    assert result["valid"] is False
    assert any("U99" in e for e in result["errors"])


def test_unknown_pin_on_known_node():
    netlist = _make_netlist(nets=[
        {"id": "net_3v3", "connections": ["U1.VCC", "C1.+"]},
        {"id": "net_gnd", "connections": ["U1.GND", "C1.-"]},
        {"id": "net_out", "connections": ["U1.NOPE"]},  # NOPE not a pin on U1
    ])
    result = validate_netlist(netlist)
    assert result["valid"] is False
    assert any("NOPE" in e for e in result["errors"])


def test_node_not_in_any_net():
    # C1 not referenced in any net
    netlist = _make_netlist(nets=[
        {"id": "net_3v3", "connections": ["U1.VCC"]},
        {"id": "net_gnd", "connections": ["U1.GND"]},
        {"id": "net_out", "connections": ["U1.OUT"]},
    ])
    result = validate_netlist(netlist)
    assert result["valid"] is False
    assert any("C1" in e for e in result["errors"])


def test_empty_netlist_is_valid():
    result = validate_netlist({"nodes": [], "nets": []})
    assert result["valid"] is True
    assert result["errors"] == []
