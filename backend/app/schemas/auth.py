"""Authentication, user profile, and evaluation token schemas."""

from datetime import datetime
import uuid

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.core.constants import (
    normalize_allergens,
    normalize_city,
    normalize_diet,
    paise_to_rupees_float,
)


def _validate_positive_budget(value: float | int | None) -> float | int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("Budget must be a positive number.")
    if value <= 0:
        raise ValueError("Budget must be greater than 0.")
    if value > 1_000_000:
        raise ValueError("Budget exceeds maximum allowed limit.")
    return value


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6, max_length=6)
    full_name: str = Field(min_length=1, max_length=120)
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: float | int | None = None
    delivery_address: str | None = Field(default=None, max_length=500)

    @field_validator("email", mode="after")
    @classmethod
    def _lower_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def _validate_pin_password(cls, value: str) -> str:
        if not value.isdigit() or len(value) != 6:
            raise ValueError("Password must be strictly 6 numbers (digits 0-9).")
        return value

    @field_validator("full_name")
    @classmethod
    def _strip_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Full name cannot be blank.")
        return cleaned

    @field_validator("diet")
    @classmethod
    def _norm_diet(cls, value: str) -> str:
        return normalize_diet(value)

    @field_validator("allergens")
    @classmethod
    def _norm_allergens(cls, value: list[str]) -> list[str]:
        return normalize_allergens(value)

    @field_validator("city")
    @classmethod
    def _norm_city(cls, value: str) -> str:
        return normalize_city(value)

    @field_validator("budget")
    @classmethod
    def _val_budget(cls, value: float | int | None) -> float | int | None:
        return _validate_positive_budget(value)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="after")
    @classmethod
    def _lower_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class EvalTokenRequest(BaseModel):
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Hyderabad"
    budget: float | int | None = None

    @field_validator("diet")
    @classmethod
    def _norm_diet(cls, value: str) -> str:
        return normalize_diet(value)

    @field_validator("allergens")
    @classmethod
    def _norm_allergens(cls, value: list[str]) -> list[str]:
        return normalize_allergens(value)

    @field_validator("city")
    @classmethod
    def _norm_city(cls, value: str) -> str:
        return normalize_city(value)

    @field_validator("budget")
    @classmethod
    def _val_budget(cls, value: float | int | None) -> float | int | None:
        return _validate_positive_budget(value)


class EvalTokenResponse(BaseModel):
    token: str


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=120)
    email: EmailStr | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    city: str | None = None
    budget: float | int | None = None
    clear_budget: bool = False
    delivery_address: str | None = Field(default=None, max_length=500)

    @field_validator("email", mode="after")
    @classmethod
    def _lower_profile_email(cls, value: EmailStr | None) -> str | None:
        return None if value is None else str(value).strip().lower()

    @field_validator("diet")
    @classmethod
    def _norm_diet(cls, value: str | None) -> str | None:
        return None if value is None else normalize_diet(value)

    @field_validator("allergens")
    @classmethod
    def _norm_allergens(cls, value: list[str] | None) -> list[str] | None:
        return None if value is None else normalize_allergens(value)

    @field_validator("city")
    @classmethod
    def _norm_city(cls, value: str | None) -> str | None:
        return None if value is None else normalize_city(value)

    @field_validator("budget")
    @classmethod
    def _val_budget(cls, value: float | int | None) -> float | int | None:
        return _validate_positive_budget(value)


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    diet: str
    allergens: list[str]
    city: str
    budget_paise: int | None
    budget_rupees: float | None
    delivery_address: str | None
    updated_at: datetime


