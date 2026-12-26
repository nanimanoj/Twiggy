"""Server-side Google OAuth 2.0 ID-token verification (never trusts frontend profile data)."""

from dataclasses import dataclass
from typing import Protocol

from fastapi import status

from app.core.config import get_settings
from app.core.exceptions import AppError

_VALID_ISSUERS = frozenset({"accounts.google.com", "https://accounts.google.com"})


@dataclass(frozen=True)
class VerifiedGoogleUser:
    sub: str
    email: str
    email_verified: bool
    full_name: str


class GoogleTokenVerifier(Protocol):
    def verify_id_token(self, raw_id_token: str) -> VerifiedGoogleUser: ...


class OfficialGoogleTokenVerifier:
    """Verifies Google Identity Services JWTs using `google-auth`."""

    def __init__(self, client_id: str) -> None:
        self._client_id = client_id

    def verify_id_token(self, raw_id_token: str) -> VerifiedGoogleUser:
        if not self._client_id:
            raise AppError(
                code="GOOGLE_AUTH_NOT_CONFIGURED",
                message=(
                    "Google Sign-In is currently unavailable because GOOGLE_CLIENT_ID is not "
                    "configured on the server."
                ),
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token

        try:
            claims = id_token.verify_oauth2_token(
                raw_id_token,
                google_requests.Request(),
                audience=self._client_id,
            )
        except Exception as exc:
            raise AppError(
                code="INVALID_GOOGLE_TOKEN",
                message="Google Sign-In token is invalid or expired.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            ) from exc

        issuer = str(claims.get("iss", ""))
        if issuer not in _VALID_ISSUERS:
            raise AppError(
                code="INVALID_GOOGLE_TOKEN",
                message="Google Sign-In token issuer is invalid.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        email_verified = bool(claims.get("email_verified"))
        email = str(claims.get("email", "")).strip().lower()
        sub = str(claims.get("sub", "")).strip()
        if not sub or not email or not email_verified:
            raise AppError(
                code="GOOGLE_EMAIL_UNVERIFIED",
                message="Your Google account must have a verified email address.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        raw_name = str(claims.get("name", "")).strip()
        full_name = raw_name[:120] if raw_name else email.split("@", 1)[0][:120]
        return VerifiedGoogleUser(
            sub=sub,
            email=email,
            email_verified=True,
            full_name=full_name,
        )


def get_google_token_verifier() -> GoogleTokenVerifier:
    """FastAPI dependency returning the official Google ID-token verifier."""
    settings = get_settings()
    return OfficialGoogleTokenVerifier(settings.google_client_id.strip())
