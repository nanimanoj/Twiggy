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


def test_auth_config_defaults_to_disabled_without_secrets(client: TestClient, monkeypatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setenv("SMS_PROVIDER", "disabled")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "")
    get_settings.cache_clear()
    try:
        resp = client.get("/api/auth/config")
        assert resp.status_code == 200
        body = resp.json()
        assert body["phone_otp_enabled"] is False
        assert body["google_enabled"] is False
        assert body["otp_resend_cooldown_seconds"] >= 30
    finally:
        get_settings.cache_clear()


def test_otp_send_fails_closed_when_twilio_disabled(client: TestClient, monkeypatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setenv("SMS_PROVIDER", "disabled")
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "")
    monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "")
    get_settings.cache_clear()
    try:
        resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876543210", "purpose": "login"},
        )
        assert resp.status_code == 503
        body = resp.json()["error"]
        assert body["code"] == "OTP_PROVIDER_NOT_CONFIGURED"
        assert "TWILIO_ACCOUNT_SID" in body["details"]["missing_env_vars"]
        assert "SMS_PROVIDER=twilio" in body["details"]["missing_env_vars"]
    finally:
        get_settings.cache_clear()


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


def test_google_auth_unconfigured_returns_503(client: TestClient, monkeypatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "")
    get_settings.cache_clear()
    try:
        resp = client.post(
            "/api/auth/google",
            json={"id_token": "x" * 40},
        )
        assert resp.status_code == 503
    finally:
        get_settings.cache_clear()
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


def test_twilio_verify_config_validation_and_missing_sid(client: TestClient, monkeypatch) -> None:
    from app.core.config import get_settings

    # Missing VA SID fails closed with 503
    monkeypatch.setenv("SMS_PROVIDER", "twilio_verify")
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "ACtest123456")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "secret-token-never-log")
    monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "")
    get_settings.cache_clear()
    try:
        cfg = client.get("/api/auth/config").json()
        assert cfg["phone_otp_enabled"] is False
        resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876543210", "purpose": "login"},
        )
        assert resp.status_code == 503
        assert resp.json()["error"]["code"] == "OTP_PROVIDER_NOT_CONFIGURED"
        assert "TWILIO_VERIFY_SERVICE_SID" in resp.json()["error"]["details"]["missing_env_vars"]

        # Non-VA SID rejected by config guard
        monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "MG1234567890")
        get_settings.cache_clear()
        assert client.get("/api/auth/config").json()["phone_otp_enabled"] is False

        # Valid VA SID enables phone OTP
        monkeypatch.setenv("TWILIO_VERIFY_SERVICE_SID", "VA1234567890abcdef")
        get_settings.cache_clear()
        assert client.get("/api/auth/config").json()["phone_otp_enabled"] is True
    finally:
        get_settings.cache_clear()


def test_twilio_verify_send_check_and_safe_logging(monkeypatch, caplog) -> None:
    import pytest
    from app.services.sms_service import TwilioVerifyProvider

    calls: list[tuple[str, dict]] = []

    class _MockResult:
        def __init__(self, status_val: str) -> None:
            self.status = status_val

    class _MockVerifications:
        def create(self, **kwargs):
            calls.append(("send", kwargs))
            return _MockResult("pending")

    class _MockChecks:
        def __init__(self, approve: bool) -> None:
            self._approve = approve

        def create(self, **kwargs):
            calls.append(("check", kwargs))
            return _MockResult("approved" if self._approve else "pending")

    class _MockService:
        def __init__(self, sid: str, approve: bool) -> None:
            self.sid = sid
            self.verifications = _MockVerifications()
            self.verification_checks = _MockChecks(approve)

    class _MockVerifyV2:
        def __init__(self, approve: bool) -> None:
            self._approve = approve

        def services(self, sid: str):
            return _MockService(sid, self._approve)

    class _MockTwilioClient:
        def __init__(self, approve: bool = True) -> None:
            self.verify = type("V", (), {"v2": _MockVerifyV2(approve)})()

    provider = TwilioVerifyProvider("ACtest123", "super-secret-auth-token", "VAtestservice123")
    monkeypatch.setattr(provider, "_build_client", lambda: _MockTwilioClient(approve=True))

    provider.send_otp("+919876543210")
    assert calls[-1] == ("send", {"to": "+919876543210", "channel": "sms"})
    assert provider.check_otp("+919876543210", "123456") is True
    assert calls[-1] == ("check", {"to": "+919876543210", "code": "123456"})

    # Rejected code returns False
    monkeypatch.setattr(provider, "_build_client", lambda: _MockTwilioClient(approve=False))
    assert provider.check_otp("+919876543210", "654321") is False

    # Error handling logs NO secrets or OTP codes
    class _Err(Exception):
        status = 404
        code = 20404

    class _FailChecks:
        def create(self, **kwargs):
            raise _Err("Verification expired")

    class _FailService:
        verification_checks = _FailChecks()

    class _FailClient:
        verify = type("V", (), {"v2": type("V2", (), {"services": lambda self, s: _FailService()})()})()

    monkeypatch.setattr(provider, "_build_client", lambda: _FailClient())
    with caplog.at_level("WARNING"):
        with pytest.raises(AppError) as exc_info:
            provider.check_otp("+919876543210", "999888")

    assert exc_info.value.code == "OTP_EXPIRED"
    assert exc_info.value.status_code == 401
    assert "super-secret-auth-token" not in caplog.text
    assert "999888" not in caplog.text
    assert "20404" in caplog.text


