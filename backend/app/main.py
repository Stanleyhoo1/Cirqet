import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.find_parts_script.sources.adafruit.adafruit import AdafruitApiError, AdafruitClient
from app.find_parts_script.sources.digikey.digikey import (
    DigiKeyApiError,
    DigiKeyAuthError,
    DigiKeyClient,
    DigiKeyConfigError,
)
from app.find_parts_script.sources.mouser.mouser import (
    MouserApiError,
    MouserClient,
    MouserConfigError,
)
from app.find_parts_script.sources.element14.element14 import (
    Element14ApiError,
    Element14Client,
    Element14ConfigError,
)
from app.find_parts_script.sources.rs_components.rs_components import (
    RSComponentsApiError,
    RSComponentsAuthError,
    RSComponentsClient,
    RSComponentsConfigError,
)
from app.claude_client import call_claude
from app.models import WaitlistEntry
from app.schemas import (
    AdafruitSearchResponse,
    BuildComponentsRequest,
    BuildComponentsResponse,
    Element14SearchResponse,
    ProductSearchRequest,
    ProductSearchResponse,
    MouserSearchResponse,
    RSComponentsSearchResponse,
    WaitlistCreate,
    WaitlistResponse,
)

load_dotenv()

app = FastAPI(title="Cirqet API", version="0.1.0")
digikey_client = DigiKeyClient()
adafruit_client = AdafruitClient()
rs_components_client = RSComponentsClient()
element14_client = Element14Client()
mouser_client = MouserClient()

FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/health", tags=["system"])
def health():
    return {"status": "ok"}


@app.post(
    "/waitlist",
    response_model=WaitlistResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["waitlist"],
)
def join_waitlist(payload: WaitlistCreate, db: Session = Depends(get_db)):
    entry = WaitlistEntry(email=payload.email.lower())
    db.add(entry)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This email is already on the waitlist.",
        )
    return WaitlistResponse(message="You're on the list! We'll reach out when we launch.")


@app.post("/search/products", response_model=ProductSearchResponse, tags=["search"])
def search_products(payload: ProductSearchRequest):
    try:
        results = digikey_client.search_products(payload.keywords.strip(), payload.limit)
    except DigiKeyConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except DigiKeyAuthError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    except DigiKeyApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return ProductSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/adafruit", response_model=AdafruitSearchResponse, tags=["search"])
def search_adafruit_products(payload: ProductSearchRequest):
    try:
        results = adafruit_client.search_products(payload.keywords.strip(), payload.limit)
    except AdafruitApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return AdafruitSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/rs-components", response_model=RSComponentsSearchResponse, tags=["search"])
def search_rs_components_products(payload: ProductSearchRequest):
    try:
        results = rs_components_client.search_products(payload.keywords.strip(), payload.limit)
    except RSComponentsConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except RSComponentsAuthError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    except RSComponentsApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return RSComponentsSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/element14", response_model=Element14SearchResponse, tags=["search"])
def search_element14_products(payload: ProductSearchRequest):
    try:
        results = element14_client.search_products(payload.keywords.strip(), payload.limit)
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return Element14SearchResponse(results=limited_results, count=len(limited_results))


@app.post("/search/element14/raw", tags=["search"])
def search_element14_raw(payload: ProductSearchRequest):
    try:
        return element14_client.fetch_raw(payload.keywords.strip(), payload.limit)
    except Element14ConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except Element14ApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

@app.post("/search/mouser", response_model=MouserSearchResponse, tags=["search"])
def search_mouser_products(payload: ProductSearchRequest):
    try:
        results = mouser_client.search_products(payload.keywords.strip(), payload.limit)
    except MouserConfigError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))
    except MouserApiError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))

    limited_results = results[: payload.limit]
    return MouserSearchResponse(results=limited_results, count=len(limited_results))


@app.post("/build-components", response_model=BuildComponentsResponse, tags=["build"])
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
