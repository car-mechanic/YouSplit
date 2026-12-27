"""Tests for the request body limit, against the real app from main.py.

Run (in the backend folder; needs fastapi + sqlalchemy + httpx, uses SQLite):

    python -m unittest discover -s tests -v
"""

import asyncio
import json
import os
import sys
import tempfile
import unittest
import uuid

_DB_DIR = tempfile.mkdtemp(prefix="yousplit-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_DIR}/test.db"
os.environ["CORS_ORIGINS"] = "http://localhost:5173"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402

import models  # noqa: E402,F401
import schemas  # noqa: E402
from database import Base, engine  # noqa: E402
from main import app  # noqa: E402

MEGABYTE = 1024 * 1024
CHUNK = b"x" * (64 * 1024)
BOUNDARY = b"limit-test"
PART_HEAD = (
    b"--" + BOUNDARY + b"\r\nContent-Disposition: form-data; "
    b'name="statement"; filename="a.pdf"\r\n\r\n%PDF'
)


class Upload:
    """Endless request body that records how much of it the app has read."""

    def __init__(self, head: bytes = b"") -> None:
        self.head = head
        self.bytes_read = 0

    async def receive(self) -> dict:
        body, self.head = self.head or CHUNK, b""
        self.bytes_read += len(body)
        if self.bytes_read > 40 * MEGABYTE:
            raise AssertionError("the app keeps reading")
        return {"type": "http.request", "body": body, "more_body": True}


def send_endless(
    path: str, upload: Upload, content_type: bytes, *headers: tuple[bytes, bytes]
) -> tuple[int, dict]:
    sent: list[dict] = []

    async def send(message: dict) -> None:
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"host", b"test"), (b"content-type", content_type), *headers],
        "client": ("127.0.0.1", 1),
        "server": ("test", 80),
    }
    asyncio.run(app(scope, upload.receive, send))
    body = b"".join(message.get("body", b"") for message in sent)
    return sent[0]["status"], json.loads(body)


class BodyLimitTest(unittest.TestCase):
    def setUp(self) -> None:
        Base.metadata.drop_all(engine)
        Base.metadata.create_all(engine)
        # No context manager: the lifespan would run the PostgreSQL migrations
        self.client = TestClient(app)
        self.list_id = self.client.post("/api/lists", json={"title": "WG"}).json()["id"]
        self.parse_path = f"/api/lists/{self.list_id}/bank-statement/parse"

    def send_statement(self, *headers: tuple[bytes, bytes]) -> tuple[Upload, int, dict]:
        upload = Upload(PART_HEAD)
        content_type = b"multipart/form-data; boundary=" + BOUNDARY
        return upload, *send_endless(self.parse_path, upload, content_type, *headers)

    def test_statement_without_or_with_wrong_length_stops_at_the_limit(self) -> None:
        for name, headers in {
            "no length": (),
            "length too small": ((b"content-length", b"100"),),
            "length unreadable": ((b"content-length", b"abc"),),
        }.items():
            with self.subTest(name):
                upload, status, body = self.send_statement(*headers)
                self.assertEqual(status, 413)
                self.assertEqual(body["detail"], "Das PDF ist zu groß (max. 15 MB).")
                self.assertLess(upload.bytes_read, 16 * MEGABYTE)

    def test_announced_oversize_is_rejected_without_reading(self) -> None:
        length = str(20 * MEGABYTE).encode()
        upload, status, _ = self.send_statement((b"content-length", length))
        self.assertEqual((status, upload.bytes_read), (413, 0))

    def test_other_endpoints_have_a_small_limit(self) -> None:
        for path in ("/api/lists", f"/api/lists/{self.list_id}/expenses"):
            with self.subTest(path):
                upload = Upload()
                status, body = send_endless(path, upload, b"application/json")
                self.assertEqual(status, 413)
                self.assertEqual(body["detail"], "Die Anfrage ist zu groß (max. 1 MB).")
                self.assertLess(upload.bytes_read, 2 * MEGABYTE)

    def test_rejection_keeps_the_cors_header(self) -> None:
        # Without it the browser hides the 413 from the frontend
        response = self.client.post(
            "/api/lists",
            content=b"x" * (MEGABYTE + 1),
            headers={"Origin": "http://localhost:5173"},
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(
            response.headers["access-control-allow-origin"], "http://localhost:5173"
        )

    def test_statement_above_the_small_limit_reaches_the_parser(self) -> None:
        response = self.client.post(
            self.parse_path,
            files={"statement": ("a.pdf", b"no pdf" + b"x" * (14 * MEGABYTE))},
        )
        self.assertEqual(response.status_code, 400)

    def test_largest_allowed_json_passes(self) -> None:
        text = "\N{GRINNING FACE}" * schemas.MAX_CLASSIFY_TEXT_LENGTH
        payload = {"descriptions": [text] * schemas.MAX_CLASSIFY_TEXTS, "income": False}
        response = self.client.post(
            f"/api/lists/{uuid.uuid4()}/bank-statement/classify",
            content=json.dumps(payload, ensure_ascii=False).encode(),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 404)


if __name__ == "__main__":
    unittest.main()
