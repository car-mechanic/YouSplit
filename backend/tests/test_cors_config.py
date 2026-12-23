"""Tests for the configurable CORS origins.

Run (in the backend folder):

    python -m unittest discover -s tests -v
"""

import os
import subprocess
import sys
import unittest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from cors_config import allowed_origins  # noqa: E402

# main.py reads the environment on import, so each case needs a fresh process.
PREFLIGHT = """
import sys
from fastapi.testclient import TestClient
import main
response = TestClient(main.app).options("/api/lists", headers={
    "Origin": sys.argv[1], "Access-Control-Request-Method": "POST"})
print("allowed:", response.headers.get("access-control-allow-origin"))
"""


def preflight(origin: str, cors_origins: str | None) -> str:
    env = {k: v for k, v in os.environ.items() if k not in ("CORS_ORIGINS", "STATIC_DIR")}
    env["DATABASE_URL"] = "sqlite://"
    if cors_origins is not None:
        env["CORS_ORIGINS"] = cors_origins
    result = subprocess.run(
        [sys.executable, "-c", PREFLIGHT, origin],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True, check=True,
    )
    return result.stdout.strip().splitlines()[-1]


class AllowedOriginsTest(unittest.TestCase):
    def test_default_is_the_vite_dev_server(self) -> None:
        self.assertEqual(allowed_origins({}), ["http://localhost:5173"])

    def test_empty_value_allows_no_origin(self) -> None:
        self.assertEqual(allowed_origins({"CORS_ORIGINS": ""}), [])

    def test_list_is_trimmed_and_normalized(self) -> None:
        value = " http://localhost:5174 , https://Split.example.com/ ,"
        self.assertEqual(
            allowed_origins({"CORS_ORIGINS": value}),
            ["http://localhost:5174", "https://split.example.com"],
        )

    def test_invalid_entries_stop_the_startup(self) -> None:
        for value in ("*", "localhost:5173", "https://a.example/app", "https://*.example.com"):
            with self.subTest(value), self.assertRaises(ValueError):
                allowed_origins({"CORS_ORIGINS": value})


class PreflightTest(unittest.TestCase):
    def test_app_uses_the_variable(self) -> None:
        dev, other = "http://localhost:5173", "http://localhost:5174"
        self.assertEqual(preflight(dev, None), f"allowed: {dev}")
        self.assertEqual(preflight(other, None), "allowed: None")
        self.assertEqual(preflight(other, other), f"allowed: {other}")


if __name__ == "__main__":
    unittest.main()
