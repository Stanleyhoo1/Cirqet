import asyncio
import json
import logging
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import ChatMessage, ChatSession, User
from app.schemas import (
    BuildComponentsRequest,
    BuildComponentsResponse,
    CompatibilityIssue,
    CompatibilityReport,
    ComponentBuild,
    FindPartsRequest,
    FindPartsResponse,
    PartOption,
)
from app.services.claude import (
    call_claude,
    call_claude_compatibility_check,
    call_claude_keywords,
    call_claude_optimize_build,
)
from ingestion import db as ingestion_db
from ingestion.embed import generate_embedding

router = APIRouter()
logger = logging.getLogger(__name__)

# Each /build-components or /find-parts call fans out to multiple Claude
# completions + supplier searches. 10/min per account is roughly an order
# of magnitude over normal interactive use.
_build_rate_limit = rate_limit(bucket="build", max_requests=10, window_seconds=60.0)

_FIND_PARTS_PER_SUPPLIER = 5
_FIND_PARTS_MAX_CANDIDATES = 8
_DB_SUPPLIERS = ["digikey", "mouser", "element14", "adafruit", "sparkfun", "seeed", "pololu"]

# Tape-and-reel and similar bulk-only listings often have a min order in the
# thousands. Anything above this is treated as bulk-only when the user opts out
# of bulk purchasing. 50 leaves room for "buy a strip of 50" but excludes the
# 1000/2500/5000 reel cuts that are inappropriate for hobbyists.
_INDIVIDUAL_MOQ_LIMIT = 50


def _row_to_part_option(row: dict) -> PartOption:
    return PartOption(
        provider=row["supplier"],
        title=row.get("description") or "",
        manufacturer=row.get("manufacturer"),
        manufacturer_part_number=row.get("mpn"),
        supplier_part_number=row.get("supplier_pn"),
        unit_price=float(row["unit_price"]) if row.get("unit_price") is not None else None,
        min_order_qty=row.get("min_order_qty"),
        price_currency="USD",
        in_stock_quantity=row.get("stock_qty"),
        datasheet_url=row.get("datasheet_url"),
        product_url=None,
        image_url=row.get("image_url"),
    )


@router.post("/build-components", response_model=BuildComponentsResponse, tags=["build"])
def build_components(
    payload: BuildComponentsRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_build_rate_limit),
):
    constraints = {
        k: v
        for k, v in payload.model_dump().items()
        if k != "description" and v
    }
    try:
        result = call_claude(payload.description, constraints)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return BuildComponentsResponse(**result)


def _persist_find_parts_to_session(
    db: Session,
    *,
    user_id: int,
    session_id: int,
    payload: FindPartsRequest,
    response: FindPartsResponse,
) -> None:
    """Append a synthetic `find_parts` tool turn to the chat session.

    Same shape the build kickoff uses for `build_bom` (assistant message
    with a `tool_calls` payload + a `tool` message keyed by `tool_call_id`),
    so the chat thread renders it the same way without any special-casing.
    Silently no-ops if the session doesn't belong to the caller — find-parts
    itself already succeeded, no point in 4xxing the response.
    """
    sess = db.get(ChatSession, session_id)
    if sess is None or sess.user_id != user_id:
        return

    tool_call_id = f"find_parts_{session_id}_{int(time.time() * 1000)}"
    arguments = {
        "components": [c.model_dump(exclude_none=True) for c in payload.components],
        "urgency": payload.urgency,
        "bulk_purchase": payload.bulk_purchase,
    }
    result_dict = response.model_dump()

    db.add(ChatMessage(
        session_id=session_id,
        role="assistant",
        content="",
        payload={
            "tool_calls": [{
                "id": tool_call_id,
                "type": "function",
                "function": {
                    "name": "find_parts",
                    "arguments": json.dumps(arguments),
                },
            }],
        },
    ))
    db.add(ChatMessage(
        session_id=session_id,
        role="tool",
        content=json.dumps(result_dict)[:8000],
        payload={
            "tool_call_id": tool_call_id,
            "name": "find_parts",
            "arguments": arguments,
            "result": result_dict,
        },
    ))
    sess.updated_at = datetime.now(timezone.utc)
    db.commit()


