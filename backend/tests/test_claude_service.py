"""Mocked-integration tests for the Anthropic-backed service (`app.services.claude`).

The `anthropic.Anthropic` client is patched at the claude-module import site so
no real API call or key is needed. We assert the response-parsing and error
handling, not the model."""
import json
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.services import claude


def _mock_anthropic(text: str, stop_reason: str = "end_turn"):
    """Return a patcher whose Anthropic() yields a client whose
    messages.create() returns a canned message."""
    message = SimpleNamespace(
        stop_reason=stop_reason,
        content=[SimpleNamespace(text=text)],
    )
    client = MagicMock()
    client.messages.create.return_value = message
    return patch.object(claude.anthropic, "Anthropic", return_value=client)


@pytest.fixture(autouse=True)
def _fake_key(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")


# ----- _parse_json (pure) ----------------------------------------------------
def test_parse_json_plain_and_fenced():
    assert claude._parse_json('{"a": 1}') == {"a": 1}
    assert claude._parse_json('```json\n[1, 2]\n```') == [1, 2]


# ----- call_claude -----------------------------------------------------------
def test_call_claude_parses_json_response():
    payload = {"components": [{"type": "resistor", "quantity": 1}]}
    with _mock_anthropic(json.dumps(payload)):
        result = claude.call_claude("A blinky LED project", {})
    assert result == payload


def test_call_claude_raises_on_truncation():
    with _mock_anthropic("{}", stop_reason="max_tokens"):
        with pytest.raises(ValueError, match="truncated"):
            claude.call_claude("desc", {})


def test_call_claude_propagates_json_error_on_garbage():
    with _mock_anthropic("this is not json"):
        with pytest.raises(json.JSONDecodeError):
            claude.call_claude("desc", {})


def test_call_claude_folds_constraints_into_prompt():
    message = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(text="{}")])
    client = MagicMock()
    client.messages.create.return_value = message
    with patch.object(claude.anthropic, "Anthropic", return_value=client):
        claude.call_claude("Base description", {"platform": "ESP32", "tags": ["a", "b"]})
    sent = client.messages.create.call_args.kwargs["messages"][0]["content"]
    assert "ESP32" in sent
    assert "a, b" in sent  # list constraint joined


# ----- call_claude_keywords --------------------------------------------------
def test_call_claude_keywords_returns_list():
    payload = [{"component_index": 0, "keywords": "10k resistor 0603"}]
    with _mock_anthropic(json.dumps(payload)):
        result = claude.call_claude_keywords([{"type": "resistor", "specs": {"value": "10k"}}])
    assert result == payload


def test_call_claude_keywords_non_list_response_yields_empty():
    with _mock_anthropic(json.dumps({"unexpected": "object"})):
        result = claude.call_claude_keywords([{"type": "resistor"}])
    assert result == []
