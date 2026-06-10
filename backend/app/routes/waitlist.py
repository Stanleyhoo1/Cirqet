from fastapi import APIRouter, Depends, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import WaitlistEntry
from app.schemas import WaitlistCreate, WaitlistResponse

router = APIRouter()

# Anonymous endpoint — bucket per IP. 5 sign-ups per hour per IP is plenty
# for honest use and slows down anyone trying to enumerate / spam emails.
_waitlist_limit = rate_limit(
    bucket="waitlist", max_requests=5, window_seconds=3600.0, scope="ip",
)


@router.post(
    "/waitlist",
    response_model=WaitlistResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["waitlist"],
)
def join_waitlist(
    payload: WaitlistCreate,
    db: Session = Depends(get_db),
    _: None = Depends(_waitlist_limit),
):
    entry = WaitlistEntry(email=payload.email.lower())
    db.add(entry)
    try:
        db.commit()
    except IntegrityError:
        # Duplicate email — return the same success response as a fresh
        # signup so the endpoint can't be used to probe which emails are
        # already on the list.
        db.rollback()
    return WaitlistResponse(message="You're on the list! We'll reach out when we launch.")
