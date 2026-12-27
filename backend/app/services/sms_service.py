"""Configurable SMS OTP provider interface (Twilio primary, disabled fail-closed default)."""

import logging
from typing import Protocol

from fastapi import status
import httpx

from app.core.config import get_settings
from app.core.exceptions import AppError

logger = logging.getLogger(__name__)


class SmsProvider(Protocol):
    def send_otp(self, phone_number: str, otp_code: str, expiry_minutes: int) -> None: ...


class DisabledSmsProvider:
    """Fail-closed default provider — never fakes successful OTP delivery."""

    def __init__(self, missing_vars: list[str] | None = None) -> None:
        self._missing_vars = missing_vars or []

    def send_otp(self, phone_number: str, otp_code: str, expiry_minutes: int) -> None:
        missing_text = (
            f" Missing: {', '.join(self._missing_vars)}."
            if self._missing_vars
            else ""
        )
        raise AppError(
            code="OTP_PROVIDER_NOT_CONFIGURED",
            message=(
                "Mobile OTP authentication is not configured on the server."
                f"{missing_text} Please sign in with Email or Google."
            ),
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            details={"missing_env_vars": self._missing_vars},
        )


class TwilioSmsProvider:
    """Official Twilio Messages REST API sender (supports phone number or Messaging Service SID)."""

    def __init__(
        self,
        account_sid: str,
        auth_token: str,
        from_number: str = "",
        messaging_service_sid: str = "",
    ) -> None:
        self._account_sid = account_sid
        self._auth_token = auth_token
        self._from_number = from_number
        self._messaging_service_sid = messaging_service_sid

    def send_otp(self, phone_number: str, otp_code: str, expiry_minutes: int) -> None:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{self._account_sid}/Messages.json"
        body = (
            f"Your Twiggy Genie verification code is {otp_code}. "
            f"It expires in {expiry_minutes} minutes. Do not share this code with anyone."
        )
        form_data: dict[str, str] = {
            "To": phone_number,
            "Body": body,
        }
        if self._messaging_service_sid:
            form_data["MessagingServiceSid"] = self._messaging_service_sid
        else:
            form_data["From"] = self._from_number

        masked_dest = f"{phone_number[:3]}****{phone_number[-4:]}" if len(phone_number) >= 7 else "***"
        try:
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    url,
                    auth=(self._account_sid, self._auth_token),
                    data=form_data,
                )
        except httpx.HTTPError as exc:
            logger.warning(
                "Twilio SMS network error for %s: %s",
                masked_dest,
                type(exc).__name__,
            )
            raise AppError(
                code="SMS_DELIVERY_FAILED",
                message="Could not reach SMS provider to send verification code. Please try again.",
                status_code=status.HTTP_502_BAD_GATEWAY,
            ) from exc

        if resp.status_code not in (200, 201):
            # Log only safe non-secret diagnostics (HTTP status & numeric Twilio error code)
            twilio_code: int | str | None = None
            try:
                err_json = resp.json()
                twilio_code = err_json.get("code")
            except Exception:
                twilio_code = None
            logger.warning(
                "Twilio SMS rejected request for %s (http_status=%s, twilio_code=%s)",
                masked_dest,
                resp.status_code,
                twilio_code,
            )
            raise AppError(
                code="SMS_DELIVERY_FAILED",
                message="SMS provider rejected the OTP delivery request. Please verify Twilio configuration.",
                status_code=status.HTTP_502_BAD_GATEWAY,
                details={"provider_status": resp.status_code, "provider_code": twilio_code},
            )


