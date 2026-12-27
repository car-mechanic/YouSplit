"""Limits for reading an uploaded PDF, applied inside ``pdf_worker``.

A PDF of a few KB can unpack to gigabytes or draw millions of characters, and
the upload needs no login. The caps are far above real bank statements: 80
densely printed pages have about 360,000 characters.

``install_limits`` changes pdfminer for the whole process. That is fine in the
worker, which reads one PDF and ends; never call it in the web server.
"""

import sys
import zlib
from collections.abc import Callable
from typing import Any

# 80 full pages take about 7 s on a fast PC; small devices are many times slower.
# Behind a Cloudflare tunnel the browser gets an error after about 120 s.
TIMEOUT_SECONDS = 150
# Address space of the worker: about 100 MB for Python and the PDF library,
# the rest for one page at a time (about 2 KB per character).
MEMORY_BYTES = 512 * 1024 * 1024
MAX_DECODED_BYTES = 64 * 1024 * 1024
# Characters, lines and images
MAX_PAGE_OBJECTS = 50_000
MAX_TOTAL_OBJECTS = 500_000
MAX_RESULT_BYTES = 8 * 1024 * 1024

# Decoders in ``pdfminer.pdftypes`` whose output can be larger than the input
_EXPANDING_DECODERS = ("lzwdecode", "rldecode", "ccittfaxdecode")


class PdfLimitExceeded(BaseException):
    """The PDF exceeds a limit.

    No ``Exception``: pdfminer and pdfplumber catch those broadly and would
    carry on with the next object.
    """


class _Budget:
    def __init__(self, limit: int, what: str) -> None:
        self.left = limit
        self.what = what

    def spend(self, amount: int) -> None:
        self.left -= amount
        if self.left < 0:
            raise PdfLimitExceeded(f"too many {self.what}")


class _BoundedInflater:
    def __init__(self, budget: _Budget) -> None:
        self._budget = budget
        self._inflater = zlib.decompressobj()

    def decompress(self, data: bytes) -> bytes:
        # One byte more than allowed: enough to notice, too little to hurt.
        result = self._inflater.decompress(data, self._budget.left + 1)
        self._budget.spend(len(result))
        return result

    @property
    def finished(self) -> bool:
        return self._inflater.eof


class _BoundedZlib:
    """The part of ``zlib`` that pdfminer uses, with a common budget."""

    error = zlib.error

    def __init__(self, budget: _Budget) -> None:
        self._budget = budget

    def decompressobj(self) -> _BoundedInflater:
        return _BoundedInflater(self._budget)

    def decompress(self, data: bytes) -> bytes:
        inflater = self.decompressobj()
        result = inflater.decompress(data)
        if not inflater.finished:
            # Same as zlib.decompress; pdfminer then tries its repair.
            raise zlib.error("incomplete or truncated stream")
        return result


def _limit_decoders(pdftypes: Any) -> None:
    budget = _Budget(MAX_DECODED_BYTES, "unpacked bytes")

    def bounded(decode: Callable[..., bytes]) -> Callable[..., bytes]:
        def wrapper(*args: Any) -> bytes:
            result = decode(*args)
            budget.spend(len(result))
            return result

        return wrapper

    pdftypes.zlib = _BoundedZlib(budget)
    for name in _EXPANDING_DECODERS:
        setattr(pdftypes, name, bounded(getattr(pdftypes, name)))


def _limit_objects(analyzer: Any) -> None:
    """Count every object drawn; repeated forms draw many with few bytes."""
    total = _Budget(MAX_TOTAL_OBJECTS, "objects")
    page = _Budget(MAX_PAGE_OBJECTS, "objects on a page")

    def counted(draw: Callable[..., Any]) -> Callable[..., Any]:
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            total.spend(1)
            page.spend(1)
            return draw(*args, **kwargs)

        return wrapper

    begin_page = analyzer.begin_page

    def begin_counted_page(*args: Any, **kwargs: Any) -> Any:
        page.left = MAX_PAGE_OBJECTS
        return begin_page(*args, **kwargs)

    analyzer.begin_page = begin_counted_page
    for name in ("render_char", "render_image", "paint_path"):
        setattr(analyzer, name, counted(getattr(analyzer, name)))


def install_limits() -> None:
    from pdfminer import converter, pdftypes

    _limit_decoders(pdftypes)
    _limit_objects(converter.PDFLayoutAnalyzer)


def limit_process() -> None:
    """Hard limits by the kernel; Linux only (Windows is for development)."""
    if sys.platform != "linux":
        return
    import os
    import resource

    def lower(kind: int, value: int) -> None:
        hard = resource.getrlimit(kind)[1]
        if hard != resource.RLIM_INFINITY:
            value = min(value, hard)
        resource.setrlimit(kind, (value, value))

    lower(resource.RLIMIT_AS, MEMORY_BYTES)
    # Ends the worker even if the web server is gone and cannot stop it.
    lower(resource.RLIMIT_CPU, TIMEOUT_SECONDS)
    lower(resource.RLIMIT_CORE, 0)
    # The web server and Postgres go first on small machines.
    os.nice(10)
    try:
        # If memory runs out, the kernel stops this process, not Postgres.
        with open("/proc/self/oom_score_adj", "w", encoding="ascii") as file:
            file.write("1000")
    except OSError:
        pass
