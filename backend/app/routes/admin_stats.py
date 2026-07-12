"""Admin panel data routes.

JSON endpoints powering the React `/admin/*` panel:
    GET /admin/stats           — single dashboard payload
    GET /admin/users           — paginated user table (filters, sort, search)
    GET /admin/users/export    — CSV download of users
    GET /admin/components      — paginated component table (search, supplier filter)

Every route is protected by `admin_required` (2-hour `cirqet_admin` cookie
issued by `/admin/auth/login`). Routes
that need component data hit asyncpg via `request.app.state.pool`; routes
that need user / chat data hit SQLAlchemy via the regular `get_db` session
since those models live in `app.models`. Two different DB clients sharing
one router is intentional — the components store is wide / read-heavy and
predates ORM mapping; users / chat sessions are ORM-backed.
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import case, desc, func, select
from sqlalchemy.orm import Session

from app.auth.rate_limit import _client_ip, rate_limit
from app.database import get_db
from app.models import (
    AdminAuditLog,
    ChatMessage,
    ChatSession,
    CodeRedemption,
    OAuthIdentity,
    PromoCode,
    User,
)
from app.routes.admin import admin_required
from app.schemas.admin import AdminAuditListResponse, AdminAuditOut
from app.services.audit import record_admin_action
from app.schemas.codes import (
    AdminCodeOut,
    AdminExpireCheckResponse,
    AdminGenerateCodesRequest,
    AdminGenerateCodesResponse,
    AdminRedemptionOut,
    AdminRedemptionsResponse,
    AdminUpdateCodeRequest,
)

router = APIRouter(prefix="/admin", tags=["admin"])

# Per-IP cap on every admin panel endpoint. The admin cookie is the
# real gate — this just protects the DB / export endpoints from a runaway
# tab or scripted abuse if a session leaks. Generous enough that an admin
# clicking through pages never feels it; tight enough that it kills a
# script before it can dump the user table page-by-page.
_admin_panel_limit = rate_limit(
    bucket="admin_panel", max_requests=120, window_seconds=60.0, scope="ip",
)
# Heavyweight: full data dump or destructive (ban / delete / generate codes).
# Lower cap, plain user-or-ip is fine because admin_required already gated
# auth.
_admin_heavy_limit = rate_limit(
    bucket="admin_heavy", max_requests=20, window_seconds=60.0, scope="ip",
)


# ---------------------------------------------------------------------------
# /admin/stats — dashboard payload
# ---------------------------------------------------------------------------
def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


async def _supplier_health(pool: Any) -> tuple[list[dict], list[str]]:
    """Per-supplier listing counts + freshness, plus the names of suppliers
    whose latest sync is older than 24 hours (or null)."""
    rows = await pool.fetch(
        """
        SELECT supplier,
               COUNT(DISTINCT component_id) AS component_count,
               MAX(last_synced_at)          AS last_synced_at
        FROM supplier_listings
        WHERE supplier IS NOT NULL
        GROUP BY supplier
        ORDER BY supplier
        """
    )
    cutoff = _utcnow() - timedelta(hours=24)
    per_supplier: list[dict] = []
    stale: list[str] = []
    for r in rows:
        last = r["last_synced_at"]
        per_supplier.append({
            "supplier": r["supplier"],
            "component_count": int(r["component_count"] or 0),
            "last_synced_at": last.isoformat() if last is not None else None,
        })
        if last is None or last < cutoff:
            stale.append(r["supplier"])
    return per_supplier, stale


def _bom_avg_components(db: Session) -> float:
    """Average component count across persisted build_bom tool results.

    The BOM payload lives at `chat_messages.payload->'result'->'components'`
    where role='tool' and payload->>'name'='build_bom'. We `jsonb_array_length`
    each one and take the mean. Returns 0.0 when nothing has run yet.
    """
    avg = db.execute(
        select(
            func.avg(
                func.jsonb_array_length(
                    func.coalesce(
                        ChatMessage.payload["result"]["components"],
                        func.cast("[]", ChatMessage.payload.type),
                    )
                )
            )
        )
        .where(
            ChatMessage.role == "tool",
            ChatMessage.payload["name"].as_string() == "build_bom",
        )
    ).scalar()
    return float(avg or 0.0)


def _zero_result_search_count(db: Session) -> int:
    """Sessions where the most-recent search_components tool result returned
    `count` 0 (or where no tool ran at all). Counts each session once."""
    # Sessions that ran search_components and got count = 0 in any tool turn.
    zero_subq = (
        select(ChatSession.id)
        .join(ChatMessage, ChatMessage.session_id == ChatSession.id)
        .where(
            ChatSession.kind == "search",
            ChatMessage.role == "tool",
            ChatMessage.payload["name"].as_string() == "search_components",
            func.coalesce(ChatMessage.payload["result"]["count"].as_integer(), 0) == 0,
        )
        .distinct()
    )
    # Search sessions that have NO tool messages (the user typed but nothing
    # ran successfully).
    no_tool_subq = (
        select(ChatSession.id)
        .where(ChatSession.kind == "search")
        .where(
            ~select(ChatMessage.id)
            .where(ChatMessage.session_id == ChatSession.id, ChatMessage.role == "tool")
            .exists()
        )
    )
    union_q = zero_subq.union(no_tool_subq).subquery()
    return db.scalar(select(func.count()).select_from(union_q)) or 0


def _top_search_queries(db: Session, limit: int = 10) -> list[dict]:
    """Group search sessions by the first user message and count.

    Uses a window function over chat_messages so we don't have to join twice.
    The first user message is the search query the user typed.
    """
    first_user = (
        select(
            ChatMessage.session_id.label("session_id"),
            ChatMessage.content.label("content"),
            func.row_number()
            .over(
                partition_by=ChatMessage.session_id,
                order_by=ChatMessage.id,
            )
            .label("rn"),
        )
        .where(ChatMessage.role == "user")
        .subquery()
    )
    rows = db.execute(
        select(first_user.c.content, func.count().label("n"))
        .join(ChatSession, ChatSession.id == first_user.c.session_id)
        .where(ChatSession.kind == "search", first_user.c.rn == 1)
        .group_by(first_user.c.content)
        .order_by(desc("n"))
        .limit(limit)
    ).all()
    return [{"query": (r[0] or "").strip()[:200], "count": int(r[1])} for r in rows]


@router.get("/stats")
async def admin_stats(
    request: Request,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> dict[str, Any]:
    now = _utcnow()
    week_ago = now - timedelta(days=7)
    day_ago = now - timedelta(hours=24)

    # ----- users ----------------------------------------------------------
    total_users = db.scalar(select(func.count(User.id))) or 0
    new_users_week = db.scalar(
        select(func.count(User.id)).where(User.created_at >= week_ago)
    ) or 0

    # Activated = at least one chat session of any kind. (We don't track
    # standalone /api/search calls; chat sessions are the persisted record
    # of user activity.)
    activated_users = db.scalar(
        select(func.count(func.distinct(ChatSession.user_id)))
    ) or 0
    never_searched = max(0, total_users - activated_users)

    # ----- searches (chat sessions kind='search') -------------------------
    total_searches = db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.kind == "search")
    ) or 0
    searches_today = db.scalar(
        select(func.count(ChatSession.id)).where(
            ChatSession.kind == "search", ChatSession.created_at >= day_ago,
        )
    ) or 0
    searches_week = db.scalar(
        select(func.count(ChatSession.id)).where(
            ChatSession.kind == "search", ChatSession.created_at >= week_ago,
        )
    ) or 0
    zero_results = _zero_result_search_count(db)
    top_queries = _top_search_queries(db, limit=10)

    # ----- bom builds (chat sessions kind='build') ------------------------
    total_builds = db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.kind == "build")
    ) or 0
    builds_week = db.scalar(
        select(func.count(ChatSession.id)).where(
            ChatSession.kind == "build", ChatSession.created_at >= week_ago,
        )
    ) or 0
    avg_components = _bom_avg_components(db)

    # ----- chat -----------------------------------------------------------
    total_sessions = db.scalar(select(func.count(ChatSession.id))) or 0
    sessions_week = db.scalar(
        select(func.count(ChatSession.id)).where(ChatSession.created_at >= week_ago)
    ) or 0

    # ----- database health ------------------------------------------------
    per_supplier, stale_suppliers = await _supplier_health(request.app.state.pool)

    return {
        "users": {
            "total_users": int(total_users),
            "new_this_week": int(new_users_week),
            "activated": int(activated_users),
            "never_searched": int(never_searched),
        },
        "searches": {
            "total_searches": int(total_searches),
            "searches_today": int(searches_today),
            "searches_this_week": int(searches_week),
            "zero_result_searches": int(zero_results),
            "top_queries": top_queries,
        },
        "bom_builds": {
            "total_builds": int(total_builds),
            "builds_this_week": int(builds_week),
            "avg_components_per_build": round(avg_components, 2),
        },
        "chat": {
            "total_sessions": int(total_sessions),
            "sessions_this_week": int(sessions_week),
        },
        "database_health": {
            "per_supplier": per_supplier,
            "stale_suppliers": stale_suppliers,
        },
    }


# ---------------------------------------------------------------------------
# /admin/users — paginated table
# ---------------------------------------------------------------------------
SortBy = Literal["created_at", "last_active_at", "total_searches"]
Order = Literal["asc", "desc"]
UserFilter = Literal["all", "activated", "never_searched", "marketing_consent", "banned"]


def _user_query_with_aggregates() -> tuple[Any, Any, Any, Any]:
    """Build a SELECT that joins User to per-user chat-session aggregates.

    Returns (statement, last_active_col, total_searches_col, total_builds_col)
    so callers can reference the computed columns when filtering / sorting.
    """
    # Per-user aggregates over chat_sessions, computed once and joined.
    aggs = (
        select(
            ChatSession.user_id.label("user_id"),
            func.max(ChatSession.updated_at).label("last_active_at"),
            func.count(case((ChatSession.kind == "search", 1))).label("total_searches"),
            func.count(case((ChatSession.kind == "build", 1))).label("total_builds"),
        )
        .group_by(ChatSession.user_id)
        .subquery()
    )

    last_active = aggs.c.last_active_at
    total_searches = func.coalesce(aggs.c.total_searches, 0)
    total_builds = func.coalesce(aggs.c.total_builds, 0)

    stmt = (
        select(
            User.id,
            User.email,
            User.name,
            User.created_at,
            User.marketing_opt_in,
            User.banned_at,
            User.banned_until,
            last_active.label("last_active_at"),
            total_searches.label("total_searches"),
            total_builds.label("total_builds"),
        )
        .outerjoin(aggs, aggs.c.user_id == User.id)
    )
    return stmt, last_active, total_searches, total_builds


def _apply_user_filters(
    stmt, last_active, total_searches, total_builds, *,
    filter_: UserFilter, search: str | None,
):
    if filter_ == "activated":
        stmt = stmt.where((total_searches > 0) | (total_builds > 0))
    elif filter_ == "never_searched":
        stmt = stmt.where(total_searches == 0, total_builds == 0)
    elif filter_ == "marketing_consent":
        stmt = stmt.where(User.marketing_opt_in.is_(True))
    elif filter_ == "banned":
        stmt = stmt.where(User.banned_at.is_not(None))
    if search:
        stmt = stmt.where(User.email.ilike(f"%{search.strip().lower()}%"))
    return stmt


@router.get("/users")
def admin_users(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    sort_by: SortBy = Query(default="created_at"),
    order: Order = Query(default="desc"),
    filter: UserFilter = Query(default="all"),
    search: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> dict[str, Any]:
    base_stmt, last_active, total_searches, total_builds = _user_query_with_aggregates()
    base_stmt = _apply_user_filters(
        base_stmt, last_active, total_searches, total_builds,
        filter_=filter, search=search,
    )

    # Total count from the same filtered query (wrap in subquery so the
    # joined aggregates and where clauses are honored).
    total_count = db.scalar(
        select(func.count()).select_from(base_stmt.subquery())
    ) or 0

    sort_col = {
        "created_at": User.created_at,
        "last_active_at": last_active,
        "total_searches": total_searches,
    }[sort_by]
    sort_expr = sort_col.asc() if order == "asc" else sort_col.desc()
    # Stable secondary sort by id so equal timestamps don't shuffle pages.
    stmt = base_stmt.order_by(sort_expr, User.id.asc()).limit(page_size).offset((page - 1) * page_size)

    rows = db.execute(stmt).all()
    users = [
        {
            "id": r.id,
            "email": r.email,
            "full_name": r.name,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "last_active_at": r.last_active_at.isoformat() if r.last_active_at else None,
            "marketing_emails_consent": bool(r.marketing_opt_in),
            "banned_at": r.banned_at.isoformat() if r.banned_at else None,
            "banned_until": r.banned_until.isoformat() if r.banned_until else None,
            "is_banned": r.banned_at is not None,
            "total_searches": int(r.total_searches or 0),
            "total_builds": int(r.total_builds or 0),
            "activated": (int(r.total_searches or 0) + int(r.total_builds or 0)) > 0,
        }
        for r in rows
    ]
    total_pages = max(1, (int(total_count) + page_size - 1) // page_size)
    return {
        "users": users,
        "total_count": int(total_count),
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@router.get("/users/export")
def admin_users_export(
    consent_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
):
    """Two flavours of user export, branched on `consent_only`.

    - `consent_only=true`  → CSV of users with `marketing_opt_in=true`. This
      is the "Export Marketing List" button — purpose-built for marketing
      tools that want a simple email list.
    - `consent_only=false` (default) → JSON data dump of every user, with
      OAuth identities and full chat-session/message history nested under
      each row. This is the "Export All" button: a structured copy of
      everything we store about each user, since we don't track standalone
      search history. The file can grow with conversation volume — there's
      no pagination here because the whole point is a one-shot snapshot.
    """
    today = _utcnow().strftime("%Y-%m-%d")

    if consent_only:
        # ----- CSV path: marketing list -----------------------------------
        base_stmt, _last, total_searches, total_builds = _user_query_with_aggregates()
        base_stmt = (
            base_stmt
            .where(User.marketing_opt_in.is_(True))
            .order_by(User.created_at.asc(), User.id.asc())
        )

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "id", "email", "full_name", "created_at", "last_active_at",
            "marketing_emails_consent", "is_banned", "banned_at", "banned_until",
            "total_searches", "total_builds", "activated",
        ])
        for r in db.execute(base_stmt).all():
            banned_until = getattr(r, "banned_until", None)
            writer.writerow([
                r.id,
                r.email,
                r.name or "",
                r.created_at.isoformat() if r.created_at else "",
                r.last_active_at.isoformat() if r.last_active_at else "",
                "true" if r.marketing_opt_in else "false",
                "true" if r.banned_at else "false",
                r.banned_at.isoformat() if r.banned_at else "",
                banned_until.isoformat() if banned_until else "",
                int(r.total_searches or 0),
                int(r.total_builds or 0),
                "true" if (int(r.total_searches or 0) + int(r.total_builds or 0)) > 0 else "false",
            ])

        buf.seek(0)
        filename = f"cirqet_marketing_{today}.csv"
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # ----- JSON path: full data dump --------------------------------------
    users = db.execute(
        select(User).order_by(User.created_at.asc(), User.id.asc())
    ).scalars().all()

    # Pull every OAuth identity + chat session + chat message in three
    # batched queries instead of N+1-ing per user. Then group by user_id /
    # session_id in Python — fastest path on a beta-sized DB.
    oauth_rows = db.execute(
        select(
            OAuthIdentity.user_id,
            OAuthIdentity.provider,
            OAuthIdentity.email,
            OAuthIdentity.created_at,
        )
    ).all()
    oauth_by_user: dict[int, list[dict[str, Any]]] = {}
    for r in oauth_rows:
        oauth_by_user.setdefault(r.user_id, []).append({
            "provider": r.provider,
            "email": r.email,
            "linked_at": r.created_at.isoformat() if r.created_at else None,
        })

    session_rows = db.execute(
        select(
            ChatSession.id,
            ChatSession.user_id,
            ChatSession.kind,
            ChatSession.title,
            ChatSession.created_at,
            ChatSession.updated_at,
        ).order_by(ChatSession.user_id, ChatSession.id)
    ).all()
    sessions_by_user: dict[int, list[dict[str, Any]]] = {}
    sessions_by_id: dict[int, dict[str, Any]] = {}
    for r in session_rows:
        sess = {
            "id": r.id,
            "kind": r.kind,
            "title": r.title,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            "messages": [],
        }
        sessions_by_user.setdefault(r.user_id, []).append(sess)
        sessions_by_id[r.id] = sess

    if sessions_by_id:
        msg_rows = db.execute(
            select(
                ChatMessage.session_id,
                ChatMessage.role,
                ChatMessage.content,
                ChatMessage.created_at,
            )
            .where(ChatMessage.session_id.in_(sessions_by_id.keys()))
            .order_by(ChatMessage.session_id, ChatMessage.id)
        ).all()
        for r in msg_rows:
            sess = sessions_by_id.get(r.session_id)
            if sess is None:
                continue
            sess["messages"].append({
                "role": r.role,
                "content": r.content,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            })

    payload = {
        "exported_at": _utcnow().isoformat(),
        "user_count": len(users),
        "users": [
            {
                "id": u.id,
                "email": u.email,
                "name": u.name,
                "role": u.role,
                "marketing_opt_in": bool(u.marketing_opt_in),
                "banned_at": u.banned_at.isoformat() if u.banned_at else None,
                "banned_until": (
                    u.banned_until.isoformat()
                    if getattr(u, "banned_until", None) is not None
                    else None
                ),
                "created_at": u.created_at.isoformat() if u.created_at else None,
                "updated_at": u.updated_at.isoformat() if u.updated_at else None,
                "member_since": u.member_since.isoformat() if u.member_since else None,
                "oauth_identities": oauth_by_user.get(u.id, []),
                "chat_sessions": sessions_by_user.get(u.id, []),
            }
            for u in users
        ],
    }

    body = io.StringIO()
    import json as _json  # local alias — file already imports json at top
    _json.dump(payload, body, indent=2, ensure_ascii=False)
    body.seek(0)
    filename = f"cirqet_users_export_{today}.json"
    return StreamingResponse(
        iter([body.getvalue()]),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# /admin/users/{id}/{action} — ban / unban / delete
# ---------------------------------------------------------------------------
def _user_summary(u: User) -> dict[str, Any]:
    """Compact dict the frontend can splice into its row state after a
    ban/unban toggle. Only includes the fields the table actually shows."""
    return {
        "id": u.id,
        "email": u.email,
        "is_banned": u.banned_at is not None,
        "banned_at": u.banned_at.isoformat() if u.banned_at else None,
        "banned_until": u.banned_until.isoformat() if u.banned_until else None,
    }


# Bound the ban duration so a typo (or a UI bug) can't lock someone out
# for years. ~10 years is well past anything an admin would set
# deliberately — true perma bans use null, not "10000 hours".
_MAX_BAN_HOURS = 24 * 365 * 10


@router.post("/users/{user_id}/ban")
def admin_ban_user(
    user_id: int,
    request: Request,
    duration_hours: float | None = Query(
        default=None,
        ge=0,
        le=_MAX_BAN_HOURS,
        description="Length of the ban in hours. Omit (or null) for a permanent ban.",
    ),
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> dict[str, Any]:
    """Mark a user banned. Their auth dependency starts returning None on
    the next request, which 401s every protected endpoint they hit. We
    don't touch their JWT — letting it expire naturally avoids a separate
    blacklist table for what's effectively a flag.

    `duration_hours` controls expiry:
      - omitted / null   → permanent ban (banned_until stays NULL).
      - any positive     → temporary ban; banned_until = now + duration.
    Temp bans auto-clear on read once banned_until passes (handled in
    `auth.dependencies.is_user_banned`)."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    user.banned_at = _utcnow()
    user.banned_until = (
        _utcnow() + timedelta(hours=duration_hours)
        if duration_hours is not None
        else None
    )
    db.commit()
    db.refresh(user)
    record_admin_action(
        db, action="user.ban", target_type="user", target_id=str(user_id),
        detail={"duration_hours": duration_hours}, ip=_client_ip(request),
    )
    return _user_summary(user)