class TwilioVerifyProvider:
    """Official Twilio Verify API v2 provider (uses an existing VA... Verify Service SID)."""

    is_verify_service: bool = True

    def __init__(
        self,
        account_sid: str,
        auth_token: str,
        verify_service_sid: str,
    ) -> None:
        self._account_sid = account_sid
        self._auth_token = auth_token
        self._verify_service_sid = verify_service_sid

    def _build_client(self):
        from twilio.rest import Client

        return Client(self._account_sid, self._auth_token)

    @staticmethod
    def _mask_dest(phone_number: str) -> str:
        return f"{phone_number[:3]}****{phone_number[-4:]}" if len(phone_number) >= 7 else "***"

    def send_otp(self, phone_number: str, otp_code: str = "", expiry_minutes: int = 5) -> None:
        _ = (otp_code, expiry_minutes)
        masked_dest = self._mask_dest(phone_number)
        try:
            client = self._build_client()
            client.verify.v2.services(self._verify_service_sid).verifications.create(
                to=phone_number,
                channel="sms",
            )
        except Exception as exc:
            http_status = getattr(exc, "status", None)
            twilio_code = getattr(exc, "code", None)
            logger.warning(
                "Twilio Verify send failed for %s (http_status=%s, twilio_code=%s, error_type=%s)",
                masked_dest,
                http_status,
                twilio_code,
                type(exc).__name__,
            )
            if http_status == 429 or twilio_code in (60203, 60205, 20429):
                raise AppError(
                    code="OTP_RATE_LIMITED",
                    message="Too many OTP requests for this mobile number. Please try again later.",
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                ) from exc
            raise AppError(
                code="SMS_DELIVERY_FAILED",
                message="Could not send verification code via Twilio Verify. Please try again.",
                status_code=status.HTTP_502_BAD_GATEWAY,
                details={"provider_status": http_status, "provider_code": twilio_code},
            ) from exc

    def check_otp(self, phone_number: str, otp_code: str) -> bool:
        masked_dest = self._mask_dest(phone_number)
        try:
            client = self._build_client()
            result = client.verify.v2.services(self._verify_service_sid).verification_checks.create(
                to=phone_number,
                code=otp_code,
            )
        except Exception as exc:
            http_status = getattr(exc, "status", None)
            twilio_code = getattr(exc, "code", None)
            logger.warning(
                "Twilio Verify check failed for %s (http_status=%s, twilio_code=%s, error_type=%s)",
                masked_dest,
                http_status,
                twilio_code,
                type(exc).__name__,
            )
            if http_status == 404 or twilio_code == 20404:
                raise AppError(
                    code="OTP_EXPIRED",
                    message="This verification code has expired or was not found. Please request a new OTP.",
                    status_code=status.HTTP_401_UNAUTHORIZED,
                ) from exc
            if http_status == 429 or twilio_code == 60202:
                raise AppError(
                    code="OTP_MAX_ATTEMPTS",
                    message="Too many incorrect attempts. Please request a new OTP.",
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                ) from exc
            raise AppError(
                code="SMS_VERIFICATION_FAILED",
                message="Could not verify code with Twilio Verify right now. Please try again.",
                status_code=status.HTTP_502_BAD_GATEWAY,
                details={"provider_status": http_status, "provider_code": twilio_code},
            ) from exc

        return getattr(result, "status", None) == "approved"


class LocalDevOtpProvider:
    """Development-only OTP generator — logs the generated code instead of sending SMS."""

    def send_otp(self, phone_number: str, otp_code: str, expiry_minutes: int) -> None:
        logger.warning(
            "[LOCAL DEV OTP] Generated OTP %s for %s (expires in %s min). "
            "No real SMS was sent because SMS_PROVIDER=local.",
            otp_code,
            phone_number,
            expiry_minutes,
        )


def get_sms_provider() -> SmsProvider:
    """FastAPI dependency returning the configured SMS provider or fail-closed disabled provider."""
    settings = get_settings()
    if settings.sms_provider == "local" and settings.app_env != "production":
        return LocalDevOtpProvider()
    if settings.sms_provider == "twilio_verify" and settings.is_sms_otp_configured:
        return TwilioVerifyProvider(
            account_sid=settings.twilio_account_sid.strip(),
            auth_token=settings.twilio_auth_token.strip(),
            verify_service_sid=settings.twilio_verify_service_sid.strip(),
        )
    if settings.sms_provider == "twilio" and settings.is_sms_otp_configured:
        return TwilioSmsProvider(
            account_sid=settings.twilio_account_sid.strip(),
            auth_token=settings.twilio_auth_token.strip(),
            from_number=settings.effective_twilio_from_number,
            messaging_service_sid=settings.twilio_messaging_service_sid.strip(),
        )
    return DisabledSmsProvider(missing_vars=settings.missing_sms_env_vars)