def test_twilio_verify_end_to_end_register_login_and_replay(
    client: TestClient,
    db_session: Session,
) -> None:
    app = client.app

    class _FakeVerifyProvider:
        is_verify_service = True

        def __init__(self) -> None:
            self.sent: list[str] = []
            self.checks: list[tuple[str, str]] = []

        def send_otp(self, phone_number: str, otp_code: str = "", expiry_minutes: int = 5) -> None:
            self.sent.append(phone_number)

        def check_otp(self, phone_number: str, otp_code: str) -> bool:
            self.checks.append((phone_number, otp_code))
            return otp_code == "246810"

    fake = _FakeVerifyProvider()
    app.dependency_overrides[get_sms_provider] = lambda: fake
    try:
        # 1. Send OTP via Verify
        send_resp = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876543211", "purpose": "register"},
        )
        assert send_resp.status_code == 200
        assert send_resp.json()["phone_number"] == "+919876543211"
        assert send_resp.json().get("dev_otp") is None
        assert fake.sent == ["+919876543211"]

        # 2. Wrong OTP rejected & increments attempt count
        bad = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543211",
                "otp": "111111",
                "purpose": "register",
                "full_name": "Verify User",
            },
        )
        assert bad.status_code == 401
        assert bad.json()["error"]["code"] == "INVALID_OTP"
        assert bad.json()["error"]["details"]["attempts_remaining"] == 4

        # 3. Valid OTP completes registration & issues JWT
        ok = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543211",
                "otp": "246810",
                "purpose": "register",
                "full_name": "Verify User",
                "city": "Hyderabad",
                "diet": "veg",
            },
        )
        assert ok.status_code == 200
        body = ok.json()
        assert body["user"]["phone_number"] == "+919876543211"
        assert body["user"]["phone_verified"] is True
        assert body["user"]["auth_provider"] == "phone"
        assert body["token"]

        # 4. Replaying the same OTP fails (challenge already consumed)
        replay = client.post(
            "/api/auth/otp/verify",
            json={
                "phone_number": "9876543211",
                "otp": "246810",
                "purpose": "register",
                "full_name": "Verify User",
            },
        )
        assert replay.status_code == 401
        assert replay.json()["error"]["code"] == "OTP_NOT_FOUND"

        # 5. Challenge row never stores the plaintext OTP
        challenge = db_session.execute(
            select(OtpChallenge).where(OtpChallenge.phone_number == "+919876543211")
        ).scalar_one()
        assert "246810" not in challenge.otp_hash
        assert challenge.consumed_at is not None
    finally:
        app.dependency_overrides.pop(get_sms_provider, None)


