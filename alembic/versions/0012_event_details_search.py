"""Searchable notes and place, including events that might be restored from the trash."""

import unicodedata

import sqlalchemy as sa

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def details_search(notes: str, location: str | None) -> str:
    # Freeze timelife.text's normalization as of this migration.
    text = unicodedata.normalize("NFKD", f"{notes} {location or ''}")
    without_marks = "".join(char for char in text if not unicodedata.combining(char))
    return " ".join(without_marks.casefold().split())


def upgrade() -> None:
    op.add_column("events", sa.Column("details_search", sa.Text(), server_default="", nullable=False))
    bind = op.get_bind()
    read = sa.text(
        "SELECT id, notes, location FROM events WHERE id > :last"
        " AND (notes <> '' OR location IS NOT NULL) ORDER BY id LIMIT 200"
    )
    write = sa.text("UPDATE events SET details_search = :value WHERE id = :id")
    last = 0
    while rows := bind.execute(read, {"last": last}).all():
        bind.execute(
            write,
            [{"id": row.id, "value": details_search(row.notes, row.location)} for row in rows],
        )
        last = rows[-1].id


def downgrade() -> None:
    # SQLite batch mode rebuilds the table. Keep the counter even if the last ID was purged.
    bind = op.get_bind()
    counter = None
    if bind.dialect.name == "sqlite":
        counter = bind.scalar(sa.text("SELECT seq FROM sqlite_sequence WHERE name = 'events'"))
    with op.batch_alter_table("events", table_kwargs={"sqlite_autoincrement": True}) as batch:
        batch.drop_column("details_search")
    if counter is not None:
        bind.execute(sa.text("DELETE FROM sqlite_sequence WHERE name = 'events'"))
        bind.execute(
            sa.text("INSERT INTO sqlite_sequence (name, seq) VALUES ('events', :seq)"),
            {"seq": counter},
        )
