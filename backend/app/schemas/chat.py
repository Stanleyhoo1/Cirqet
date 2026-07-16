from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ChatKind = Literal["search", "build"]
MessageRole = Literal["user", "assistant", "tool", "system"]


class ChatMessageOut(BaseModel):
    id: int
    role: MessageRole
    content: str
    payload: dict[str, Any] | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ChatSessionSummary(BaseModel):
    """Lightweight session shape used in the sidebar / Profile list."""
    id: int
    # Opaque URL-safe identifier — what the frontend puts in ?session= links.
    public_id: str
    kind: ChatKind
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: int = 0
    preview: str | None = None  # first user message, trimmed

    model_config = {"from_attributes": True}


class ChatSessionFull(BaseModel):
    id: int
    public_id: str
    kind: ChatKind
    title: str
    created_at: datetime
    updated_at: datetime
    messages: list[ChatMessageOut]
    # Cached schematic netlist, present once the user has generated one for
    # this build (see POST /chat/sessions/{id}/schematic). None otherwise.
    schematic: dict[str, Any] | None = None

    model_config = {"from_attributes": True}


class SessionSchematicResponse(BaseModel):
    """The generated/stored schematic for a session. Mirrors the shape of the
    standalone /schematic route's SchematicResponse so the frontend can reuse
    the same SchematicResult type."""
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    nets: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    validation_errors: list[str] = Field(default_factory=list)


class ChatSessionListResponse(BaseModel):
    sessions: list[ChatSessionSummary]
    next_cursor: str | None = None  # ISO timestamp of the oldest item in the page


class CreateSessionRequest(BaseModel):
    kind: ChatKind
    message: str = Field(min_length=1, max_length=8000)
    # Optional structured kickoff for /app/build forms.
    build_payload: dict[str, Any] | None = None


class SendMessageRequest(BaseModel):
    message: str = Field(min_length=1, max_length=8000)


class RenameSessionRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class SendMessageResponse(BaseModel):
    """Returned by the non-streaming POST /messages endpoint.
    Lists every new message saved this turn (user + assistant + any tool turns)."""
    new_messages: list[ChatMessageOut]


# ---------------- Import legacy localStorage history ----------------------
class HistoryImportEntry(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    timestamp: int  # unix ms
    result_count: int = 0
    kind: ChatKind = "search"


class HistoryImportRequest(BaseModel):
    entries: list[HistoryImportEntry] = Field(default_factory=list, max_length=200)


class HistoryImportResponse(BaseModel):
    imported: int
    skipped: int


class FindPartsSwapRequest(BaseModel):
    component_index: int = Field(ge=0)
    alternative_index: int = Field(ge=0)


class FindPartsSwapResponse(BaseModel):
    """Returns the patched find_parts result so the client can re-render in
    place without re-fetching the whole session."""
    build: list[dict[str, Any]]
    errors: list[str] = Field(default_factory=list)
    compatibility: dict[str, Any] | None = None
    tool_call_id: str
