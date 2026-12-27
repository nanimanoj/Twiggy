"""Secure mobile OTP challenge management (never stores plaintext OTPs)."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets

from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.db.models import OtpChallenge
from app.services.sms_service import SmsProvider

_INDIA_LOCAL_RE = re.compile(r"^[6-9]\d{9}$")
_INDIA_E164_RE = re.compile(r"^\+91[6-9]\d{9}$")


def normalize_indian_phone(raw_phone: str) -> str:
    """Normalize and validate an Indian mobile number to E.164 (+91XXXXXXXXXX)."""
    cleaned = re.sub(r"[\s\-()]", "", raw_phone.strip())
    if _INDIA_E164_RE.fullmatch(cleaned):
        return cleaned
    if cleaned.startswith("91") and len(cleaned) == 12 and _INDIA_LOCAL_RE.fullmatch(cleaned[2:]):
        return f"+{cleaned}"
    if _INDIA_LOCAL_RE.fullmatch(cleaned):
        return f"+91{cleaned}"
    raise AppError(
        code="INVALID_PHONE_NUMBER",
        message="Enter a valid 10-digit Indian mobile number (+91).",
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
    )


def mask_phone_number(e164_phone: str) -> str:
    if len(e164_phone) >= 6:
        return f"{e164_phone[:3]} ••••• {e164_phone[-4:]}"
    return e164_phone


def _hash_otp(otp_code: str, salt: str, pepper: str) -> str:
    payload = f"{salt}:{otp_code}".encode("utf-8")
    return hmac.new(pepper.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def create_and_send_otp(
    db: Session,
    *,
    raw_phone: str,
    purpose: str,
    sms_provider: SmsProvider,
    ip_address: str | None = None,
) -> dict[str, object]:
    """Validate phone, enforce cooldown & rate limits, store hashed OTP, and send via SMS."""
    settings = get_settings()
    phone = normalize_indian_phone(raw_phone)
    now = datetime.now(timezone.utc)

    if purpose not in {"login", "register"}:
        raise AppError(
            code="VALIDATION_ERROR",
            message="OTP purpose must be 'login' or 'register'.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    # Check SMS provider availability BEFORE burning a rate-limit slot when disabled
    if not settings.is_sms_otp_configured:
        # Delegate to provider so tests can override get_sms_provider cleanly
        from app.services.sms_service import DisabledSmsProvider

        if isinstance(sms_provider, DisabledSmsProvider):
            sms_provider.send_otp(phone, "", 0)

    # Check resend cooldown against latest challenge for this phone
    latest = db.execute(
        select(OtpChallenge)
        .where(OtpChallenge.phone_number == phone)
        .order_by(OtpChallenge.created_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    if latest is not None:
        resend_at = _as_utc(latest.resend_available_at)
        if now < resend_at:
            retry_after = max(1, int((resend_at - now).total_seconds()) + 1)
            raise AppError(
                code="OTP_COOLDOWN",
                message=f"Please wait {retry_after} seconds before requesting another OTP.",
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                details={"retry_after_seconds": retry_after},
            )

    # Hourly per-phone rate limit
    one_hour_ago = now - timedelta(hours=1)
    recent_count = db.execute(
        select(func.count(OtpChallenge.id)).where(
            OtpChallenge.phone_number == phone,
            OtpChallenge.created_at >= one_hour_ago,
        )
    ).scalar_one()
    if recent_count >= settings.otp_rate_limit_per_hour:
        raise AppError(
            code="OTP_RATE_LIMITED",
            message="Too many OTP requests for this mobile number. Please try again later.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    is_verify = bool(getattr(sms_provider, "is_verify_service", False))
    salt = secrets.token_hex(16)
    expires_at = now + timedelta(seconds=settings.otp_expiry_seconds)
    resend_available_at = now + timedelta(seconds=settings.otp_resend_cooldown_seconds)
    expiry_minutes = max(1, settings.otp_expiry_seconds // 60)

    if is_verify:
        # Delegate OTP generation and SMS delivery to Twilio Verify API
        sms_provider.send_otp(phone, "", expiry_minutes)
        otp_code = ""
        otp_hash = _hash_otp("twilio_verify", salt, settings.effective_otp_pepper)
    else:
        otp_code = f"{secrets.randbelow(1_000_000):06d}"
        otp_hash = _hash_otp(otp_code, salt, settings.effective_otp_pepper)
        # Send SMS first; only persist challenge if delivery succeeds
        sms_provider.send_otp(phone, otp_code, expiry_minutes)

    challenge = OtpChallenge(
        phone_number=phone,
        purpose=purpose,
        otp_hash=otp_hash,
        salt=salt,
        expires_at=expires_at,
        resend_available_at=resend_available_at,
        attempts=0,
        ip_address=ip_address[:64] if ip_address else None,
        created_at=now,
    )
    db.add(challenge)
    db.commit()

    from app.services.sms_service import LocalDevOtpProvider

    payload: dict[str, object] = {
        "sent": True,
        "phone_number": phone,
        "phone_masked": mask_phone_number(phone),
        "expires_in_seconds": settings.otp_expiry_seconds,
        "resend_after_seconds": settings.otp_resend_cooldown_seconds,
    }
    if isinstance(sms_provider, LocalDevOtpProvider) and settings.app_env != "production":
        payload["dev_otp"] = otp_code
    return payload


def verify_and_consume_otp(
    db: Session,
    *,
    raw_phone: str,
    otp_code: str,
    purpose: str,
    sms_provider: SmsProvider | None = None,
) -> str:
    """Verify submitted OTP against the latest unconsumed challenge and consume it atomically.

    Returns the verified E.164 phone number.
    """
    settings = get_settings()
    phone = normalize_indian_phone(raw_phone)
    cleaned_otp = otp_code.strip()
    if not re.fullmatch(r"\d{6}", cleaned_otp):
        raise AppError(
            code="INVALID_OTP",
            message="Enter the 6-digit verification code.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    stmt = (
        select(OtpChallenge)
        .where(
            OtpChallenge.phone_number == phone,
            OtpChallenge.purpose == purpose,
            OtpChallenge.consumed_at.is_(None),
        )
        .order_by(OtpChallenge.created_at.desc())
        .limit(1)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()

    challenge = db.execute(stmt).scalar_one_or_none()
    if challenge is None:
        raise AppError(
            code="OTP_NOT_FOUND",
            message="No active OTP found for this mobile number. Please request a new code.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    now = datetime.now(timezone.utc)
    if now > _as_utc(challenge.expires_at):
        challenge.consumed_at = now
        db.commit()
        raise AppError(
            code="OTP_EXPIRED",
            message="This verification code has expired. Please request a new OTP.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    if challenge.attempts >= settings.otp_max_attempts:
        challenge.consumed_at = now
        db.commit()
        raise AppError(
            code="OTP_MAX_ATTEMPTS",
            message="Too many incorrect attempts. Please request a new OTP.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    is_verify = bool(sms_provider is not None and getattr(sms_provider, "is_verify_service", False))
    if is_verify:
        approved = bool(sms_provider.check_otp(phone, cleaned_otp))  # type: ignore[union-attr]
        if not approved:
            challenge.attempts += 1
            if challenge.attempts >= settings.otp_max_attempts:
                challenge.consumed_at = now
            db.commit()
            remaining = max(0, settings.otp_max_attempts - challenge.attempts)
            raise AppError(
                code="INVALID_OTP",
                message=(
                    f"Incorrect verification code. {remaining} attempt(s) remaining."
                    if remaining > 0
                    else "Incorrect code. Maximum attempts reached; please request a new OTP."
                ),
                status_code=status.HTTP_401_UNAUTHORIZED,
                details={"attempts_remaining": remaining},
            )
    else:
        expected_hash = _hash_otp(cleaned_otp, challenge.salt, settings.effective_otp_pepper)
        if not hmac.compare_digest(expected_hash, challenge.otp_hash):
            challenge.attempts += 1
            if challenge.attempts >= settings.otp_max_attempts:
                challenge.consumed_at = now
            db.commit()
            remaining = max(0, settings.otp_max_attempts - challenge.attempts)
            raise AppError(
                code="INVALID_OTP",
                message=(
                    f"Incorrect verification code. {remaining} attempt(s) remaining."
                    if remaining > 0
                    else "Incorrect code. Maximum attempts reached; please request a new OTP."
                ),
                status_code=status.HTTP_401_UNAUTHORIZED,
                details={"attempts_remaining": remaining},
            )

    # Atomically mark consumed so OTP cannot be replayed
    challenge.consumed_at = now
    db.flush()
    return phone
