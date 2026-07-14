import logging

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.models import User
from app.schemas import SchematicRequest, SchematicResponse
from app.services.claude import call_claude_schematic, validate_netlist

router = APIRouter()
logger = logging.getLogger(__name__)

_schematic_rate_limit = rate_limit(bucket="schematic", max_requests=5, window_seconds=60.0)
SCHEMATIC_PUBLIC_ERROR = "Could not generate the schematic right now. Please try again."


@router.post("/schematic", tags=["build"])
def generate_schematic(
    payload: SchematicRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_schematic_rate_limit),
):
    try:
        result = call_claude_schematic(
            payload.project_description,
            [item.model_dump() for item in payload.bom_items],
        )
    except Exception:
        logger.exception("schematic generation failed")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=SCHEMATIC_PUBLIC_ERROR,
        )

    validation = validate_netlist(result)
    response = SchematicResponse(
        nodes=result.get("nodes") or [],
        nets=result.get("nets") or [],
        warnings=result.get("warnings") or [],
        validation_errors=validation["errors"],
    )
    return JSONResponse(
        content=response.model_dump(),
        media_type="application/json; charset=utf-8",
    )
