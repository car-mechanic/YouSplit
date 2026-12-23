"""Brings the database schema up to date (Alembic, revisions in ``migrations/``).

Locking, the transaction and the takeover of databases from before Alembic are
handled in ``migrations/env.py`` and ``migrations/versions/0001_baseline.py``.

After changing ``models.py``, create a revision (in the backend folder, against
a migrated database) and review the generated file:

    alembic revision --autogenerate --rev-id 0002 -m "short description"
"""

import logging
from pathlib import Path

from alembic import command
from alembic.config import Config

logger = logging.getLogger("yousplit.migrate")

ALEMBIC_INI = Path(__file__).with_name("alembic.ini")


def run_migrations() -> None:
    """Runs all pending migrations. An error must stop the app from starting."""
    logger.info("Checking database schema.")
    command.upgrade(Config(ALEMBIC_INI), "head")
