from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import WaitlistEntry
from app.schemas import WaitlistCreate, WaitlistResponse

router = APIRouter()


@router.post(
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