@router.post("/find-parts", response_model=FindPartsResponse, tags=["build"])
async def find_parts(
    request: Request,
    payload: FindPartsRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_build_rate_limit),
):
    components = [c.model_dump() for c in payload.components]
    errors: list[str] = []

    # Step 1: Generate search keywords for every component via Claude
    try:
        keywords_result = call_claude_keywords(components)
        keywords_map: dict[int, str] = {
            item["component_index"]: item["keywords"]
            for item in keywords_result
            if "component_index" in item and item.get("keywords")
        }
    except Exception as exc:
        errors.append(f"Keyword generation failed: {exc}")
        keywords_map = {}

    # Step 2: For each component, embed the keyword and pull top-N per supplier from the DB
    pool = request.app.state.pool

    async def candidates_for(idx: int, comp: dict) -> list[PartOption]:
        kw = keywords_map.get(idx) or comp["type"]
        if len(kw.strip()) < 2:
            kw = comp["type"]
        logger.info(
            "find_parts_search component=%d type=%r keywords=%r",
            idx, comp["type"], kw,
        )
        try:
            embedding = await generate_embedding(kw)
            rows = await ingestion_db.search_parts_per_supplier(
                pool,
                embedding,
                suppliers=_DB_SUPPLIERS,
                per_supplier_limit=_FIND_PARTS_PER_SUPPLIER,
            )
        except Exception as exc:
            errors.append(f"DB search failed for component {comp.get('type')!r}: {exc}")
            return []
        return [_row_to_part_option(r) for r in rows]

    candidate_lists = await asyncio.gather(*(candidates_for(i, c) for i, c in enumerate(components)))
    comp_results: dict[int, list[PartOption]] = {i: list(parts) for i, parts in enumerate(candidate_lists)}

    # Pre-filter candidates per slot before Claude sees them:
    #  - Urgent urgency drops out-of-stock parts (can't get them this week).
    #  - When the user isn't buying in bulk, drop tape-and-reel-only listings.
    #    Anything with MOQ > _INDIVIDUAL_MOQ_LIMIT is treated as a bulk-only
    #    listing the hobbyist user shouldn't be steered toward. We only enforce
    #    this if at least one low-MOQ candidate remains, so we never strand a
    #    slot with zero options because every supplier sells in reels.
    for i in range(len(components)):
        if payload.urgency == "urgent":
            comp_results[i] = [r for r in comp_results[i] if (r.in_stock_quantity or 0) > 0]
        if not payload.bulk_purchase:
            low_moq = [
                r for r in comp_results[i]
                if (r.min_order_qty or 1) <= _INDIVIDUAL_MOQ_LIMIT
            ]
            if low_moq:
                comp_results[i] = low_moq
        comp_results[i].sort(key=lambda r: (
            (r.in_stock_quantity or 0) == 0,
            r.unit_price is None,
            r.unit_price if r.unit_price is not None else float("inf"),
        ))
        comp_results[i] = comp_results[i][:_FIND_PARTS_MAX_CANDIDATES]

    # Step 3: Claude picks optimal selection + alternatives
    candidates_as_dicts = [
        [p.model_dump() for p in comp_results[i]]
        for i in range(len(components))
    ]
    try:
        selections = call_claude_optimize_build(
            components, candidates_as_dicts,
            urgency=payload.urgency,
            bulk_purchase=payload.bulk_purchase,
        )
        selection_map: dict[int, dict] = {
            s["component_index"]: s for s in selections if "component_index" in s
        }
    except Exception as exc:
        errors.append(f"Build optimization failed: {exc}")
        selection_map = {}

    # Step 4: Assemble build
    build: list[ComponentBuild] = []
    for i, comp in enumerate(components):
        candidates = comp_results[i]
        sel_info = selection_map.get(i)

        if sel_info:
            sel_idx = sel_info.get("selected_idx", 0)
            alt_idxs = sel_info.get("alternative_idxs") or []
            reason = sel_info.get("reason")
            if sel_idx == -1 or not candidates:
                selected = None
                alternatives = []
            elif isinstance(sel_idx, int) and 0 <= sel_idx < len(candidates):
                selected = candidates[sel_idx]
                alternatives = [
                    candidates[j]
                    for j in alt_idxs
                    if isinstance(j, int) and 0 <= j < len(candidates) and j != sel_idx
                ][:4]
            else:
                selected = candidates[0]
                alternatives = candidates[1:5]
        elif candidates:
            selected = candidates[0]
            alternatives = candidates[1:5]
            reason = None
        else:
            selected = None
            alternatives = []
            reason = None

        build.append(ComponentBuild(
            component_type=comp["type"],
            specs=comp.get("specs") or {},
            required=comp.get("required", True),
            role=comp.get("role"),
            quantity=comp.get("quantity", 1) or 1,
            selected=selected,
            alternatives=alternatives,
            selection_reason=reason,
        ))

    # Compatibility review on the chosen set. Advisory; failures degrade to
    # an empty report rather than blocking find-parts. Runs off-thread because
    # the Anthropic SDK is sync and we don't want to block the event loop.
    compat_dict: dict | None = None
    project_description = ""
    for comp in components:
        spec_str = ", ".join(f"{k}={v}" for k, v in (comp.get("specs") or {}).items())
        if spec_str:
            project_description += f"{comp.get('type')} ({spec_str})\n"
    selected_dicts: list[dict | None] = [
        slot.selected.model_dump() if slot.selected else None
        for slot in build
    ]
    component_dicts: list[dict] = [
        {
            "type": slot.component_type,
            "role": slot.role,
            "quantity": slot.quantity,
            "specs": slot.specs,
        }
        for slot in build
    ]
    try:
        compat_dict = await asyncio.to_thread(
            call_claude_compatibility_check,
            project_description,
            component_dicts,
            selected_dicts,
        )
    except Exception:  # noqa: BLE001
        logger.exception("find_parts: compatibility check failed")
        compat_dict = None

    compatibility = None
    if compat_dict and (compat_dict.get("summary") or compat_dict.get("issues")):
        # Only attach if we actually got something useful; otherwise leave
        # null and the UI hides the banner.
        try:
            compatibility = CompatibilityReport(
                summary=str(compat_dict.get("summary") or ""),
                issues=[
                    CompatibilityIssue(
                        severity=str(i.get("severity") or "info"),
                        components=[c for c in (i.get("components") or []) if isinstance(c, int)],
                        message=str(i.get("message") or "")[:600],
                    )
                    for i in (compat_dict.get("issues") or [])
                    if isinstance(i, dict) and i.get("message")
                ],
            )
        except Exception:  # noqa: BLE001
            logger.exception("find_parts: malformed compatibility payload")
            compatibility = None

    response = FindPartsResponse(build=build, errors=errors, compatibility=compatibility)

    if payload.session_id is not None:
        try:
            _persist_find_parts_to_session(
                db,
                user_id=user.id,
                session_id=payload.session_id,
                payload=payload,
                response=response,
            )
        except Exception:  # noqa: BLE001
            logger.exception(
                "find_parts: failed to persist to chat session %s", payload.session_id,
            )

    return response
