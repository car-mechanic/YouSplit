"""Limits request bodies while they are read.

FastAPI receives an upload completely before the endpoint runs, so a size check
in the endpoint comes too late. This middleware counts the bytes as they arrive
and stops reading at the limit. ``Content-Length`` only serves as a shortcut: it
may be missing (chunked upload) or wrong.
"""

import re

from fastapi import HTTPException, status
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MEGABYTE = 1024 * 1024

# Fits the largest JSON the schemas allow (BankClassifyRequest: 500 texts of 500
# characters, up to 4 bytes each).
MAX_BODY_BYTES = MEGABYTE

# Boundaries and part headers around the file itself
MULTIPART_OVERHEAD_BYTES = 64 * 1024

STATEMENT_PATH = re.compile(r"/api/lists/[^/]+/bank-statement/parse")


def too_large_message(label: str, max_bytes: int) -> str:
    return f"{label} ist zu groß (max. {max_bytes // MEGABYTE} MB)."


class BodyLimitMiddleware:
    """Answers 413 as soon as a request body exceeds the limit of its path."""

    def __init__(self, app: ASGIApp, max_statement_bytes: int) -> None:
        self.app = app
        self.max_statement_bytes = max_statement_bytes

    def _limit(self, path: str) -> tuple[int, str]:
        if STATEMENT_PATH.fullmatch(path):
            return (
                self.max_statement_bytes + MULTIPART_OVERHEAD_BYTES,
                too_large_message("Das PDF", self.max_statement_bytes),
            )
        return MAX_BODY_BYTES, too_large_message("Die Anfrage", MAX_BODY_BYTES)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit, message = self._limit(scope["path"])
        announced = dict(scope["headers"]).get(b"content-length", b"")
        if announced.isdigit() and int(announced) > limit:
            response = JSONResponse(
                {"detail": message}, status_code=status.HTTP_413_CONTENT_TOO_LARGE
            )
            await response(scope, receive, send)
            return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            event = await receive()
            received += len(event.get("body", b""))
            if received > limit:
                # Raised inside the endpoint's body parsing. FastAPI passes an
                # HTTPException on, any other exception would become a 400.
                raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, message)
            return event

        await self.app(scope, limited_receive, send)
