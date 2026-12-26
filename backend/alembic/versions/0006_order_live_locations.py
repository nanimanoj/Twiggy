"""Add order_live_locations table for real-time GPS tracking updates.

Revision ID: 0006_order_live_locations
Revises: 0005_group_orders
Create Date: 2026-12-25
"""

from alembic import op
import sqlalchemy as sa

revision = "0006_order_live_locations"
down_revision = "0005_group_orders"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_live_locations",
        sa.Column(
            "order_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("orders.id", ondelete="CASCADE"),
            primary_key=True,
            nullable=False,
        ),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lng", sa.Float(), nullable=False),
        sa.Column("accuracy_m", sa.Float(), nullable=True),
        sa.Column("heading", sa.Float(), nullable=True),
        sa.Column("speed_kmh", sa.Float(), nullable=True),
        sa.Column("partner_name", sa.String(length=120), nullable=True),
        sa.Column("vehicle", sa.String(length=120), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("lat >= -90.0 AND lat <= 90.0", name="valid_live_lat"),
        sa.CheckConstraint("lng >= -180.0 AND lng <= 180.0", name="valid_live_lng"),
    )


def downgrade() -> None:
    op.drop_table("order_live_locations")
