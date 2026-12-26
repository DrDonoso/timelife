"""Private milestone bookmarks, one per account and event."""

import sqlalchemy as sa

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "event_favorites",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("saved_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_event_favorites_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["event_id"], ["events.id"], name=op.f("fk_event_favorites_event_id_events"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", "event_id", name=op.f("pk_event_favorites")),
    )
    op.create_index(op.f("ix_event_favorites_event_id"), "event_favorites", ["event_id"])
    op.create_index(
        "ix_event_favorites_saved", "event_favorites", ["user_id", "saved_at", "event_id"]
    )


def downgrade() -> None:
    op.drop_table("event_favorites")
