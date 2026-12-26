"""Isolated SQLite tests for Mobile OTP and Google OAuth 2.0 authentication."""

from datetime import datetime, timedelta, timezone

from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import AppError
from app.db.models import OtpChallenge, User
from app.services.google_auth_service import VerifiedGoogleUser, get_google_token_verifier
from app.services.sms_service import get_sms_provider


class _FakeSmsProvider:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, int]] = []

    def send_otp(self, phone_number: str, otp_code: str, expiry_minutes: int) -> None:
        self.sent.append((phone_number, otp_code, expiry_minutes))


class _FakeGoogleVerifier:
    def __init__(self, user: VerifiedGoogleUser | None = None, error: AppError | None = None) -> None:
        self._user = user
        self._error = error

    def verify_id_token(self, raw_id_token: str) -> VerifiedGoogleUser:
        if self._error is not None:
            raise self._error
        assert self._user is not None
        return self._user


def test_auth_config_defaults_to_disabled_without_secrets(client: TestClient) -> None:
    resp = client.get("/api/auth/config")
    assert resp.status_code == 200
    body = resp.json()
    assert body["phone_otp_enabled"] is False
    assert body["google_enabled"] is False
    assert body["otp_resend_cooldown_seconds"] >= 30


def test_otp_send_fails_closed_when_twilio_disabled(client: TestClient) -> None:
    resp = client.post(
        "/api/auth/otp/send",
        json={"phone_number": "9876543210", "purpose": "login"},
    )
    assert resp.status_code == 503
    body = resp.json()["error"]
    assert body["code"] == "OTP_PROVIDER_NOT_CONFIGURED"
    assert "TWILIO_ACCOUNT_SID" in body["details"]["missing_env_vars"]
    assert "SMS_PROVIDER=twilio" in body["details"]["missing_env_vars"]


def test_twilio_provider_success_and_safe_failure_logging(monkeypatch, caplog) -> None:
    import httpx
    import pytest
    from app.services.sms_service import TwilioSmsProvider

    captured: list[dict] = []

    class _MockClient:
        def __init__(self, timeout: float = 10.0) -> None:
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args) -> None:
            return None

        def post(self, url, auth, data):
            captured.append({"url": url, "auth": auth, "data": data})
            return httpx.Response(201, json={"sid": "SM123"})

    monkeypatch.setattr(httpx, "Client", _MockClient)

    # 1. Phone number sender
    p1 = TwilioSmsProvider("ACtest", "secret-token", from_number="+15005550006")
    p1.send_otp("+919876543210", "123456", 5)
    assert captured[-1]["data"]["To"] == "+919876543210"
    assert captured[-1]["data"]["From"] == "+15005550006"
    assert "MessagingServiceSid" not in captured[-1]["data"]

    # 2. Messaging Service SID sender
    p2 = TwilioSmsProvider("ACtest", "secret-token", messaging_service_sid="MG12345")
    p2.send_otp("+919876543210", "654321", 5)
    assert captured[-1]["data"]["MessagingServiceSid"] == "MG12345"
    assert "From" not in captured[-1]["data"]

    # 3. Rejected Twilio response raises 502 and logs NO secrets or OTP
    class _FailClient(_MockClient):
        def post(self, url, auth, data):
            return httpx.Response(400, json={"code": 21608, "message": "Unverified number"})

    monkeypatch.setattr(httpx, "Client", _FailClient)
    with caplog.at_level("WARNING"):
        with pytest.raises(AppError) as exc_info:
            p1.send_otp("+919876543210", "999888", 5)

    assert exc_info.value.code == "SMS_DELIVERY_FAILED"
    assert exc_info.value.status_code == 502
    assert exc_info.value.details["provider_code"] == 21608
    log_text = caplog.text
    assert "secret-token" not in log_text
    assert "999888" not in log_text
    assert "21608" in log_text


def test_phone_otp_validation_hashing_cooldown_verify_and_replay(
    client: TestClient,
    db_session: Session,
) -> None:
    app = client.app
    fake_sms = _FakeSmsProvider()
    app.dependency_overrides[get_sms_provider] = lambda: fake_sms
    try:
        # Invalid Indian phone number rejected
        bad = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "1234567890", "purpose": "register"},
        )
        assert bad.status_code == 422
        assert bad.json()["error"]["code"] == "INVALID_PHONE_NUMBER"

        # Valid registration OTP sent
        send_resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876543210", "purpose": "register"},
        )
        assert send_resp.status_code == 200
        assert send_resp.json()["phone_number"] == "+919876543210"
        assert len(fake_sms.sent) == 1
        otp_code = fake_sms.sent[0][1]
        assert len(otp_code) == 6 and otp_code.isdigit()

        # Verify plaintext OTP is NOT stored in DB
        challenge = db_session.execute(
            select(OtpChallenge).where(OtpChallenge.phone_number == "+919876543210")
        ).scalar_one()
        assert otp_code not in challenge.otp_hash
        assert len(challenge.otp_hash) == 64

        # Resend within cooldown rejected with 429
        cooldown_resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876543210", "purpose": "register"},
        )
        assert cooldown_resp.status_code == 429
        assert cooldown_resp.json()["error"]["code"] == "OTP_COOLDOWN"

        # Wrong OTP rejected and increments attempt counter
        wrong_resp = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543210",
                "otp": "000000" if otp_code != "000000" else "111111",
                "purpose": "register",
                "full_name": "Priya Patel",
            },
        )
        assert wrong_resp.status_code == 401
        assert wrong_resp.json()["error"]["code"] == "INVALID_OTP"

        # Correct OTP creates verified user and issues working JWT
        verify_resp = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543210",
                "otp": otp_code,
                "purpose": "register",
                "full_name": "Priya Patel",
                "diet": "jain",
                "allergens": ["peanut"],
                "city": "Mumbai",
                "budget": 600,
            },
        )
        assert verify_resp.status_code == 200
        data = verify_resp.json()
        assert data["user"]["phone_number"] == "+919876543210"
        assert data["user"]["phone_verified"] is True
        assert data["user"]["profile"]["diet"] == "jain"
        assert data["user"]["auth_provider"] == "phone"

        # Token works on /api/auth/me
        me = client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {data['token']}"},
        )
        assert me.status_code == 200
        assert me.json()["phone_verified"] is True

        # Replay of consumed OTP is rejected
        replay = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543210",
                "otp": otp_code,
                "purpose": "register",
                "full_name": "Priya Patel",
            },
        )
        assert replay.status_code == 401
        assert replay.json()["error"]["code"] == "OTP_NOT_FOUND"
    finally:
        app.dependency_overrides.pop(get_sms_provider, None)


