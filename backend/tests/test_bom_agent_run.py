"""Mocked-integration tests for the BOM-agent async orchestration seams
(`app.services.bom_agent._llm_json`, `_plan_bom`).

The OpenAI client (imported into bom_agent as `get_openai_client`) is patched;
`_AgentState` carries a MagicMock pool. No network / DB is touched. The full
`run_bom_agent` SSE loop is covered indirectly through its planning stage —
the piece with the most branching that doesn't require a live catalog."""
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.services import bom_agent as ba
from app.services.bom_agent import _AgentState, _MAX_LLM_CALLS


def _state():
    return _AgentState(
        build_id="b1",
        project_description="A line-following robot with two DC motors",
        pool=MagicMock(),
    )


def _client_returning(content: str):
    resp = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])
    client = MagicMock()
    client.chat.completions.create = AsyncMock(return_value=resp)
    return client


async def test_llm_json_parses_and_counts_budget(monkeypatch):
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning('{"ok": true}'))
    state = _state()
    result = await ba._llm_json(state, "sys", "user")
    assert result == {"ok": True}
    assert state.llm_calls == 1


async def test_llm_json_enforces_call_budget(monkeypatch):
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning("{}"))
    state = _state()
    state.llm_calls = _MAX_LLM_CALLS  # already at budget
    with pytest.raises(RuntimeError, match="max_llm_calls_exceeded"):
        await ba._llm_json(state, "sys", "user")


async def test_plan_bom_builds_sorted_slots(monkeypatch):
    plan = {
        "components": [
            {"component_role": "5V regulator", "criticality_rank": 4, "constraints": ["max 6V in"]},
            {"component_role": "DC motor", "criticality_rank": 1, "constraints": ["6V"], "interfaces": ["driven by driver"]},
            {"component_role": "mounting bracket", "criticality_rank": 2},  # dropped (non-electronic)
        ]
    }
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning(json.dumps(plan)))
    plans = await ba._plan_bom(_state())
    roles = [p.component_role for p in plans]
    assert "mounting bracket" not in roles  # non-electronic slot dropped
    assert roles[0] == "DC motor"  # sorted by criticality_rank ascending
    assert plans[0].constraints == ["6V"]


async def test_plan_bom_sanitizes_hardware_tail(monkeypatch):
    plan = {"components": [{"component_role": "DC gear motor with mounting brackets", "criticality_rank": 1}]}
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning(json.dumps(plan)))
    plans = await ba._plan_bom(_state())
    assert plans[0].component_role == "DC gear motor"  # tail stripped, slot kept


async def test_plan_bom_empty_raises(monkeypatch):
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning('{"components": []}'))
    with pytest.raises(RuntimeError, match="empty BOM"):
        await ba._plan_bom(_state())


async def test_plan_bom_all_non_electronic_raises(monkeypatch):
    plan = {"components": [{"component_role": "aluminum chassis", "criticality_rank": 1}]}
    monkeypatch.setattr(ba, "get_openai_client", lambda: _client_returning(json.dumps(plan)))
    with pytest.raises(RuntimeError, match="no usable components"):
        await ba._plan_bom(_state())
