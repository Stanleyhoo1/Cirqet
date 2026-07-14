from datetime import datetime

from pydantic import BaseModel, EmailStr, Field


class SignupRequest(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=12, max_length=200)
    # Explicit opt-in. Default False so a missing field (e.g. older
    # clients) is treated as opted-out — consent has to be affirmative.
    marketing_opt_in: bool = False


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class UserResponse(BaseModel):
    id: int
    email: EmailStr
    name: str | None = None
    role: str | None = None
    # Surfaced to the client so the Profile page can render the toggle's
    # current state from server truth instead of localStorage. Admin views
    # then reflect any flip the user makes.
    marketing_opt_in: bool = False
    member_since: datetime

    model_config = {"from_attributes": True}


class UpdateProfileRequest(BaseModel):
    name: str | None = Field(default=None, max_length=120)
    role: str | None = Field(default=None, max_length=64)
    # Optional — only present when the user actually flips the toggle. We
    # treat `None` as "leave unchanged" so the existing name/role-only
    # update flow still works without sending the consent flag.
    marketing_opt_in: bool | None = None


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=8, max_length=512)
    password: str = Field(min_length=12, max_length=200)


class MessageResponse(BaseModel):
    message: str
