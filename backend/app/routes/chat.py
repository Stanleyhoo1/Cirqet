"""Chat endpoints — sessions + messages backed by chat_sessions / chat_messages.

Listing/get/delete are JSON. `POST /sessions` and
`POST /sessions/{id}/messages` are Server-Sent-Events streams that pipe model
text + tool-call events to the client as they happen, then persist the full
turn at the end.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from datetime import datetime, timezone
from typing import AsyncIterator

log = logging.getLogger(__name__)

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import ChatMessage, ChatSession, User
from app.schemas.chat import (
    ChatMessageOut,
    ChatSessionFull,
    ChatSessionListResponse,
    ChatSessionSummary,
    CreateSessionRequest,
    FindPartsSwapRequest,
    FindPartsSwapResponse,
    HistoryImportRequest,
    HistoryImportResponse,
    RenameSessionRequest,
    SendMessageRequest,
    SessionSchematicResponse,
)
from app.services import chat_tools, llm
from app.services.claude import call_claude_schematic, validate_netlist

router = APIRouter(prefix="/chat", tags=["chat"])

# Each chat turn costs an LLM completion (and often tool fan-out). 30/min is
# higher than the build budget because users hold a back-and-forth here, but
# still well below what a script could push.
_chat_turn_limit = rate_limit(bucket="chat_turn", max_requests=30, window_seconds=60.0)
# Daily ceiling per account — the burst limit above stops scripts, this one
# bounds total spend. 300 turns/day is far past any honest sourcing session
# but caps what a patient abuser (or leaked account) can burn in tokens.
#
# CAVEAT: this rides the in-process sliding-window limiter, so the "daily"
# count is not durable — a backend restart resets it, and a second replica
# would each keep their own count (effectively doubling the ceiling). That's
# acceptable on the current single-container deployment. Before scaling
# horizontally (or if durable daily spend caps become a hard requirement),
# move this bucket to a shared store (Postgres/Redis) keyed by (user, UTC day).
_chat_daily_limit = rate_limit(
    bucket="chat_daily",
    max_requests=int(os.getenv("CHAT_DAILY_MESSAGE_LIMIT", "300")),
    window_seconds=86400.0,
    scope="user",
)
_chat_import_limit = rate_limit(bucket="chat_import", max_requests=5, window_seconds=300.0)
# Read/list/mutate-metadata routes are cheap (a few DB queries), but still
# scriptable — bound them so a runaway client can't enumerate or thrash.
_chat_read_limit = rate_limit(bucket="chat_read", max_requests=120, window_seconds=60.0)
_chat_mutate_limit = rate_limit(bucket="chat_mutate", max_requests=60, window_seconds=60.0)
# Generating a schematic is a Claude call — share the standalone /schematic
# route's tighter budget so the per-session endpoint can't be used to dodge it.
_chat_schematic_limit = rate_limit(bucket="schematic", max_requests=5, window_seconds=60.0)
SCHEMATIC_PUBLIC_ERROR = "Could not generate the schematic right now. Please try again."


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _summarize_session(db: Session, sess: ChatSession) -> ChatSessionSummary:
    count = db.scalar(select(func.count(ChatMessage.id)).where(ChatMessage.session_id == sess.id)) or 0
    first_user = db.scalar(
        select(ChatMessage.content)
        .where(ChatMessage.session_id == sess.id, ChatMessage.role == "user")
        .order_by(ChatMessage.id)
        .limit(1)
    )
    preview = (first_user or "").strip()
    if len(preview) > 160:
        preview = preview[:157].rstrip() + "…"
    return ChatSessionSummary(
        id=sess.id,
        public_id=sess.public_id,
        kind=sess.kind,  # type: ignore[arg-type]
        title=sess.title,
        created_at=sess.created_at,
        updated_at=sess.updated_at,
        message_count=count,
        preview=preview or None,
    )


def _persist_turn_messages(
    db: Session, session_id: int, new_messages: list[dict],
) -> list[ChatMessage]:
    rows: list[ChatMessage] = []
    for m in new_messages:
        row = ChatMessage(
            session_id=session_id,
            role=m["role"],
            content=m.get("content") or "",
            payload=m.get("payload"),
        )
        db.add(row)
        rows.append(row)
    db.flush()
    return rows


def _own_session_or_404(db: Session, session_id: int, user_id: int) -> ChatSession:
    sess = db.get(ChatSession, session_id)
    if sess is None or sess.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return sess


def _resolve_session_ref(db: Session, ref: str, user_id: int) -> ChatSession:
    """Resolve a session path ref — opaque public_id (what URLs carry) or,
    for backward compatibility, the integer PK."""
    if ref.isdigit():
        return _own_session_or_404(db, int(ref), user_id)
    sess = db.scalar(select(ChatSession).where(ChatSession.public_id == ref))
    if sess is None or sess.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    return sess


def _sse(event: dict) -> str:
    return f"data: {json.dumps(event)}\n\n"


def _message_to_event(row: ChatMessage) -> dict:
    return {
        "id": row.id,
        "role": row.role,
        "content": row.content,
        "payload": row.payload,
        "created_at": row.created_at.isoformat(),
    }


# ---------------------------------------------------------------------------
# JSON: list / get / delete
# ---------------------------------------------------------------------------
@router.get("/sessions", response_model=ChatSessionListResponse)
def list_sessions(
    kind: str | None = Query(default=None, pattern="^(search|build)$"),
    cursor: str | None = Query(default=None),
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_read_limit),
):
    stmt = select(ChatSession).where(ChatSession.user_id == user.id)
    if kind:
        stmt = stmt.where(ChatSession.kind == kind)
    if cursor:
        try:
            cursor_dt = datetime.fromisoformat(cursor)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid cursor (must be ISO datetime)")
        stmt = stmt.where(ChatSession.updated_at < cursor_dt)
    stmt = stmt.order_by(desc(ChatSession.updated_at)).limit(limit + 1)

    rows = list(db.scalars(stmt))
    has_more = len(rows) > limit
    if has_more:
        rows = rows[:limit]

    sessions = [_summarize_session(db, r) for r in rows]
    next_cursor = sessions[-1].updated_at.isoformat() if (has_more and sessions) else None
    return ChatSessionListResponse(sessions=sessions, next_cursor=next_cursor)


@router.get("/sessions/{session_id}", response_model=ChatSessionFull)
def get_session(
    session_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_read_limit),
):
    sess = _resolve_session_ref(db, session_id, user.id)
    msgs = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == sess.id)
            .order_by(ChatMessage.id)
        )
    )
    return ChatSessionFull(
        id=sess.id,
        public_id=sess.public_id,
        kind=sess.kind,  # type: ignore[arg-type]
        title=sess.title,
        created_at=sess.created_at,
        updated_at=sess.updated_at,
        messages=[ChatMessageOut.model_validate(m) for m in msgs],
        schematic=sess.schematic if isinstance(sess.schematic, dict) else None,
    )


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_mutate_limit),
):
    sess = _own_session_or_404(db, session_id, user.id)
    db.delete(sess)
    db.commit()


@router.post("/sessions/{session_id}/rename", response_model=ChatSessionSummary)
def rename_session(
    session_id: int,
    payload: RenameSessionRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_mutate_limit),
):
    sess = _own_session_or_404(db, session_id, user.id)
    sess.title = payload.title.strip() or sess.title
    db.commit()
    db.refresh(sess)
    return _summarize_session(db, sess)


# ---------------------------------------------------------------------------
# SSE: create session + send message
# ---------------------------------------------------------------------------
def _stream_response(
    db: Session,
    sess: ChatSession,
    runner: llm.StreamRunner,
    *,
    is_new_session: bool,
) -> StreamingResponse:
    """Wrap a StreamRunner as an SSE response. After the model finishes streaming
    we persist all new messages and emit a final `persisted` event with their IDs."""

    async def gen() -> AsyncIterator[str]:
        # First event for new sessions: tell the client what session id was created.
        if is_new_session:
            yield _sse({
                "type": "session_created",
                "session": {
                    "id": sess.id,
                    "kind": sess.kind,
                    "title": sess.title,
                    "created_at": sess.created_at.isoformat(),
                    "updated_at": sess.updated_at.isoformat(),
                },
            })

        # For new sessions, generate a short LLM title in parallel with the
        # main stream — the placeholder we set up front (a truncated first-
        # message) gets replaced once it resolves.
        title_task: asyncio.Task[str] | None = None
        if is_new_session and runner.new_messages:
            title_task = asyncio.create_task(
                llm.suggest_session_title(runner.new_messages[0]["content"])
            )

        async for event in runner.events():
            yield _sse(event)

        # Stream finished — persist messages and emit final event.
        rows = _persist_turn_messages(db, sess.id, runner.new_messages)
        sess.updated_at = datetime.now(timezone.utc)
        if title_task is not None:
            try:
                sess.title = await title_task
            except Exception:  # noqa: BLE001
                sess.title = llm.auto_title_from_message(
                    runner.new_messages[0]["content"]
                )
        db.commit()
        for r in rows:
            db.refresh(r)
        yield _sse({
            "type": "persisted",
            "messages": [_message_to_event(r) for r in rows],
            "session_updated_at": sess.updated_at.isoformat(),
            "session_title": sess.title,
        })

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
async def create_session_streaming(
    payload: CreateSessionRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_turn_limit),
    _daily: None = Depends(_chat_daily_limit),
):
    sess = ChatSession(
        user_id=user.id,
        kind=payload.kind,
        title=llm.auto_title_from_message(payload.message),
    )
    db.add(sess)
    # Commit the session row up-front so its ID is durable even if the
    # client disconnects mid-stream. Messages are batched into a second
    # commit at the end of the stream.
    db.commit()
    db.refresh(sess)

    # Builder kickoff: when build_payload is set, skip the LLM for the first
    # turn and run build_bom directly. The chat then opens with the user's
    # clean form text + the BOM cards, no model preamble.
    if payload.kind == "build" and payload.build_payload:
        return _build_kickoff_response(
            db, sess, request,
            display_message=payload.message,
            bom_args=payload.build_payload,
        )

    runner = llm.StreamRunner(
        pool=request.app.state.pool,
        kind=sess.kind,
        prior_db_messages=[],
        new_user_message=payload.message,
    )
    return _stream_response(db, sess, runner, is_new_session=True)


def _build_kickoff_response(
    db: Session,
    sess: ChatSession,
    request: Request,
    *,
    display_message: str,
    bom_args: dict,
) -> StreamingResponse:
    """Run build_bom directly and stream a synthetic tool turn.

    Persisted shape mirrors what an LLM-driven turn would produce so the
    chat UI renders identically when the session is reloaded later:
      1. user message  — the user-facing description + constraints
      2. assistant message with tool_calls payload (empty content)
      3. tool message with the BOM result
    No final assistant text is added; the BOM cards stand alone.
    """

    async def gen() -> AsyncIterator[str]:
        t0 = time.monotonic()
        log.info("build_kickoff[sess=%s]: start", sess.id)
        yield _sse({
            "type": "session_created",
            "session": {
                "id": sess.id,
                "kind": sess.kind,
                "title": sess.title,
                "created_at": sess.created_at.isoformat(),
                "updated_at": sess.updated_at.isoformat(),
            },
        })

        # Synthesize a tool_call id so the persisted assistant + tool rows
        # link the same way an LLM-driven turn would.
        tool_call_id = f"build_kickoff_{sess.id}"
        bom_call_args = {
            k: v
            for k, v in {
                "description": bom_args.get("description"),
                "platform": bom_args.get("platform"),
                "voltage": bom_args.get("voltage"),
                "urgency": bom_args.get("urgency") or "standard",
                "budget": bom_args.get("budget"),
                "special_requirements": bom_args.get("special_requirements"),
            }.items()
            if v not in (None, "", [])
        }
        bom_call_args.setdefault("description", display_message)

        yield _sse({
            "type": "tool_call_start",
            "name": "build_bom",
            "arguments": bom_call_args,
        })
        log.info("build_kickoff[sess=%s]: emitted tool_call_start (+%.1fs)",
                 sess.id, time.monotonic() - t0)

        # Run BOM and title generation in parallel — title is just a few tokens
        # so it usually finishes before the BOM. Falls back to the heuristic
        # title if it errors / times out.
        title_task = asyncio.create_task(
            llm.suggest_session_title(display_message)
        )

        try:
            result = await chat_tools.build_bom(
                pool=request.app.state.pool, **bom_call_args,
            )
        except Exception:  # noqa: BLE001
            log.exception("build_kickoff[sess=%s]: build_bom raised after %.1fs",
                          sess.id, time.monotonic() - t0)
            err = "BOM generation failed — please try again."
            yield _sse({"type": "error", "message": err})
            new_messages = [
                {"role": "user", "content": display_message},
                {"role": "assistant", "content": err},
            ]
            rows = _persist_turn_messages(db, sess.id, new_messages)
            sess.updated_at = datetime.now(timezone.utc)
            try:
                sess.title = await title_task
            except Exception:  # noqa: BLE001
                sess.title = llm.auto_title_from_message(display_message)
            db.commit()
            for r in rows:
                db.refresh(r)
            yield _sse({
                "type": "persisted",
                "messages": [_message_to_event(r) for r in rows],
                "session_updated_at": sess.updated_at.isoformat(),
                "session_title": sess.title,
            })
            return

        comp_count = len(result.get("components") or []) if isinstance(result, dict) else 0
        log.info(
            "build_kickoff[sess=%s]: build_bom returned %d components in %.1fs — emitting tool_result",
            sess.id, comp_count, time.monotonic() - t0,
        )
        yield _sse({
            "type": "tool_result",
            "name": "build_bom",
            "result": result,
        })
        yield _sse({"type": "assistant_done"})
        log.info("build_kickoff[sess=%s]: emitted tool_result + assistant_done (+%.1fs)",
                 sess.id, time.monotonic() - t0)

        tc_serialized = [{
            "id": tool_call_id,
            "type": "function",
            "function": {
                "name": "build_bom",
                "arguments": json.dumps(bom_call_args),
            },
        }]
        new_messages = [
            {"role": "user", "content": display_message},
            {
                "role": "assistant",
                "content": "",
                "payload": {"tool_calls": tc_serialized},
            },
            {
                "role": "tool",
                "content": json.dumps(result)[:8000],
                "payload": {
                    "tool_call_id": tool_call_id,
                    "name": "build_bom",
                    "arguments": bom_call_args,
                    "result": result,
                },
            },
        ]
        rows = _persist_turn_messages(db, sess.id, new_messages)
        sess.updated_at = datetime.now(timezone.utc)
        try:
            sess.title = await title_task
        except Exception:  # noqa: BLE001
            sess.title = llm.auto_title_from_message(display_message)
        db.commit()
        for r in rows:
            db.refresh(r)
        yield _sse({
            "type": "persisted",
            "messages": [_message_to_event(r) for r in rows],
            "session_updated_at": sess.updated_at.isoformat(),
            "session_title": sess.title,
        })
        log.info("build_kickoff[sess=%s]: emitted persisted; total %.1fs",
                 sess.id, time.monotonic() - t0)

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/sessions/{session_id}/messages")
async def send_message_streaming(
    session_id: int,
    payload: SendMessageRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_turn_limit),
    _daily: None = Depends(_chat_daily_limit),
):
    sess = _own_session_or_404(db, session_id, user.id)
    prior = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == sess.id)
            .order_by(ChatMessage.id)
        )
    )
    runner = llm.StreamRunner(
        pool=request.app.state.pool,
        kind=sess.kind,
        prior_db_messages=prior,
        new_user_message=payload.message,
    )
    return _stream_response(db, sess, runner, is_new_session=False)


# ---------------------------------------------------------------------------
# Find-parts swap — promote an alternative to the selected slot
# ---------------------------------------------------------------------------
def _latest_find_parts_messages(
    db: Session, session_id: int,
) -> tuple[ChatMessage, ChatMessage] | None:
    """Walk the session's tool messages in reverse, return (assistant, tool)
    for the most recent `find_parts` turn. Returns None if there isn't one."""
    tool_msgs = list(db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.id.desc())
    ))
    for tool_msg in tool_msgs:
        if tool_msg.role != "tool":
            continue
        if not isinstance(tool_msg.payload, dict):
            continue
        if tool_msg.payload.get("name") != "find_parts":
            continue
        tool_call_id = tool_msg.payload.get("tool_call_id")
        if not isinstance(tool_call_id, str):
            continue
        # Find the matching assistant message that triggered this tool turn.
        for assistant_msg in tool_msgs:
            if assistant_msg.role != "assistant":
                continue
            calls = (assistant_msg.payload or {}).get("tool_calls") if isinstance(assistant_msg.payload, dict) else None
            if not isinstance(calls, list):
                continue
            if any(isinstance(c, dict) and c.get("id") == tool_call_id for c in calls):
                return assistant_msg, tool_msg
        return None
    return None


