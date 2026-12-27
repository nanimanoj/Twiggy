"""Authentication and user profile management endpoints."""

from datetime import datetime, timezone
import hashlib

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_auth_context, get_current_user
from app.core.config import get_settings
from app.core.constants import rupees_to_paise
from app.core.exceptions import AppError
from app.core.security import create_access_token, hash_password, hash_token, verify_password
from app.db.models import AuthToken, Cart, OrderConfirmation, User, UserProfile
from app.db.session import get_db
from app.schemas.auth import (
    AuthConfigResponse,
    AuthResponse,
    GoogleAuthRequest,
    LoginRequest,
    OtpSendRequest,
    OtpSendResponse,
    OtpVerifyRequest,
    ProfileUpdateRequest,
    RegisterRequest,
    UserResponse,
)
from app.services.google_auth_service import GoogleTokenVerifier, get_google_token_verifier
from app.services.otp_service import create_and_send_otp, verify_and_consume_otp
from app.services.sms_service import SmsProvider, get_sms_provider

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _issue_session_token(db: Session, user: User) -> tuple[str, datetime]:
    token, jti, expires_at = create_access_token(user.id, is_eval=user.is_eval_user)
    db.add(
        AuthToken(
            user_id=user.id,
            jti=jti,
            token_hash=hash_token(token),
            expires_at=expires_at,
        )
    )
    return token, expires_at


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> AuthResponse:
    existing = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            status_code=status.HTTP_409_CONFLICT,
        )

    budget_paise = None if payload.budget is None else rupees_to_paise(payload.budget)

    user = User(
        email=payload.email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name,
        is_eval_user=False,
        is_active=True,
    )
    user.profile = UserProfile(
        diet=payload.diet,
        allergens=payload.allergens,
        city=payload.city,
        budget_paise=budget_paise,
        delivery_address=payload.delivery_address,
    )
    user.cart = Cart(version=1)
    db.add(user)
    db.flush()

    token, expires_at = _issue_session_token(db, user)
    db.commit()
    db.refresh(user)
    db.refresh(user.profile)

    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=UserResponse.from_orm_user(user),
    )


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    user = db.execute(
        select(User).options(selectinload(User.profile)).where(User.email == payload.email)
    ).scalar_one_or_none()

    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise AppError(
            code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if not user.is_active:
        raise AppError(
            code="ACCOUNT_DISABLED",
            message="This user account is disabled.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    token, expires_at = _issue_session_token(db, user)
    db.commit()

    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=UserResponse.from_orm_user(user),
    )


@router.get("/config", response_model=AuthConfigResponse)
def auth_config() -> AuthConfigResponse:
    """Return non-secret auth capability flags for the frontend."""
    settings = get_settings()
    return AuthConfigResponse(
        google_enabled=settings.is_google_auth_configured,
        google_client_id=settings.google_client_id.strip() or None,
        phone_otp_enabled=settings.is_sms_otp_configured,
        otp_expiry_seconds=settings.otp_expiry_seconds,
        otp_resend_cooldown_seconds=settings.otp_resend_cooldown_seconds,
    )


@router.post("/otp/send", response_model=OtpSendResponse)
def send_mobile_otp(
    payload: OtpSendRequest,
    request: Request,
    db: Session = Depends(get_db),
    sms_provider: SmsProvider = Depends(get_sms_provider),
) -> OtpSendResponse:
    client_ip = request.client.host if request.client else None
    result = create_and_send_otp(
        db,
        raw_phone=payload.phone_number,
        purpose=payload.purpose,
        sms_provider=sms_provider,
        ip_address=client_ip,
    )
    return OtpSendResponse(**result)  # type: ignore[arg-type]


@router.post("/otp/verify", response_model=AuthResponse)
def verify_mobile_otp(
    payload: OtpVerifyRequest,
    db: Session = Depends(get_db),
    sms_provider: SmsProvider = Depends(get_sms_provider),
) -> AuthResponse:
    verified_phone = verify_and_consume_otp(
        db,
        raw_phone=payload.phone_number,
        otp_code=payload.otp,
        purpose=payload.purpose,
        sms_provider=sms_provider,
    )
    now = datetime.now(timezone.utc)

    user = db.execute(
        select(User)
        .options(selectinload(User.profile))
        .where(User.phone_number == verified_phone)
    ).scalar_one_or_none()

    if user is not None:
        if not user.is_active:
            db.commit()
            raise AppError(
                code="ACCOUNT_DISABLED",
                message="This user account is disabled.",
                status_code=status.HTTP_403_FORBIDDEN,
            )
        user.phone_verified_at = now
    else:
        # Automatically create an account after verified OTP for both login and register.
        # Keep explicit full_name requirement on the dedicated registration flow.
        full_name = (payload.full_name or "").strip()
        if payload.purpose == "register" and not full_name:
            db.commit()
            raise AppError(
                code="VALIDATION_ERROR",
                message="Full name is required to create an account.",
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            )
        if not full_name:
            full_name = f"Twiggy User {verified_phone[-4:]}"

        if payload.email is not None:
            email_exists = db.execute(
                select(User).where(User.email == payload.email)
            ).scalar_one_or_none()
            if email_exists is not None:
                db.commit()
                raise AppError(
                    code="EMAIL_ALREADY_EXISTS",
                    message="An account with this email already exists. Please sign in with email or Google.",
                    status_code=status.HTTP_409_CONFLICT,
                )
            account_email = payload.email
        else:
            phone_digest = hashlib.sha256(verified_phone.encode("utf-8")).hexdigest()[:16]
            account_email = f"phone_{phone_digest}@phone.twiggy.local"

        budget_paise = None if payload.budget is None else rupees_to_paise(payload.budget)
        new_user = User(
            email=account_email,
            password_hash=None,
            full_name=full_name,
            phone_number=verified_phone,
            phone_verified_at=now,
            email_verified=False,
            auth_provider="phone",
            is_eval_user=False,
            is_active=True,
        )
        new_user.profile = UserProfile(
            diet=payload.diet,
            allergens=payload.allergens,
            city=payload.city,
            budget_paise=budget_paise,
            delivery_address=payload.delivery_address,
        )
        new_user.cart = Cart(version=1)

        try:
            with db.begin_nested():
                db.add(new_user)
                db.flush()
            user = new_user
        except IntegrityError:
            # Handle concurrent registration race for the same E.164 phone number safely
            existing = db.execute(
                select(User)
                .options(selectinload(User.profile))
                .where(User.phone_number == verified_phone)
            ).scalar_one_or_none()
            if existing is None:
                db.commit()
                raise AppError(
                    code="EMAIL_ALREADY_EXISTS",
                    message="An account with this email already exists. Please sign in with email or Google.",
                    status_code=status.HTTP_409_CONFLICT,
                )
            if not existing.is_active:
                db.commit()
                raise AppError(
                    code="ACCOUNT_DISABLED",
                    message="This user account is disabled.",
                    status_code=status.HTTP_403_FORBIDDEN,
                )
            existing.phone_verified_at = now
            user = existing

    token, expires_at = _issue_session_token(db, user)
    db.commit()
    db.refresh(user)
    db.refresh(user.profile)

    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=UserResponse.from_orm_user(user),
    )


