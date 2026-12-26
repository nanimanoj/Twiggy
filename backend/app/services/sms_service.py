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
    if settings.is_sms_otp_configured:
        return TwilioSmsProvider(
            account_sid=settings.twilio_account_sid.strip(),
            auth_token=settings.twilio_auth_token.strip(),
            from_number=settings.effective_twilio_from_number,
            messaging_service_sid=settings.twilio_messaging_service_sid.strip(),
        )
    return DisabledSmsProvider(missing_vars=settings.missing_sms_env_vars)
