"""Application settings loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATASET_ZIP = PROJECT_ROOT / "data" / "raw" / "1797832421911-twiggy_genie_v1.zip"


def normalize_database_url(url: str) -> str:
    """Normalize Postgres URLs (e.g., Neon) to use the psycopg3 SQLAlchemy driver."""
    cleaned = url.strip()
    if cleaned.startswith("postgres://"):
        cleaned = "postgresql+psycopg://" + cleaned[len("postgres://") :]
    elif cleaned.startswith("postgresql://") and not cleaned.startswith("postgresql+"):
        cleaned = "postgresql+psycopg://" + cleaned[len("postgresql://") :]
    return cleaned


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # App
    app_name: str = "Twiggy Genie"
    app_env: Literal["development", "test", "production"] = "development"
    app_debug: bool = False
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    mcp_allowed_hosts: str = ""
    render_external_hostname: str = ""

    # Database (Neon PostgreSQL)
    database_url: str = "postgresql+psycopg://twiggy:change-me@localhost:5432/twiggy_genie"
    db_pool_size: int = 5
    db_max_overflow: int = 10
    db_pool_recycle_seconds: int = 300

    # Auth / JWT
    jwt_secret: str = "dev-only-insecure-secret-change-me-in-env-32bytes"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 1440

    # Dedicated Fernet key for encrypting pending agent confirmation tokens at rest
    # (NEVER derived from JWT_SECRET; generate via Fernet.generate_key().decode())
    agent_confirmation_encryption_key: str = ""

    # LLM Provider (Gemini default; OpenAI and offline local tool-caller supported)
    llm_provider: Literal["gemini", "openai", "local"] = "gemini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    agent_max_tool_iterations: int = 6

    # Google OAuth 2.0 (Identity Services ID-token verification)
    google_client_id: str = ""

    # Mobile OTP / SMS Provider (disabled default; 'twilio_verify' for Twilio Verify VA service;
    # 'twilio' for Messages API; 'local' dev-only OTP generator)
    sms_provider: Literal["disabled", "twilio", "twilio_verify", "local"] = "disabled"
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_verify_service_sid: str = ""
    twilio_from_number: str = ""
    twilio_phone_number: str = ""
    twilio_messaging_service_sid: str = ""
    otp_pepper_secret: str = ""
    otp_expiry_seconds: int = 300
    otp_resend_cooldown_seconds: int = 60
    otp_max_attempts: int = 5
    otp_rate_limit_per_hour: int = 5

    # Payment Gateway (Razorpay Standard Checkout or local Demo Checkout)
    payment_mode: Literal["razorpay", "demo"] = "razorpay"
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    # Safety & platform policy rules (explicitly configurable, not invented dataset values)
    high_value_threshold_rupees: int = 2000
    confirmation_ttl_seconds: int = 300
    tax_rate_percent: int = 0
    delivery_fee_rupees: int = 30
    max_cart_item_quantity: int = 20
    fail_closed_unverified_allergens: bool = True
    strict_budget_in_add_to_cart: bool = True

    # Dataset
    dataset_zip_path: Path = DEFAULT_DATASET_ZIP

    @field_validator("database_url", mode="before")
    @classmethod
    def _normalize_db_url(cls, value: str) -> str:
        return normalize_database_url(value)

    @field_validator("dataset_zip_path", mode="after")
    @classmethod
    def _resolve_dataset_zip_path(cls, value: Path) -> Path:
        if value.is_absolute():
            return value
        # Support commands executed from either the repo root or backend/
        candidates = (
            (Path.cwd() / value).resolve(),
            (PROJECT_ROOT / "backend" / value).resolve(),
            (PROJECT_ROOT / value).resolve(),
        )
        for candidate in candidates:
            if candidate.exists():
                return candidate
        return (PROJECT_ROOT / value).resolve()

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def high_value_threshold_paise(self) -> int:
        return self.high_value_threshold_rupees * 100

    @property
    def delivery_fee_paise(self) -> int:
        return self.delivery_fee_rupees * 100

    @property
    def is_google_auth_configured(self) -> bool:
        return bool(self.google_client_id.strip())

    @property
    def effective_twilio_from_number(self) -> str:
        return self.twilio_from_number.strip() or self.twilio_phone_number.strip()

    @property
    def is_sms_otp_configured(self) -> bool:
        if self.sms_provider == "local" and self.app_env != "production":
            return True
        if self.sms_provider == "twilio_verify":
            sid = self.twilio_verify_service_sid.strip()
            return (
                bool(self.twilio_account_sid.strip())
                and bool(self.twilio_auth_token.strip())
                and sid.startswith("VA")
                and len(sid) >= 10
            )
        has_sender = bool(self.twilio_messaging_service_sid.strip()) or bool(
            self.effective_twilio_from_number
        )
        return (
            self.sms_provider == "twilio"
            and bool(self.twilio_account_sid.strip())
            and bool(self.twilio_auth_token.strip())
            and has_sender
        )

    @property
    def missing_sms_env_vars(self) -> list[str]:
        missing: list[str] = []
        if self.sms_provider == "twilio_verify":
            if not self.twilio_account_sid.strip():
                missing.append("TWILIO_ACCOUNT_SID")
            if not self.twilio_auth_token.strip():
                missing.append("TWILIO_AUTH_TOKEN")
            sid = self.twilio_verify_service_sid.strip()
            if not sid:
                missing.append("TWILIO_VERIFY_SERVICE_SID")
            elif not sid.startswith("VA") or len(sid) < 10:
                missing.append("TWILIO_VERIFY_SERVICE_SID (must start with 'VA')")
            return missing
        if self.sms_provider != "twilio":
            missing.append("SMS_PROVIDER=twilio")
        if not self.twilio_account_sid.strip():
            missing.append("TWILIO_ACCOUNT_SID")
        if not self.twilio_auth_token.strip():
            missing.append("TWILIO_AUTH_TOKEN")
        if not self.twilio_messaging_service_sid.strip() and not self.effective_twilio_from_number:
            missing.append("TWILIO_PHONE_NUMBER (or TWILIO_MESSAGING_SERVICE_SID)")
        return missing

    @property
    def effective_otp_pepper(self) -> str:
        return self.otp_pepper_secret.strip() or self.jwt_secret

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")

    def validate_runtime_security(self) -> None:
        if self.app_env == "production" and (
            len(self.jwt_secret) < 32 or "change-me" in self.jwt_secret
        ):
            raise RuntimeError("JWT_SECRET must be a strong random value (>=32 chars) in production.")
        if self.app_env == "production" and not self.agent_confirmation_encryption_key.strip():
            raise RuntimeError(
                "AGENT_CONFIRMATION_ENCRYPTION_KEY must be set to a valid Fernet key in production."
            )
        if self.jwt_algorithm != "HS256":
            raise RuntimeError("Only HS256 is permitted for JWT signing.")
        if self.app_env == "production" and self.sms_provider == "local":
            raise RuntimeError("SMS_PROVIDER=local is only allowed in development/test.")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
