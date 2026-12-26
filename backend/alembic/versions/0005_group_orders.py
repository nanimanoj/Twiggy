"""Add group_orders, group_order_members, and group_order_items tables.

Revision ID: 0005_group_orders
Revises: 0004_phone_and_google_auth
Create Date: 2026-12-23
"""

from alembic import op
import sqlalchemy as sa

revision = "0005_group_orders"
down_revision = "0004_phone_and_google_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "group_orders",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "owner_user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(length=120), nullable=False),
        sa.Column(
            "restaurant_id",
            sa.String(length=16),
            sa.ForeignKey("restaurants.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("invite_token", sa.String(length=64), nullable=False, unique=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="open"),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("status IN ('open', 'confirmed', 'cancelled')", name="valid_group_status"),
    )
    op.create_index("ix_group_orders_owner_user_id", "group_orders", ["owner_user_id"])
    op.create_index("ix_group_orders_invite_token", "group_orders", ["invite_token"], unique=True)

    op.create_table(
        "group_order_members",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "group_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("group_orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("group_id", "user_id", name="uq_group_member"),
    )
    op.create_index("ix_group_order_members_group_id", "group_order_members", ["group_id"])
    op.create_index("ix_group_order_members_user_id", "group_order_members", ["user_id"])

    op.create_table(
        "group_order_items",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "group_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("group_orders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "dish_id",
            sa.String(length=16),
            sa.ForeignKey("dishes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("quantity >= 1 AND quantity <= 20", name="valid_group_item_qty"),
    )
    op.create_index("ix_group_order_items_group_id", "group_order_items", ["group_id"])
    op.create_index("ix_group_order_items_user_id", "group_order_items", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_group_order_items_user_id", table_name="group_order_items")
    op.drop_index("ix_group_order_items_group_id", table_name="group_order_items")
    op.drop_table("group_order_items")

    op.drop_index("ix_group_order_members_user_id", table_name="group_order_members")
    op.drop_index("ix_group_order_members_group_id", table_name="group_order_members")
    op.drop_table("group_order_members")

    op.drop_index("ix_group_orders_invite_token", table_name="group_orders")
    op.drop_index("ix_group_orders_owner_user_id", table_name="group_orders")
    op.drop_table("group_orders")