@router.post("/google", response_model=AuthResponse)
def google_sign_in(
    payload: GoogleAuthRequest,
    db: Session = Depends(get_db),
    verifier: GoogleTokenVerifier = Depends(get_google_token_verifier),
) -> AuthResponse:
    verified = verifier.verify_id_token(payload.id_token)

    # 1. Exact immutable Google subject match
    user = db.execute(
        select(User)
        .options(selectinload(User.profile))
        .where(User.google_sub == verified.sub)
    ).scalar_one_or_none()

    if user is None:
        # 2. Check existing email account for safe linking (only because Google verified the email)
        by_email = db.execute(
            select(User)
            .options(selectinload(User.profile))
            .where(User.email == verified.email)
        ).scalar_one_or_none()

        if by_email is not None:
            if by_email.google_sub is not None and by_email.google_sub != verified.sub:
                raise AppError(
                    code="GOOGLE_ACCOUNT_CONFLICT",
                    message="This email is already linked to a different Google account.",
                    status_code=status.HTTP_409_CONFLICT,
                )
            if not by_email.is_active:
                raise AppError(
                    code="ACCOUNT_DISABLED",
                    message="This user account is disabled.",
                    status_code=status.HTTP_403_FORBIDDEN,
                )
            by_email.google_sub = verified.sub
            by_email.email_verified = True
            user = by_email
        else:
            # 3. Create brand-new user with Google-verified identity
            budget_paise = None if payload.budget is None else rupees_to_paise(payload.budget)
            user = User(
                email=verified.email,
                password_hash=None,
                full_name=verified.full_name,
                google_sub=verified.sub,
                email_verified=True,
                auth_provider="google",
                is_eval_user=False,
                is_active=True,
            )
            user.profile = UserProfile(
                diet=payload.diet,
                allergens=payload.allergens,
                city=payload.city,
                budget_paise=budget_paise,
                delivery_address=payload.delivery_address,
            )
            user.cart = Cart(version=1)
            db.add(user)
            db.flush()
    elif not user.is_active:
        raise AppError(
            code="ACCOUNT_DISABLED",
            message="This user account is disabled.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    token, expires_at = _issue_session_token(db, user)
    db.commit()
    db.refresh(user)
    db.refresh(user.profile)

    return AuthResponse(
        token=token,
        expires_at=expires_at,
        user=UserResponse.from_orm_user(user),
    )


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(
    auth: tuple[User, AuthToken] = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    _, token_row = auth
    token_row.revoked_at = datetime.now(timezone.utc)
    db.commit()
    return {"status": "logged_out"}


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)) -> UserResponse:
    return UserResponse.from_orm_user(current_user)


