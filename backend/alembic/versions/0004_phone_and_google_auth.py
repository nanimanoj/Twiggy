"""Add phone OTP and Google OAuth fields to users plus otp_challenges table.

Revision ID: 0004_phone_and_google_auth
Revises: 0003_payments
Create Date: 2026-12-23
"""

from alembic import op
import sqlalchemy as sa

revision = "0004_phone_and_google_auth"
down_revision = "0003_payments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("phone_number", sa.String(length=20), nullable=True))
    op.add_column(
        "users",
        sa.Column("phone_verified_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column("users", sa.Column("google_sub", sa.String(length=128), nullable=True))
    op.add_column(
        "users",
        sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("auth_provider", sa.String(length=24), nullable=False, server_default="email"),
    )
    op.create_index("ix_users_phone_number", "users", ["phone_number"], unique=True)
    op.create_index("ix_users_google_sub", "users", ["google_sub"], unique=True)

    op.create_table(
        "otp_challenges",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("phone_number", sa.String(length=20), nullable=False),
        sa.Column("purpose", sa.String(length=16), nullable=False),
        sa.Column("otp_hash", sa.String(length=128), nullable=False),
        sa.Column("salt", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resend_available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ip_address", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("purpose IN ('login', 'register')", name="valid_otp_purpose"),
        sa.CheckConstraint("attempts >= 0", name="non_negative_otp_attempts"),
    )
    op.create_index("ix_otp_challenges_phone_number", "otp_challenges", ["phone_number"])
    op.create_index(
        "ix_otp_challenges_phone_created",
        "otp_challenges",
        ["phone_number", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_otp_challenges_phone_created", table_name="otp_challenges")
    op.drop_index("ix_otp_challenges_phone_number", table_name="otp_challenges")
    op.drop_table("otp_challenges")

    op.drop_index("ix_users_google_sub", table_name="users")
    op.drop_index("ix_users_phone_number", table_name="users")
    op.drop_column("users", "auth_provider")
    op.drop_column("users", "email_verified")
    op.drop_column("users", "google_sub")
    op.drop_column("users", "phone_verified_at")
    op.drop_column("users", "phone_number")