@router.post("/users/{user_id}/unban")
def admin_unban_user(
    user_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> dict[str, Any]:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if user.banned_at is not None or user.banned_until is not None:
        user.banned_at = None
        user.banned_until = None
        db.commit()
        db.refresh(user)
    record_admin_action(
        db, action="user.unban", target_type="user", target_id=str(user_id),
        ip=_client_ip(request),
    )
    return _user_summary(user)


@router.delete("/users/{user_id}")
def admin_delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> dict[str, Any]:
    """Hard-delete a user and everything cascade-bound to them (chat
    sessions, oauth identities, messages). Use with care — this is a real
    delete, not a soft-delete; for reversible removals use ban instead."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    db.delete(user)
    db.commit()
    return {"deleted": True, "id": user_id}


# ---------------------------------------------------------------------------
# /admin/components — paginated component listing
# ---------------------------------------------------------------------------
@router.get("/components")
async def admin_components(
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    supplier: str | None = Query(default=None),
    search: str | None = Query(default=None),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> dict[str, Any]:
    pool = request.app.state.pool
    where: list[str] = []
    params: list[Any] = []

    if search and search.strip():
        params.append(f"%{search.strip()}%")
        where.append(
            f"(c.mpn ILIKE ${len(params)} OR coalesce(c.description, '') ILIKE ${len(params)})"
        )

    if supplier and supplier.strip().lower() != "all":
        params.append(supplier)
        # Filter by component having at least one listing on this supplier.
        where.append(
            f"EXISTS (SELECT 1 FROM supplier_listings sl "
            f"WHERE sl.component_id = c.id AND sl.supplier = ${len(params)})"
        )

    where_sql = ("WHERE " + " AND ".join(where)) if where else ""
    count_sql = f"SELECT COUNT(*) FROM components c {where_sql}"

    list_sql = f"""
        SELECT c.id, c.mpn, c.manufacturer, c.description, c.category,
               COALESCE(agg.supplier_count, 0) AS supplier_count,
               agg.last_synced_at              AS last_synced_at
        FROM components c
        LEFT JOIN (
            SELECT component_id,
                   COUNT(DISTINCT supplier) AS supplier_count,
                   MAX(last_synced_at)      AS last_synced_at
            FROM supplier_listings
            GROUP BY component_id
        ) agg ON agg.component_id = c.id
        {where_sql}
        ORDER BY c.updated_at DESC NULLS LAST, c.created_at DESC NULLS LAST
        LIMIT ${len(params) + 1} OFFSET ${len(params) + 2}
    """

    async with pool.acquire() as conn:
        total = await conn.fetchval(count_sql, *params)
        rows = await conn.fetch(list_sql, *params, page_size, (page - 1) * page_size)

    components = [
        {
            "id": str(r["id"]),
            "mpn": r["mpn"],
            "manufacturer": r["manufacturer"],
            "description": r["description"],
            "category": r["category"],
            "supplier_count": int(r["supplier_count"] or 0),
            "last_synced_at": r["last_synced_at"].isoformat() if r["last_synced_at"] else None,
        }
        for r in rows
    ]
    total_count = int(total or 0)
    total_pages = max(1, (total_count + page_size - 1) // page_size)
    return {
        "components": components,
        "total_count": total_count,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


# ===========================================================================
# /admin/codes — promo-code admin management
# ===========================================================================
import secrets

# Alphabet for generated codes — uppercase letters + digits, with the
# easily-confused glyphs removed (0/O, 1/I/L). 30 symbols × 12 positions
# ≈ 5.3e17 unique codes per template, so the uniqueness retry loop in
# `_generate_unique_code` essentially never fires in practice.
_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _generate_code_string() -> str:
    """Format: XXXX-XXXX-XXXX (3 groups of 4 from `_CODE_ALPHABET`)."""
    pick = lambda n: "".join(secrets.choice(_CODE_ALPHABET) for _ in range(n))
    return f"{pick(4)}-{pick(4)}-{pick(4)}"


def _generate_unique_code(db: Session, *, max_attempts: int = 5) -> str:
    """Generate a code that doesn't yet exist in promo_codes.code.

    The unique constraint on `code` would catch a collision at insert
    time anyway, but checking up front lets us batch-insert N rows
    cleanly in one commit. With ~5e17 keyspace, retries should never
    happen — the bound is purely a paranoia guard against a misconfigured
    DB or a bug in the alphabet."""
    for _ in range(max_attempts):
        candidate = _generate_code_string()
        exists = db.query(
            db.query(PromoCode.id).filter(
                func.lower(PromoCode.code) == candidate.lower()
            ).exists()
        ).scalar()
        if not exists:
            return candidate
    # Astronomically unlikely. Surface as a 500 rather than silently retry.
    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Could not generate a unique code; try again.",
    )


@router.get("/codes", response_model=list[AdminCodeOut])
def admin_list_codes(
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> list[AdminCodeOut]:
    """All promo codes, newest first. The frontend table renders this
    directly; no pagination yet because the volume is small (admin-side,
    one row per generated code, ~hundreds total even after a year)."""
    rows = db.execute(
        select(PromoCode).order_by(PromoCode.created_at.desc(), PromoCode.id.desc())
    ).scalars().all()
    return [AdminCodeOut.model_validate(r) for r in rows]


@router.post("/codes", response_model=AdminGenerateCodesResponse, status_code=status.HTTP_201_CREATED)
def admin_generate_codes(
    payload: AdminGenerateCodesRequest,
    request: Request,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> AdminGenerateCodesResponse:
    """Batch-generate `quantity` new codes sharing the same metadata
    (description / tier / duration / cap / expiry / created_by). Returns
    the freshly-created rows in insertion order so the modal can show
    the codes for the admin to copy."""
    rows: list[PromoCode] = []
    for _ in range(payload.quantity):
        code = _generate_unique_code(db)
        rows.append(PromoCode(
            code=code,
            description=payload.description,
            tier=payload.tier,
            duration_days=payload.duration_days,
            max_redemptions=payload.max_redemptions,
            expires_at=payload.expires_at,
            created_by=payload.created_by,
            is_active=True,
        ))
    db.add_all(rows)
    db.commit()
    for r in rows:
        db.refresh(r)
    record_admin_action(
        db, action="promo.create", target_type="promo_code",
        detail={"quantity": payload.quantity, "tier": payload.tier},
        ip=_client_ip(request),
    )
    return AdminGenerateCodesResponse(
        codes=[AdminCodeOut.model_validate(r) for r in rows],
    )


@router.patch("/codes/{code_id}", response_model=AdminCodeOut)
def admin_update_code(
    code_id: str,
    payload: AdminUpdateCodeRequest,
    request: Request,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> AdminCodeOut:
    """PATCH a single code. Only fields the request body explicitly set
    (`model_fields_set`) are written, so the body `{"is_active": false}`
    leaves description / max_redemptions / expires_at alone."""
    code = db.get(PromoCode, code_id)
    if code is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Code not found.")
    sent = payload.model_fields_set
    if "is_active" in sent and payload.is_active is not None:
        code.is_active = payload.is_active
    if "max_redemptions" in sent:
        # Allow explicit null to clear the cap (== unlimited). 0 also clears,
        # since "redeem zero times" is the same as "no cap" semantically here.
        code.max_redemptions = payload.max_redemptions or None
    if "expires_at" in sent:
        code.expires_at = payload.expires_at
    if "description" in sent:
        code.description = payload.description
    db.add(code)
    db.commit()
    db.refresh(code)
    record_admin_action(
        db, action="promo.update", target_type="promo_code", target_id=str(code_id),
        detail={"fields": sorted(sent)}, ip=_client_ip(request),
    )
    return AdminCodeOut.model_validate(code)


@router.delete("/codes/{code_id}", response_model=AdminCodeOut)
def admin_delete_code(
    code_id: str,
    request: Request,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> AdminCodeOut:
    """Soft-delete: flip is_active to False. We never hard-delete a code
    because the redemption history (code_redemptions rows) FK-points at
    it; preserving the row keeps audit traceability for a banned user
    who ask "when did I redeem this?"."""
    code = db.get(PromoCode, code_id)
    if code is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Code not found.")
    if code.is_active:
        code.is_active = False
        db.add(code)
        db.commit()
        db.refresh(code)
    record_admin_action(
        db, action="promo.delete", target_type="promo_code", target_id=str(code_id),
        ip=_client_ip(request),
    )
    return AdminCodeOut.model_validate(code)


@router.get("/codes/{code_id}/redemptions", response_model=AdminRedemptionsResponse)
def admin_code_redemptions(
    code_id: str,
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> AdminRedemptionsResponse:
    """All redemptions of a single code, joined with users for email."""
    if db.get(PromoCode, code_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Code not found.")
    rows = db.execute(
        select(
            CodeRedemption.user_id,
            User.email,
            CodeRedemption.redeemed_at,
            CodeRedemption.access_expires_at,
        )
        .join(User, User.id == CodeRedemption.user_id, isouter=True)
        .where(CodeRedemption.code_id == code_id)
        .order_by(CodeRedemption.redeemed_at.desc())
    ).all()
    return AdminRedemptionsResponse(
        redemptions=[
            AdminRedemptionOut(
                user_id=r.user_id,
                email=r.email,
                redeemed_at=r.redeemed_at,
                access_expires_at=r.access_expires_at,
            )
            for r in rows
        ],
    )


@router.post("/codes/expire-check", response_model=AdminExpireCheckResponse)
def admin_codes_expire_check(
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_heavy_limit),
) -> AdminExpireCheckResponse:
    """Sweep-downgrade users whose tier_expires_at has passed.

    Idempotent — only flips users who currently have a non-free tier with
    a past expiry; running it twice in a row downgrades nothing on the
    second pass. Intended to be called by a cron job; the admin button
    exists so the operator can trigger it manually before the cron is
    set up.

    NOTE: we don't touch the underlying code_redemptions rows. Their
    access_expires_at is the source of truth for "did this user have
    access on date X?" — we just sync the user's surface-level tier."""
    now = _utcnow()
    rows = db.execute(
        select(User)
        .where(User.current_tier != "free")
        .where(User.tier_expires_at.is_not(None))
        .where(User.tier_expires_at < now)
    ).scalars().all()
    for u in rows:
        u.current_tier = "free"
        u.tier_expires_at = None
        u.tier_source = None
        db.add(u)
    db.commit()
    return AdminExpireCheckResponse(downgraded_count=len(rows))


# ===========================================================================
# /admin/audit — read-only, paginated view of the append-only audit log
# ===========================================================================
@router.get("/audit", response_model=AdminAuditListResponse)
def admin_audit(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_panel_limit),
) -> AdminAuditListResponse:
    """Newest-first page of admin audit entries. Read-only — there is no
    endpoint that mutates or deletes rows, keeping the log append-only."""
    total = db.scalar(select(func.count(AdminAuditLog.id))) or 0
    rows = db.execute(
        select(AdminAuditLog)
        .order_by(AdminAuditLog.created_at.desc(), AdminAuditLog.id.desc())
        .limit(page_size)
        .offset((page - 1) * page_size)
    ).scalars().all()
    total_pages = max(1, (int(total) + page_size - 1) // page_size)
    return AdminAuditListResponse(
        entries=[AdminAuditOut.model_validate(r) for r in rows],
        total_count=int(total),
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )
