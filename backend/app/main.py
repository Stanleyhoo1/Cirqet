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
from app.models import WaitlistEntry
from app.schemas import (
    AdafruitSearchResponse,
    ProductSearchRequest,
    ProductSearchResponse,
    WaitlistCreate,
    WaitlistResponse,
)

load_dotenv()

app = FastAPI(title="Cirqet API", version="0.1.0")
digikey_client = DigiKeyClient()
adafruit_client = AdafruitClient()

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
