"""Baseline: the schema at the time Alembic was introduced.

Runs on empty databases and on databases created before Alembic
(``create_all`` plus manual ``ALTER TABLE``). The latter may be several versions
old, so this migration only adds what is missing and leaves existing tables and
their rows alone.

The schema is written out on purpose instead of being taken from ``models``:
the models move on, this revision must not.

Revision ID: 0001
Revises:
"""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def _tables() -> list[tuple[str, list[sa.Column]]]:
    """Tables in creation order (foreign keys point to earlier ones)."""
    return [
        (
            "shared_lists",
            [
                sa.Column("id", sa.Uuid(), primary_key=True),
                sa.Column("title", sa.String(200), nullable=False),
                sa.Column(
                    "created_at",
                    sa.DateTime(timezone=True),
                    server_default=sa.func.now(),
                    nullable=False,
                ),
                sa.Column("members", sa.JSON(), nullable=True),
                sa.Column("member_users", sa.JSON(), nullable=True),
                sa.Column("created_by", sa.String(64), nullable=True),
            ],
        ),
        (
            "expenses",
            [
                sa.Column("id", sa.Uuid(), primary_key=True),
                sa.Column(
                    "list_id",
                    sa.Uuid(),
                    sa.ForeignKey("shared_lists.id"),
                    nullable=False,
                ),
                sa.Column("title", sa.String(200), nullable=False),
                sa.Column("amount", sa.Double(), nullable=False),
                sa.Column("payer_name", sa.String(100), nullable=False),
                sa.Column("split_ratio", sa.Double(), nullable=False),
                sa.Column("splits", sa.JSON(), nullable=True),
                sa.Column("category", sa.String(100), nullable=False),
                sa.Column(
                    "created_at",
                    sa.DateTime(timezone=True),
                    server_default=sa.func.now(),
                    nullable=False,
                ),
                sa.Column("receipt_date", sa.Date(), nullable=True),
                sa.Column(
                    "currency", sa.String(3), server_default="EUR", nullable=False
                ),
                sa.Column(
                    "exchange_rate",
                    sa.Double(),
                    server_default=sa.text("1.0"),
                    nullable=False,
                ),
            ],
        ),
        (
            "category_rules",
            [
                sa.Column("id", sa.Uuid(), primary_key=True),
                sa.Column(
                    "list_id",
                    sa.Uuid(),
                    sa.ForeignKey("shared_lists.id"),
                    nullable=False,
                ),
                sa.Column("recipient_keyword", sa.String(200), nullable=False),
                sa.Column("category", sa.String(100), nullable=False),
            ],
        ),
        (
            "list_bookmarks",
            [
                sa.Column("user_id", sa.String(64), primary_key=True),
                sa.Column(
                    "list_id",
                    sa.Uuid(),
                    sa.ForeignKey("shared_lists.id", ondelete="CASCADE"),
                    primary_key=True,
                ),
                sa.Column("last_visit", sa.DateTime(timezone=True), nullable=False),
            ],
        ),
    ]


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    existing = set(inspector.get_table_names())

    # Leftover of the removed receipt scan (2026-10-08). It only held transient
    # job status, but its foreign key blocks deleting a list.
    if "receipt_jobs" in existing:
        op.drop_table("receipt_jobs")

    for table, columns in _tables():
        if table not in existing:
            op.create_table(table, *columns)
            continue
        present = {column["name"] for column in inspector.get_columns(table)}
        for column in columns:
            if column.name not in present:
                op.add_column(table, column)


def downgrade() -> None:
    raise RuntimeError("The baseline cannot be undone: that would delete all data.")
