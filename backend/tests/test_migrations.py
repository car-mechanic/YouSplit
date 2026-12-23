"""Tests for the database migrations: empty, old and current databases.

Run (in the backend folder; uses SQLite):

    python -m unittest discover -s tests -v
"""

import asyncio
import os
import sys
import tempfile
import unittest
from unittest import mock

_DB_DIR = tempfile.mkdtemp(prefix="yousplit-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_DIR}/test.db"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from sqlalchemy import MetaData, inspect, text  # noqa: E402

import main  # noqa: E402
import models  # noqa: E402,F401 (registers the tables with Base.metadata)
from database import Base, engine  # noqa: E402
from migrate import ALEMBIC_INI, run_migrations  # noqa: E402

# Schema of the first public version (61717f6), reduced to what matters here
OLD_SCHEMA = """
CREATE TABLE shared_lists (
    id CHAR(32) NOT NULL PRIMARY KEY, title VARCHAR(200) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL);
CREATE TABLE receipt_jobs (
    id CHAR(32) NOT NULL PRIMARY KEY,
    list_id CHAR(32) NOT NULL REFERENCES shared_lists (id));
INSERT INTO shared_lists (id, title) VALUES ('a1', 'WG');
INSERT INTO receipt_jobs (id, list_id) VALUES ('b1', 'a1');
"""


def _drop_everything() -> None:
    """Also drops tables unknown to the models (alembic_version, receipt_jobs)."""
    found = MetaData()
    found.reflect(engine)
    found.drop_all(engine)


def _execute(script: str) -> None:
    with engine.begin() as connection:
        for statement in filter(str.strip, script.split(";")):
            connection.execute(text(statement))


def _scalar(query: str) -> object:
    with engine.connect() as connection:
        return connection.scalar(text(query))


class MigrationsTest(unittest.TestCase):
    def setUp(self) -> None:
        _drop_everything()
        self.addCleanup(_drop_everything)

    def assert_matches_models(self) -> None:
        """Fails with the difference if a model change has no migration."""
        command.check(Config(ALEMBIC_INI))

    def test_empty_database_matches_models(self) -> None:
        run_migrations()
        self.assert_matches_models()

    def test_old_database_keeps_data_and_gets_missing_columns(self) -> None:
        _execute(OLD_SCHEMA)
        run_migrations()
        self.assert_matches_models()
        self.assertEqual(_scalar("SELECT title FROM shared_lists"), "WG")
        self.assertFalse(inspect(engine).has_table("receipt_jobs"))

    def test_current_database_without_version_is_only_stamped(self) -> None:
        Base.metadata.create_all(engine)
        _execute("INSERT INTO shared_lists (id, title, created_by) VALUES ('a1', 'WG', 'kev')")
        run_migrations()
        self.assert_matches_models()
        self.assertEqual(_scalar("SELECT created_by FROM shared_lists"), "kev")
        self.assertEqual(_scalar("SELECT version_num FROM alembic_version"), "0001")

    def test_second_start_changes_nothing(self) -> None:
        run_migrations()
        _execute("INSERT INTO shared_lists (id, title) VALUES ('a1', 'WG')")
        run_migrations()
        self.assertEqual(_scalar("SELECT count(*) FROM shared_lists"), 1)

    def test_app_does_not_start_if_migration_fails(self) -> None:
        async def start() -> None:
            async with main.lifespan(main.app):
                self.fail("app started")

        with mock.patch.object(main, "run_migrations", side_effect=RuntimeError("boom")):
            with self.assertRaisesRegex(RuntimeError, "boom"):
                asyncio.run(start())


if __name__ == "__main__":
    unittest.main()