def test_unified_mobile_otp_auto_creates_and_logs_in_existing_and_handles_race(
    client: TestClient,
    db_session: Session,
    monkeypatch,
) -> None:
    from sqlalchemy import func
    from sqlalchemy.exc import IntegrityError
    from app.services.sms_service import get_sms_provider

    app = client.app

    class _FakeVerifyProvider:
        is_verify_service = True

        def __init__(self) -> None:
            self.sent: list[str] = []

        def send_otp(self, phone_number: str, otp_code: str = "", expiry_minutes: int = 5) -> None:
            self.sent.append(phone_number)

        def check_otp(self, phone_number: str, otp_code: str) -> bool:
            return otp_code == "135790"

    fake = _FakeVerifyProvider()
    app.dependency_overrides[get_sms_provider] = lambda: fake
    try:
        # 1. Unknown number calls OTP send + verify with purpose="login" -> no user-existence leak
        s1 = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876500001", "purpose": "login"},
        )
        assert s1.status_code == 200
        assert s1.json()["phone_number"] == "+919876500001"

        # Invalid OTP rejected before account creation
        bad = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "9876500001", "otp": "000000", "purpose": "login"},
        )
        assert bad.status_code == 401
        assert bad.json()["error"]["code"] == "INVALID_OTP"
        assert (
            db_session.execute(
                select(User).where(User.phone_number == "+919876500001")
            ).scalar_one_or_none()
            is None
        )

        # Valid OTP automatically creates a new user and returns a working JWT
        v1 = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "+91 98765 00001", "otp": "135790", "purpose": "login"},
        )
        assert v1.status_code == 200, v1.text
        created_user_id = v1.json()["user"]["id"]
        assert v1.json()["user"]["phone_number"] == "+919876500001"
        assert v1.json()["user"]["phone_verified"] is True
        assert v1.json()["user"]["auth_provider"] == "phone"
        assert v1.json()["token"]
        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {v1.json()['token']}"})
        assert me.status_code == 200

        # 2. Reused OTP is rejected (replay protection)
        replay = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "9876500001", "otp": "135790", "purpose": "login"},
        )
        assert replay.status_code == 401
        assert replay.json()["error"]["code"] == "OTP_NOT_FOUND"

        # 3. Existing phone number logs back into the SAME user (no duplicate account)
        challenge = db_session.execute(
            select(OtpChallenge).where(OtpChallenge.phone_number == "+919876500001")
        ).scalar_one()
        challenge.resend_available_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        db_session.commit()

        s2 = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "919876500001", "purpose": "login"},
        )
        assert s2.status_code == 200
        v2 = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "9876500001", "otp": "135790", "purpose": "login"},
        )
        assert v2.status_code == 200
        assert v2.json()["user"]["id"] == created_user_id

        count = db_session.execute(
            select(func.count(User.id)).where(User.phone_number == "+919876500001")
        ).scalar_one()
        assert count == 1

        # 4. Concurrent account creation race: IntegrityError on flush safely authenticates winner
        s3 = client.post(
            "/api/auth/otp/send",
            json={"phone_number": "9876500002", "purpose": "login"},
        )
        assert s3.status_code == 200

        # Seed winning user BEFORE verify, then simulate the race window where initial SELECT missed it
        from app.db.models import Cart, UserProfile

        winner = User(
            email="phone_race_winner@phone.twiggy.local",
            password_hash=None,
            full_name="Race Winner",
            phone_number="+919876500002",
            phone_verified_at=datetime.now(timezone.utc),
            email_verified=False,
            auth_provider="phone",
            is_eval_user=False,
            is_active=True,
        )
        winner.profile = UserProfile(diet="veg", allergens=[], city="Bengaluru")
        winner.cart = Cart(version=1)
        db_session.add(winner)
        db_session.commit()
        winner_id = str(winner.id)

        orig_execute = db_session.execute
        orig_flush = db_session.flush
        miss_once = {"done": False}
        hit_integrity = {"done": False}

        def _race_execute(statement, *args, **kwargs):
            if (
                not miss_once["done"]
                and "FROM users" in str(statement)
                and "phone_number" in str(statement)
            ):
                miss_once["done"] = True
                return type("_EmptyResult", (), {"scalar_one_or_none": lambda self: None})()
            return orig_execute(statement, *args, **kwargs)

        def _race_flush(*args, **kwargs):
            for obj in list(db_session.new):
                if isinstance(obj, User) and obj.phone_number == "+919876500002":
                    hit_integrity["done"] = True
                    raise IntegrityError(
                        "INSERT INTO users",
                        {},
                        Exception("UNIQUE constraint failed: users.phone_number"),
                    )
            return orig_flush(*args, **kwargs)

        monkeypatch.setattr(db_session, "execute", _race_execute)
        monkeypatch.setattr(db_session, "flush", _race_flush)
        v3 = client.post(
            "/api/auth/otp/verify",
            json={"phone_number": "9876500002", "otp": "135790", "purpose": "login"},
        )
        monkeypatch.setattr(db_session, "execute", orig_execute)
        monkeypatch.setattr(db_session, "flush", orig_flush)
        assert v3.status_code == 200, v3.text
        assert miss_once["done"] is True
        assert hit_integrity["done"] is True
        assert v3.json()["user"]["id"] == winner_id
        count2 = db_session.execute(
            select(func.count(User.id)).where(User.phone_number == "+919876500002")
        ).scalar_one()
        assert count2 == 1
    finally:
        app.dependency_overrides.pop(get_sms_provider, None)