@router.post(
    "/sessions/{session_id}/find-parts/swap",
    response_model=FindPartsSwapResponse,
)
def swap_find_parts_selection(
    session_id: int,
    payload: FindPartsSwapRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_mutate_limit),
):
    """Promote `build[component_index].alternatives[alternative_index]` to be
    the new `selected` for that slot. The previously-selected part demotes to
    the head of the alternatives list, so the swap is reversible.

    Mutates the latest `find_parts` tool message in place — both the
    JSON-serialized `content` and the `payload.result` — so a session reload
    or a re-render from `getSession` shows the swap without further work."""
    sess = _own_session_or_404(db, session_id, user.id)
    pair = _latest_find_parts_messages(db, sess.id)
    if pair is None:
        raise HTTPException(status_code=404, detail="No find_parts result in this session yet.")
    _assistant_msg, tool_msg = pair

    payload_obj = tool_msg.payload if isinstance(tool_msg.payload, dict) else None
    result = payload_obj.get("result") if payload_obj else None
    if not isinstance(result, dict) or not isinstance(result.get("build"), list):
        raise HTTPException(status_code=500, detail="Stored find_parts payload is malformed.")
    build_list: list = result["build"]

    if payload.component_index >= len(build_list):
        raise HTTPException(status_code=400, detail="component_index out of range.")
    slot = build_list[payload.component_index]
    if not isinstance(slot, dict):
        raise HTTPException(status_code=500, detail="Stored slot is malformed.")
    alts = slot.get("alternatives")
    if not isinstance(alts, list) or payload.alternative_index >= len(alts):
        raise HTTPException(status_code=400, detail="alternative_index out of range.")

    new_selected = alts[payload.alternative_index]
    old_selected = slot.get("selected")
    new_alts = [a for i, a in enumerate(alts) if i != payload.alternative_index]
    if old_selected is not None:
        new_alts.insert(0, old_selected)

    slot["selected"] = new_selected
    slot["alternatives"] = new_alts
    # Wipe the AI's selection_reason — it described the previous pick. The
    # frontend will fall back to "User-chosen swap" or similar copy.
    slot["selection_reason"] = None
    build_list[payload.component_index] = slot

    # Compatibility ages out the moment the user swaps a part. Mark it stale
    # so the UI can prompt for a re-check (or hide it). We don't auto-rerun
    # here — that's an extra Claude call per click and we want the swap to
    # feel instant.
    if isinstance(result.get("compatibility"), dict):
        result["compatibility"] = {
            **result["compatibility"],
            "stale": True,
        }

    payload_obj["result"] = result
    tool_msg.payload = payload_obj
    tool_msg.content = json.dumps(result)[:8000]
    sess.updated_at = datetime.now(timezone.utc)
    db.commit()

    return FindPartsSwapResponse(
        build=build_list,
        errors=result.get("errors") or [],
        compatibility=result.get("compatibility"),
        tool_call_id=str(payload_obj.get("tool_call_id") or ""),
    )


