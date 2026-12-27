"""Read one uploaded PDF in a child process (``pdf_worker``).

The parent only waits: whatever the PDF does to the library, the child is
stopped after ``TIMEOUT_SECONDS`` and its memory is gone. A plain subprocess
instead of ``multiprocessing``: that one imports the main module again, which
is the add-on's start script.
"""

import json
import logging
import os
import signal
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

from pdf_limits import TIMEOUT_SECONDS

logger = logging.getLogger("yousplit.pdf")

WORKER = Path(__file__).with_name("pdf_worker.py")

# One PDF at a time: small machines have neither the memory nor the CPU for
# more. A second upload is turned away instead of waiting, because waiting
# requests would use up the server's threads.
_slot = threading.Lock()

# All the worker gets from the environment. The rest holds secrets (database,
# Home Assistant token), and the worker reads files from strangers.
# SYSTEMROOT: Python does not start on Windows without it.
# TZ: statements without a year use the current one.
WORKER_ENVIRONMENT = ("LANG", "LC_ALL", "SYSTEMROOT", "TZ")

_worker: subprocess.Popen[bytes] | None = None
_stopping = False


class PdfProcessError(Exception):
    """The PDF could not be read; the message is meant for the user."""


def stop_worker_on_sigterm() -> None:
    """Stop a running worker as soon as the app is told to stop.

    Call it in the main thread after uvicorn has set its signal handlers. The
    lifespan shutdown would be too late: uvicorn first waits for all requests,
    and Docker kills the container (with Postgres in it) after a few seconds.
    """
    previous: Any = signal.getsignal(signal.SIGTERM)

    def stop(signum: int, frame: Any) -> None:
        global _stopping
        # Order matters, see ``_run_worker``.
        _stopping = True
        worker = _worker  # the reading thread may reset it at any time
        if worker is not None:
            worker.kill()
        previous(signum, frame)

    signal.signal(signal.SIGTERM, stop)


def _run_worker(pdf_bytes: bytes) -> tuple[int, bytes]:
    """Return exit code and output; no child is left behind in any case."""
    global _worker
    with subprocess.Popen(
        [sys.executable, str(WORKER)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        env={k: os.environ[k] for k in WORKER_ENVIRONMENT if k in os.environ},
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ) as process:
        try:
            _worker = process
            # The signal may have come before the line above.
            if _stopping:
                process.kill()
            output, _ = process.communicate(pdf_bytes, timeout=TIMEOUT_SECONDS)
        finally:
            process.kill()  # does nothing if it has ended
            _worker = None
    return process.returncode, output


def read_pdf(pdf_bytes: bytes) -> dict[str, Any]:
    """Return what ``pdf_worker`` found: ``bookings`` and ``warnings``.

    Raises:
        PdfProcessError: busy, timeout, limit exceeded, PDF not readable or
            the app is stopping.
    """
    if not _slot.acquire(blocking=False):
        raise PdfProcessError(
            "Es wird gerade ein anderer Kontoauszug gelesen. "
            "Bitte gleich noch einmal versuchen."
        )
    try:
        exit_code, output = _run_worker(pdf_bytes)
    except subprocess.TimeoutExpired as exc:
        logger.warning("PDF worker stopped after %s s", TIMEOUT_SECONDS)
        raise PdfProcessError(
            "Das Lesen des PDFs hat zu lange gedauert. "
            "Bitte einen kürzeren Kontoauszug hochladen."
        ) from exc
    finally:
        _slot.release()

    if _stopping:
        raise PdfProcessError(
            "Die App wird gerade beendet. Bitte später noch einmal versuchen."
        )
    try:
        answer = json.loads(output) if exit_code == 0 else None
    except ValueError:
        answer = None
    if answer is None:
        # Ended by the kernel (CPU time, memory) or crashed
        logger.warning("PDF worker failed with exit code %s", exit_code)
        raise PdfProcessError("Das PDF konnte nicht gelesen werden.")
    if "error" in answer:
        raise PdfProcessError(answer["error"])
    return answer
