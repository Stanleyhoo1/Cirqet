"""Chat endpoints — sessions + messages backed by chat_sessions / chat_messages.

Listing/get/delete are JSON. `POST /sessions` and
`POST /sessions/{id}/messages` are Server-Sent-Events streams that pipe model
text + tool-call events to the client as they happen, then persist the full
turn at the end.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.database import get_db
from app.models import ChatMessage, ChatSession, User
from app.schemas.chat import (
    ChatMessageOut,
    ChatSessionFull,
    ChatSessionListResponse,
    ChatSessionSummary,
    CreateSessionRequest,
    HistoryImportRequest,
    HistoryImportResponse,
    SendMessageRequest,
)
from app.services import llm

router = APIRouter(prefix="/chat", tags=["chat"])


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
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sess = _own_session_or_404(db, session_id, user.id)
    msgs = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == sess.id)
            .order_by(ChatMessage.id)
        )
    )
    return ChatSessionFull(
        id=sess.id,
        kind=sess.kind,  # type: ignore[arg-type]
        title=sess.title,
        created_at=sess.created_at,
        updated_at=sess.updated_at,
        messages=[ChatMessageOut.model_validate(m) for m in msgs],
    )


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(
    session_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sess = _own_session_or_404(db, session_id, user.id)
    db.delete(sess)
    db.commit()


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

        async for event in runner.events():
            yield _sse(event)

        # Stream finished — persist messages and emit final event.
        rows = _persist_turn_messages(db, sess.id, runner.new_messages)
        sess.updated_at = datetime.now(timezone.utc)
        # Auto-update the title from the first user message if it's still default.
        if is_new_session and runner.new_messages:
            sess.title = llm.auto_title_from_message(runner.new_messages[0]["content"])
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
):
    sess = ChatSession(
        user_id=user.id,
        kind=payload.kind,
        title=llm.auto_title_from_message(payload.message),
    )
    db.add(sess)
    # Commit the session row up-front so its ID is durable even if the
    # client disconnects mid-stream (e.g. they hit "Continue refining"
    # before the model finishes its closing chatter). Messages are
    # batched into a second commit at the end of the stream.
    db.commit()
    db.refresh(sess)

    runner = llm.StreamRunner(
        pool=request.app.state.pool,
        kind=sess.kind,
        prior_db_messages=[],
        new_user_message=payload.message,
    )
    return _stream_response(db, sess, runner, is_new_session=True)


@router.post("/sessions/{session_id}/messages")
async def send_message_streaming(
    session_id: int,
    payload: SendMessageRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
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
# Import legacy localStorage history (option C)
# ---------------------------------------------------------------------------
@router.post("/import", response_model=HistoryImportResponse)
def import_history(
    payload: HistoryImportRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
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