# ---------------------------------------------------------------------------
# Schematic — generate (and cache) a netlist for a build session
# ---------------------------------------------------------------------------
def _bom_items_from_find_parts(build_list: list) -> list[dict]:
    """Map a stored find_parts `build` into the `bom_items` shape the schematic
    generator expects. Mirrors the derivation the Builder page does client-side:
    prefer MPN, fall back to supplier PN, then the generic component type."""
    items: list[dict] = []
    for i, slot in enumerate(build_list):
        if not isinstance(slot, dict):
            continue
        selected = slot.get("selected") if isinstance(slot.get("selected"), dict) else {}
        component_type = (slot.get("component_type") or "").strip()
        mpn = (
            (selected.get("manufacturer_part_number") or "").strip()
            or (selected.get("supplier_part_number") or "").strip()
            or component_type
        )
        if not mpn:
            continue
        items.append({
            "id": str(i),
            "mpn": mpn,
            "manufacturer": (selected.get("manufacturer") or "").strip(),
            "role": (slot.get("role") or component_type or "").strip(),
            "category": component_type,
        })
    return items


def _first_user_message(db: Session, session_id: int) -> str | None:
    return db.scalar(
        select(ChatMessage.content)
        .where(ChatMessage.session_id == session_id, ChatMessage.role == "user")
        .order_by(ChatMessage.id)
        .limit(1)
    )


