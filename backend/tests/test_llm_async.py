"""Mocked-integration tests for the async OpenAI helpers in `app.services.llm`
(`message_is_on_topic`, `suggest_session_title`).

The AsyncOpenAI client is replaced via `get_client`, so no network/key is used.
Both helpers are designed to fail open — that behavior is asserted too."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services import llm


def _client_returning(content: str):
    resp = SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
    )
    client = MagicMock()
    client.chat.completions.create = AsyncMock(return_value=resp)
    return client


# ----- message_is_on_topic ---------------------------------------------------
async def test_on_topic_verdict_true(monkeypatch):
    monkeypatch.setattr(llm, "get_client", lambda: _client_returning("ON"))
    assert await llm.message_is_on_topic("10k resistor 0603?") is True


async def test_off_topic_verdict_false(monkeypatch):
    monkeypatch.setattr(llm, "get_client", lambda: _client_returning("OFF_TOPIC"))
    assert await llm.message_is_on_topic("write me a poem") is False


async def test_topic_guard_fails_open_on_error(monkeypatch):
    client = MagicMock()
    client.chat.completions.create = AsyncMock(side_effect=RuntimeError("api down"))
    monkeypatch.setattr(llm, "get_client", lambda: client)
    # Any error admits the message.
    assert await llm.message_is_on_topic("anything") is True


# ----- suggest_session_title -------------------------------------------------
async def test_suggest_title_cleans_model_output(monkeypatch):
    monkeypatch.setattr(llm, "get_client", lambda: _client_returning('  "BLE Bike Tracker."  '))
    title = await llm.suggest_session_title("I want to build a BLE bike tracker")
    assert title == "BLE Bike Tracker"


async def test_suggest_title_empty_message_short_circuits(monkeypatch):
    # No client call needed for an empty message.
    called = MagicMock()
    monkeypatch.setattr(llm, "get_client", called)
    assert await llm.suggest_session_title("   ") == "New conversation"
    called.assert_not_called()


async def test_suggest_title_falls_back_on_bad_output(monkeypatch):
    # A multi-line / too-long model reply is rejected in favor of the
    # deterministic fallback title.
    monkeypatch.setattr(llm, "get_client", lambda: _client_returning("line one\nline two"))
    title = await llm.suggest_session_title("Design a solar weather station")
    assert title == llm.auto_title_from_message("Design a solar weather station")


async def test_suggest_title_falls_back_on_error(monkeypatch):
    client = MagicMock()
    client.chat.completions.create = AsyncMock(side_effect=RuntimeError("boom"))
    monkeypatch.setattr(llm, "get_client", lambda: client)
    title = await llm.suggest_session_title("Build a line follower robot")
    assert title == llm.auto_title_from_message("Build a line follower robot")
