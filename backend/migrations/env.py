"""Alembic environment: runs all pending migrations in one locked transaction."""

from alembic import context
from sqlalchemy import text

import models  # noqa: F401 (registers the tables with Base.metadata)
from database import Base, engine

# Arbitrary, but must never change: all YouSplit versions have to use the same
# key to exclude each other.
MIGRATION_LOCK_KEY = 7_968_775

if context.is_offline_mode():
    raise RuntimeError("--sql is not supported: the baseline inspects the database.")

# One transaction for everything: if any migration fails, the database stays as
# it was. The lock is released at commit or rollback. It must be taken before
# Alembic reads the current revision, so that a second process waiting here sees
# the finished migration and has nothing left to do.
with engine.begin() as connection:
    if connection.dialect.name == "postgresql":
        connection.execute(
            text("SELECT pg_advisory_xact_lock(:key)"), {"key": MIGRATION_LOCK_KEY}
        )
    context.configure(
        connection=connection,
        target_metadata=Base.metadata,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()
