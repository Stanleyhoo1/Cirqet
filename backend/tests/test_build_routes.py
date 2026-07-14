"""Mocked-integration tests for the build routes (`app.routes.build`).

`call_claude` (BOM generation) is patched at the route import site, so no
Anthropic call happens. Uses the shared `client` fixture."""
from unittest.mock import patch

import app.routes.build as build_module


def test_build_components_success(client):
    fake_bom = {"components": [
        {"type": "MCU", "role": "Main controller", "quantity": 1},
        {"type": "resistor 10k", "role": "Pull-up", "quantity": 2},
    ]}
    with patch.object(build_module, "call_claude", return_value=fake_bom) as m:
        resp = client.post(
            "/build-components",
            json={"description": "A blinky LED project on an ESP32 dev board"},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["components"]) == 2
    assert body["components"][0]["type"] == "MCU"
    # Description is passed through to the model.
    assert "ESP32" in m.call_args.args[0]


def test_build_components_folds_constraints(client):
    with patch.object(build_module, "call_claude", return_value={"components": []}) as m:
        client.post("/build-components", json={
            "description": "A robot with two motors and a battery pack",
            "platform": "Arduino",
            "urgency": "urgent",
        })
    # Second positional arg is the constraints dict (description excluded).
    constraints = m.call_args.args[1]
    assert constraints.get("platform") == "Arduino"
    assert "description" not in constraints


def test_build_components_claude_failure_maps_to_502(client):
    provider_error = "Messages.create() got an unexpected keyword argument 'output_config'"
    with patch.object(
        build_module,
        "call_claude",
        side_effect=RuntimeError(provider_error),
    ):
        resp = client.post(
            "/build-components",
            json={"description": "A weather station with sensors and logging"},
        )
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Could not generate a parts list right now. Please try again."
    assert "output_config" not in resp.text


def test_build_components_rejects_short_description(client):
    # BuildComponentsRequest enforces min_length=20 on description.
    resp = client.post("/build-components", json={"description": "too short"})
    assert resp.status_code == 422
