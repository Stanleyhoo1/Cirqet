"""Pure-unit tests for OpenAI chat-engine helpers (`app.services.llm`).
No network — just the deterministic history/title utilities."""
from types import SimpleNamespace

from app.services import llm


# ----- system prompt selection ----------------------------------------------
def test_system_prompt_for_build_vs_search():
    assert llm.system_prompt_for("build") == llm.SYSTEM_PROMPT_BUILD
    assert llm.system_prompt_for("search") == llm.SYSTEM_PROMPT_SEARCH
    assert llm.system_prompt_for("anything-else") == llm.SYSTEM_PROMPT_SEARCH


# ----- auto title ------------------------------------------------------------
def test_auto_title_blank_gives_default():
    assert llm.auto_title_from_message("   ") == "New conversation"


def test_auto_title_short_passthrough_collapses_whitespace():
    assert llm.auto_title_from_message("  BLE   tracker ") == "BLE tracker"


def test_auto_title_truncates_on_word_boundary_at_40():
    long = "Design a solar powered weather station with battery backup and logging"
    title = llm.auto_title_from_message(long)
    assert len(title) <= 40
    # Word-boundary truncation: no partial trailing word, no ellipsis.
    assert not title.endswith("…")
    assert long.startswith(title)


# ----- tool pairing repair ---------------------------------------------------
def test_ensure_tool_pairing_drops_orphan_tool_message():
    msgs = [
        {"role": "tool", "tool_call_id": "x", "content": "orphan"},  # no preceding assistant
        {"role": "user", "content": "hi"},
    ]
    out = llm._ensure_tool_pairing(msgs)
    assert all(m["role"] != "tool" for m in out)


def test_ensure_tool_pairing_keeps_valid_pair():
    msgs = [
        {"role": "assistant", "content": None, "tool_calls": [{"id": "c1"}]},
        {"role": "tool", "tool_call_id": "c1", "content": "result"},
    ]
    out = llm._ensure_tool_pairing(msgs)
    assert len(out) == 2
    assert out[1]["tool_call_id"] == "c1"


def test_ensure_tool_pairing_rewrites_unanswered_assistant_with_content():
    msgs = [
        {"role": "assistant", "content": "here you go", "tool_calls": [{"id": "c1"}]},
        {"role": "user", "content": "next"},  # c1 never answered
    ]
    out = llm._ensure_tool_pairing(msgs)
    asst = out[0]
    assert asst["role"] == "assistant"
    assert "tool_calls" not in asst  # stripped
    assert asst["content"] == "here you go"


def test_ensure_tool_pairing_drops_unanswered_assistant_without_content():
    msgs = [
        {"role": "assistant", "content": None, "tool_calls": [{"id": "c1"}]},
        {"role": "user", "content": "next"},
    ]
    out = llm._ensure_tool_pairing(msgs)
    assert [m["role"] for m in out] == ["user"]


# ----- DB → payload conversion ----------------------------------------------
def test_llm_payload_from_db_plain_message():
    rows = [SimpleNamespace(role="user", content="hello", payload=None)]
    out = llm._llm_payload_from_db(rows)
    assert out == [{"role": "user", "content": "hello"}]


def test_llm_payload_from_db_tool_message_uses_payload_id():
    rows = [SimpleNamespace(role="tool", content="res", payload={"tool_call_id": "c9"})]
    out = llm._llm_payload_from_db(rows)
    assert out == [{"role": "tool", "tool_call_id": "c9", "content": "res"}]


def test_llm_payload_from_db_assistant_with_tool_calls():
    rows = [SimpleNamespace(role="assistant", content=None,
                            payload={"tool_calls": [{"id": "c1"}]})]
    out = llm._llm_payload_from_db(rows)
    assert out[0]["tool_calls"] == [{"id": "c1"}]
    assert out[0]["role"] == "assistant"
