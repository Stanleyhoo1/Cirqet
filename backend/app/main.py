import os

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import WaitlistEntry
from app.schemas import WaitlistCreate, WaitlistResponse

load_dotenv()

app = FastAPI(title="Cirqet API", version="0.1.0")

FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")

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


@app.get("/admin/waitlist", tags=["admin"])
def admin_list_waitlist(
    x_admin_key: str = Header(...),
    db: Session = Depends(get_db),
):
    if not ADMIN_API_KEY or x_admin_key != ADMIN_API_KEY:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
    entries = db.query(WaitlistEntry).order_by(WaitlistEntry.created_at.desc()).all()
    return [{"email": e.email, "signed_up": e.created_at.isoformat()} for e in entries]
