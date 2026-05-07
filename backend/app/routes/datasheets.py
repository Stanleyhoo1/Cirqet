import hashlib

import requests
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.models import User
from app.schemas import DatasheetParseResponse, DatasheetParseUrlRequest
from app.services.datasheet import (
    UnsafeDatasheetUrlError,
    parse_datasheet_bytes,
    parse_datasheet_from_url,
)

router = APIRouter()

# 20 datasheet parses per minute per account is generous for a UI session
# (single click → one parse), tight enough to stop someone scripting the
# endpoint to use our server as a free fetch+parse worker.
_datasheet_rate_limit = rate_limit(bucket="datasheets", max_requests=20, window_seconds=60.0)


@router.post(
    "/datasheets/parse-url",
    response_model=DatasheetParseResponse,
    tags=["datasheets"],
)
def parse_datasheet_from_url_route(
    payload: DatasheetParseUrlRequest,
    user: User = Depends(get_current_user),
    _: None = Depends(_datasheet_rate_limit),
):
    url = payload.url.strip()
    if not url.lower().startswith(("http://", "https://")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Datasheet URL must start with http:// or https://",
        )
    try:
        return parse_datasheet_from_url(url)
    except UnsafeDatasheetUrlError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        )
    except requests.RequestException as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to download datasheet URL.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))


@router.post(
    "/datasheets/parse-file",
    response_model=DatasheetParseResponse,
    tags=["datasheets"],
)
async def parse_datasheet_from_file(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    _: None = Depends(_datasheet_rate_limit),
):
    filename = (file.filename or "datasheet.pdf").lower()
    content_type = (file.content_type or "").lower()

    if not filename.endswith(".pdf") and "pdf" not in content_type:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Only PDF uploads are supported.",
        )

    pdf_bytes = await file.read()
    if len(pdf_bytes) == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Uploaded PDF file is empty.",
        )
    if len(pdf_bytes) > 20 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded PDF exceeds 20MB limit.",
        )

    file_hash = hashlib.sha256(pdf_bytes).hexdigest()
    cache_key = f"file:{file_hash}"
    source = file.filename or "uploaded-datasheet.pdf"
    return parse_datasheet_bytes(pdf_bytes, source=source, cache_key=cache_key)