@router.post(
    "/sessions/{session_id}/schematic",
    response_model=SessionSchematicResponse,
)
def generate_session_schematic(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_schematic_limit),
):
    """Generate a schematic netlist for this build session and cache it on the
    session row. BOM + description are derived server-side from the session's
    latest `find_parts` turn, so the client doesn't have to reconstruct them.
    Calling again regenerates (overwrites) the cached netlist."""
    sess = _own_session_or_404(db, session_id, user.id)

    pair = _latest_find_parts_messages(db, sess.id)
    if pair is None:
        raise HTTPException(
            status_code=404,
            detail="This project has no sourced parts yet — find parts before generating a schematic.",
        )
    _assistant_msg, tool_msg = pair
    payload_obj = tool_msg.payload if isinstance(tool_msg.payload, dict) else None
    result = payload_obj.get("result") if payload_obj else None
    build_list = result.get("build") if isinstance(result, dict) else None
    if not isinstance(build_list, list) or not build_list:
        raise HTTPException(status_code=500, detail="Stored find_parts payload is malformed.")

    bom_items = _bom_items_from_find_parts(build_list)
    if not bom_items:
        raise HTTPException(
            status_code=400,
            detail="No usable parts found in this project to build a schematic.",
        )

    description = (_first_user_message(db, sess.id) or sess.title or "").strip()
    if len(description) < 10:
        description = "Custom electronics project"
    description = description[:2000]

    try:
        netlist = call_claude_schematic(description, bom_items)
    except Exception:  # noqa: BLE001
        log.exception("session schematic generation failed session_id=%s", sess.id)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=SCHEMATIC_PUBLIC_ERROR,
        )

    validation = validate_netlist(netlist)
    stored = {
        "nodes": netlist.get("nodes") or [],
        "nets": netlist.get("nets") or [],
        "warnings": netlist.get("warnings") or [],
        "validation_errors": validation["errors"],
    }
    sess.schematic = stored
    sess.updated_at = datetime.now(timezone.utc)
    db.commit()

    return SessionSchematicResponse(**stored)


# ---------------------------------------------------------------------------
# Import legacy localStorage history (option C)
# ---------------------------------------------------------------------------
@router.post("/import", response_model=HistoryImportResponse)
def import_history(
    payload: HistoryImportRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_chat_import_limit),
):
    imported = 0
    skipped = 0
    for entry in payload.entries:
        ts = datetime.fromtimestamp(entry.timestamp / 1000, tz=timezone.utc)
        sess = ChatSession(
            user_id=user.id,
            kind=entry.kind,
            title=llm.auto_title_from_message(entry.query),
            created_at=ts,
            updated_at=ts,
        )
        db.add(sess)
        try:
            db.flush()
        except Exception:  # noqa: BLE001
            db.rollback()
            skipped += 1
            continue
        db.add(ChatMessage(
            session_id=sess.id,
            role="user",
            content=entry.query,
            payload={"imported": True, "result_count": entry.result_count},
            created_at=ts,
        ))
        imported += 1
    db.commit()
    return HistoryImportResponse(imported=imported, skipped=skipped)