@router.patch("/me", response_model=UserResponse)
def update_me(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    profile = current_user.profile
    safety_relevant_change = False

    if payload.full_name is not None:
        cleaned = payload.full_name.strip()
        if not cleaned:
            raise AppError(
                code="VALIDATION_ERROR",
                message="Full name cannot be blank.",
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            )
        current_user.full_name = cleaned

    if payload.email is not None and payload.email != current_user.email:
        email_taken = db.execute(
            select(User).where(User.email == payload.email, User.id != current_user.id)
        ).scalar_one_or_none()
        if email_taken is not None:
            raise AppError(
                code="EMAIL_ALREADY_EXISTS",
                message="An account with this email already exists.",
                status_code=status.HTTP_409_CONFLICT,
            )
        current_user.email = payload.email
        current_user.email_verified = False

    if payload.diet is not None and payload.diet != profile.diet:
        profile.diet = payload.diet
        safety_relevant_change = True

    if payload.allergens is not None and payload.allergens != profile.allergens:
        profile.allergens = payload.allergens
        safety_relevant_change = True

    if payload.city is not None:
        profile.city = payload.city

    if payload.clear_budget:
        if profile.budget_paise is not None:
            profile.budget_paise = None
            safety_relevant_change = True
    elif payload.budget is not None:
        new_budget_paise = rupees_to_paise(payload.budget)
        if new_budget_paise != profile.budget_paise:
            profile.budget_paise = new_budget_paise
            safety_relevant_change = True

    if payload.delivery_address is not None:
        profile.delivery_address = payload.delivery_address.strip() or None

    # Any safety/budget preference change invalidates pending order confirmations
    if safety_relevant_change:
        db.execute(
            update(OrderConfirmation)
            .where(
                OrderConfirmation.user_id == current_user.id,
                OrderConfirmation.status == "pending",
            )
            .values(status="invalidated")
        )

    db.commit()
    db.refresh(current_user)
    db.refresh(profile)
    return UserResponse.from_orm_user(current_user)
