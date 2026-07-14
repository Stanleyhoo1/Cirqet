from unittest.mock import patch

VALID_NETLIST = {
    "nodes": [
        {
            "id": "U1",
            "label": "ATmega328P",
            "type": "microcontroller",
            "pins": [
                {"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"},
                {"id": "GND", "label": "GND", "type": "ground", "side": "bottom"},
            ],
        },
        {
            "id": "C1",
            "label": "100nF decoupling",
            "type": "passive",
            "pins": [
                {"id": "+", "label": "+", "type": "power_in", "side": "left"},
                {"id": "-", "label": "-", "type": "ground", "side": "bottom"},
            ],
        },
    ],
    "nets": [
        {"id": "net_5v", "label": "5V", "type": "power", "connections": ["U1.VCC", "C1.+"]},
        {"id": "net_gnd", "label": "GND", "type": "ground", "connections": ["U1.GND", "C1.-"]},
    ],
    "warnings": ["Assumed 5V supply from USB."],
}

VALID_PAYLOAD = {
    "project_description": "A simple Arduino Uno blink project with an LED.",
    "bom_items": [
        {
            "id": "U1",
            "mpn": "ATmega328P-PU",
            "manufacturer": "Microchip",
            "role": "microcontroller",
            "category": "microcontroller",
        }
    ],
}


def test_schematic_returns_netlist(client):
    with patch("app.routes.schematic.call_claude_schematic", return_value=VALID_NETLIST):
        resp = client.post("/schematic", json=VALID_PAYLOAD)
    assert resp.status_code == 200
    body = resp.json()
    assert "nodes" in body
    assert "nets" in body
    assert "warnings" in body
    assert "validation_errors" in body
    assert body["validation_errors"] == []


def test_schematic_requires_auth(client):
    from app.main import app
    from app.auth.dependencies import get_current_user
    from fastapi import HTTPException, status

    def _unauthorized():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
        )

    original = app.dependency_overrides.get(get_current_user)
    app.dependency_overrides[get_current_user] = _unauthorized
    try:
        resp = client.post("/schematic", json=VALID_PAYLOAD)
        assert resp.status_code == 401
    finally:
        if original is not None:
            app.dependency_overrides[get_current_user] = original
        else:
            app.dependency_overrides.pop(get_current_user, None)


def test_schematic_502_on_claude_failure(client):
    provider_error = "Messages.create() got an unexpected keyword argument 'output_config'"
    with patch(
        "app.routes.schematic.call_claude_schematic",
        side_effect=Exception(provider_error),
    ):
        resp = client.post("/schematic", json=VALID_PAYLOAD)
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Could not generate the schematic right now. Please try again."
    assert "output_config" not in resp.text


def test_schematic_validation_errors_non_blocking(client):
    bad_netlist = {
        "nodes": [{"id": "U1", "label": "X", "type": "other", "pins": [{"id": "VCC", "label": "VCC", "type": "power_in", "side": "left"}]}],
        "nets": [{"id": "net_5v", "label": "5V", "type": "power", "connections": ["U1.MISSING_PIN"]}],
        "warnings": [],
    }
    with patch("app.routes.schematic.call_claude_schematic", return_value=bad_netlist):
        resp = client.post("/schematic", json=VALID_PAYLOAD)
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["validation_errors"]) > 0


def test_schematic_rejects_short_description(client):
    payload = {**VALID_PAYLOAD, "project_description": "short"}
    resp = client.post("/schematic", json=payload)
    assert resp.status_code == 422


def test_schematic_rate_limit_skipped_for_tests(client):
    # The rate limit dependency is overridden via dependency_overrides in conftest.
    # Three rapid-fire calls should all succeed.
    with patch("app.routes.schematic.call_claude_schematic", return_value=VALID_NETLIST):
        for _ in range(3):
            resp = client.post("/schematic", json=VALID_PAYLOAD)
            assert resp.status_code == 200