def test_otp_expiry_rejected(client: TestClient, db_session: Session) -> None:
    app = client.app
    fake_sms = _FakeSmsProvider()
    app.dependency_overrides[get_sms_provider] = lambda: fake_sms
    try:
        resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9811122233", "purpose": "login"},
        )
        assert resp.status_code == 200
        otp_code = fake_sms.sent[0][1]

        challenge = db_session.execute(
            select(OtpChallenge).where(OtpChallenge.phone_number == "+919811122233")
        ).scalar_one()
        challenge.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        db_session.commit()

        verify = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "9811122233", "otp": otp_code, "purpose": "login"},
        )
        assert verify.status_code == 401
        assert verify.json()["error"]["code"] == "OTP_EXPIRED"
    finally:
        app.dependency_overrides.pop(get_sms_provider, None)


def test_google_auth_unconfigured_returns_503(client: TestClient) -> None:
    resp = client.post(
        "/api/auth/google",
        json={"id_token": "x" * 40},
    )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "GOOGLE_AUTH_NOT_CONFIGURED"


def test_google_auth_create_link_and_conflict(
    client: TestClient,
    db_session: Session,
) -> None:
    app = client.app
    # 1. Create a brand-new Google user
    verifier_new = _FakeGoogleVerifier(
        user=VerifiedGoogleUser(
            sub="google-sub-123",
            email="guser@example.com",
            email_verified=True,
            full_name="G User",
        )
    )
    app.dependency_overrides[get_google_token_verifier] = lambda: verifier_new
    try:
        resp = client.post(
            "/api/auth/google",
            json={"id_token": "valid-mock-id-token-0123456789", "city": "Pune", "diet": "veg"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["user"]["email"] == "guser@example.com"
        assert body["user"]["google_linked"] is True
        assert body["user"]["auth_provider"] == "google"

        # 2. Existing email/password user gets linked safely on matching verified email
        reg = client.post(
            "/api/auth/register",
            json={
                "email": "existing@example.com",
                "password": "123456",
                "full_name": "Existing User",
                "diet": "veg",
                "allergens": ["dairy"],
                "city": "Bengaluru",
            },
        )
        assert reg.status_code == 201
        existing_id = reg.json()["user"]["id"]

        verifier_link = _FakeGoogleVerifier(
            user=VerifiedGoogleUser(
                sub="google-sub-existing",
                email="existing@example.com",
                email_verified=True,
                full_name="Ignored Name",
            )
        )
        app.dependency_overrides[get_google_token_verifier] = lambda: verifier_link
        linked = client.post(
            "/api/auth/google",
            json={"id_token": "valid-mock-id-token-9876543210"},
        )
        assert linked.status_code == 200
        assert linked.json()["user"]["id"] == existing_id
        assert linked.json()["user"]["google_linked"] is True
        assert linked.json()["user"]["profile"]["allergens"] == ["dairy"]

        # 3. Conflict: different google_sub claiming same email is rejected with 409
        verifier_conflict = _FakeGoogleVerifier(
            user=VerifiedGoogleUser(
                sub="google-sub-attacker",
                email="existing@example.com",
                email_verified=True,
                full_name="Attacker",
            )
        )
        app.dependency_overrides[get_google_token_verifier] = lambda: verifier_conflict
        conflict = client.post(
            "/api/auth/google",
            json={"id_token": "valid-mock-id-token-attacker000"},
        )
        assert conflict.status_code == 409
        assert conflict.json()["error"]["code"] == "GOOGLE_ACCOUNT_CONFLICT"

        # 4. Unverified Google email rejected
        verifier_unverified = _FakeGoogleVerifier(
            error=AppError(
                code="GOOGLE_EMAIL_UNVERIFIED",
                message="Your Google account must have a verified email address.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )
        )
        app.dependency_overrides[get_google_token_verifier] = lambda: verifier_unverified
        unverified = client.post(
            "/api/auth/google",
            json={"id_token": "valid-mock-id-token-unverified0"},
        )
        assert unverified.status_code == 401
        assert unverified.json()["error"]["code"] == "GOOGLE_EMAIL_UNVERIFIED"

        # Sanity: original password login still works after linking
        pw_login = client.post(
            "/api/auth/login",
            json={"email": "existing@example.com", "password": "123456"},
        )
        assert pw_login.status_code == 200
        db_user = db_session.execute(
            select(User).where(User.email == "existing@example.com")
        ).scalar_one()
        assert db_user.google_sub == "google-sub-existing"
    finally:
        app.dependency_overrides.pop(get_google_token_verifier, None)
