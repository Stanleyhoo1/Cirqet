from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
from threading import Lock
from typing import Callable

from fastapi import APIRouter, HTTPException, status

from app.schemas import (
    BuildComponentsRequest,
    BuildComponentsResponse,
    ComponentBuild,
    FindPartsRequest,
    FindPartsResponse,
    PartOption,
)
from app.services.cache import cached_supplier_search
from app.services.claude import call_claude, call_claude_keywords, call_claude_optimize_build
from app.services.suppliers import (
    adafruit_client,
    digikey_client,
    element14_client,
    mouser_client,
    row_to_part_option,
)

router = APIRouter()

_FIND_PARTS_PER_SUPPLIER = 5
_FIND_PARTS_MAX_CANDIDATES = 8
_FIND_PARTS_SUPPLIER_TIMEOUT = 90


@router.post("/build-components", response_model=BuildComponentsResponse, tags=["build"])
def build_components(payload: BuildComponentsRequest):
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


@router.post("/find-parts", response_model=FindPartsResponse, tags=["build"])
def find_parts(payload: FindPartsRequest):
    components = [c.model_dump() for c in payload.components]
    errors: list[str] = []

    # Step 1: Generate search keywords for every component via Claude
    try:
        keywords_result = call_claude_keywords(components)
        keywords_map: dict[str, str] = {
            item["component_type"]: item["keywords"]
            for item in keywords_result
            if item.get("component_type") and item.get("keywords")
        }
    except Exception as exc:
        errors.append(f"Keyword generation failed: {exc}")
        keywords_map = {}

    # Step 2: Four supplier threads run concurrently, each looping over all components.
    providers = [
        ("digikey", digikey_client.search_products),
        ("mouser", mouser_client.search_products),
        ("element14", element14_client.search_products),
        ("adafruit", adafruit_client.search_products),
    ]

    comp_results: dict[int, list[PartOption]] = {i: [] for i in range(len(components))}
    results_lock = Lock()

    def search_supplier(provider: str, searcher: Callable) -> list[str]:
        supplier_errors: list[str] = []
        for i, comp in enumerate(components):
            kw = keywords_map.get(comp["type"]) or comp["type"]
            if len(kw.strip()) < 2:
                kw = comp["type"]
            try:
                rows = cached_supplier_search(provider, kw, _FIND_PARTS_PER_SUPPLIER, searcher)
                parts = [row_to_part_option(provider, r) for r in rows[:_FIND_PARTS_PER_SUPPLIER]]
                with results_lock:
                    comp_results[i].extend(parts)
            except Exception as exc:
                supplier_errors.append(f"{provider} search failed for component {i}: {exc}")
        return supplier_errors

    with ThreadPoolExecutor(max_workers=4) as executor:
        futures = {executor.submit(search_supplier, prov, searcher): prov for prov, searcher in providers}
        try:
            for future in as_completed(futures, timeout=_FIND_PARTS_SUPPLIER_TIMEOUT):
                try:
                    errors.extend(future.result())
                except Exception as exc:
                    errors.append(f"Supplier search error: {exc}")
        except FuturesTimeoutError:
            errors.append("Supplier search timed out — some results may be missing. Try fewer components.")

    # Sort each slot: in-stock first, then by price
    for i in range(len(components)):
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
        selections = call_claude_optimize_build(components, candidates_as_dicts)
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
            selected=selected,
            alternatives=alternatives,
            selection_reason=reason,
        ))

    return FindPartsResponse(build=build, errors=errors)