class UserResponse(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone_number: str | None = None
    phone_verified: bool = False
    google_linked: bool = False
    auth_provider: str = "email"
    is_eval_user: bool
    is_active: bool
    created_at: datetime
    profile: UserProfileResponse

    @classmethod
    def from_orm_user(cls, user: object) -> "UserResponse":
        profile = user.profile  # type: ignore[attr-defined]
        budget_paise = profile.budget_paise
        return cls(
            id=user.id,  # type: ignore[attr-defined]
            email=user.email,  # type: ignore[attr-defined]
            full_name=user.full_name,  # type: ignore[attr-defined]
            phone_number=getattr(user, "phone_number", None),
            phone_verified=bool(getattr(user, "phone_verified_at", None)),
            google_linked=bool(getattr(user, "google_sub", None)),
            auth_provider=str(getattr(user, "auth_provider", "email") or "email"),
            is_eval_user=user.is_eval_user,  # type: ignore[attr-defined]
            is_active=user.is_active,  # type: ignore[attr-defined]
            created_at=user.created_at,  # type: ignore[attr-defined]
            profile=UserProfileResponse(
                diet=profile.diet,
                allergens=list(profile.allergens or []),
                city=profile.city,
                budget_paise=budget_paise,
                budget_rupees=None if budget_paise is None else paise_to_rupees_float(budget_paise),
                delivery_address=profile.delivery_address,
                updated_at=profile.updated_at,
            ),
        )


class AuthResponse(BaseModel):
    token: str
    token_type: str = "bearer"
    expires_at: datetime
    user: UserResponse


class AuthConfigResponse(BaseModel):
    google_enabled: bool
    google_client_id: str | None = None
    phone_otp_enabled: bool
    otp_expiry_seconds: int
    otp_resend_cooldown_seconds: int


class OtpSendRequest(BaseModel):
    phone_number: str = Field(min_length=10, max_length=20)
    purpose: str = Field(default="login")


class OtpSendResponse(BaseModel):
    sent: bool
    phone_number: str
    phone_masked: str
    expires_in_seconds: int
    resend_after_seconds: int
    dev_otp: str | None = None


class OtpVerifyRequest(BaseModel):
    phone_number: str = Field(min_length=10, max_length=20)
    otp: str = Field(min_length=6, max_length=6)
    purpose: str = Field(default="login")
    # Optional profile fields used only when purpose == "register"
    full_name: str | None = Field(default=None, max_length=120)
    email: EmailStr | None = None
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: float | int | None = None
    delivery_address: str | None = Field(default=None, max_length=500)

    @field_validator("email", mode="after")
    @classmethod
    def _lower_opt_email(cls, value: EmailStr | None) -> str | None:
        return None if value is None else str(value).strip().lower()

    @field_validator("diet")
    @classmethod
    def _norm_diet(cls, value: str) -> str:
        return normalize_diet(value)

    @field_validator("allergens")
    @classmethod
    def _norm_allergens(cls, value: list[str]) -> list[str]:
        return normalize_allergens(value)

    @field_validator("city")
    @classmethod
    def _norm_city(cls, value: str) -> str:
        return normalize_city(value)

    @field_validator("budget")
    @classmethod
    def _val_budget(cls, value: float | int | None) -> float | int | None:
        return _validate_positive_budget(value)


class GoogleAuthRequest(BaseModel):
    id_token: str = Field(min_length=20, max_length=4096)
    # Optional dietary preferences used only when creating a brand-new account
    diet: str = "veg"
    allergens: list[str] = Field(default_factory=list)
    city: str = "Bengaluru"
    budget: float | int | None = None
    delivery_address: str | None = Field(default=None, max_length=500)

    @field_validator("diet")
    @classmethod
    def _norm_diet(cls, value: str) -> str:
        return normalize_diet(value)

    @field_validator("allergens")
    @classmethod
    def _norm_allergens(cls, value: list[str]) -> list[str]:
        return normalize_allergens(value)

    @field_validator("city")
    @classmethod
    def _norm_city(cls, value: str) -> str:
        return normalize_city(value)

    @field_validator("budget")
    @classmethod
    def _val_budget(cls, value: float | int | None) -> float | int | None:
        return _validate_positive_budget(value)
