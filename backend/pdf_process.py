"""Read one uploaded PDF in a child process (``pdf_worker``).

The parent only waits: whatever the PDF does to the library, the child is
stopped after ``TIMEOUT_SECONDS`` and its memory is gone. A plain subprocess
instead of ``multiprocessing``: that one imports the main module again, which
is the add-on's start script.
"""

import json
import logging
import os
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


class PdfProcessError(Exception):
    """The PDF could not be read; the message is meant for the user."""


def read_pdf(pdf_bytes: bytes) -> dict[str, Any]:
    """Return what ``pdf_worker`` found: ``bookings`` and ``warnings``.

    Raises:
        PdfProcessError: busy, timeout, limit exceeded or PDF not readable.
    """
    if not _slot.acquire(blocking=False):
        raise PdfProcessError(
            "Es wird gerade ein anderer Kontoauszug gelesen. "
            "Bitte gleich noch einmal versuchen."
        )
    try:
        # On a timeout ``run`` kills the child and waits for it (no zombies).
        done = subprocess.run(
            [sys.executable, str(WORKER)],
            input=pdf_bytes,
            stdout=subprocess.PIPE,
            timeout=TIMEOUT_SECONDS,
            check=False,
            env={k: os.environ[k] for k in WORKER_ENVIRONMENT if k in os.environ},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired as exc:
        logger.warning("PDF worker stopped after %s s", TIMEOUT_SECONDS)
        raise PdfProcessError(
            "Das Lesen des PDFs hat zu lange gedauert. "
            "Bitte einen kürzeren Kontoauszug hochladen."
        ) from exc
    finally:
        _slot.release()

    try:
        answer = json.loads(done.stdout) if done.returncode == 0 else None
    except ValueError:
        answer = None
    if answer is None:
        # Ended by the kernel (CPU time, memory) or crashed
        logger.warning("PDF worker failed with exit code %s", done.returncode)
        raise PdfProcessError("Das PDF konnte nicht gelesen werden.")
    if "error" in answer:
        raise PdfProcessError(answer["error"])
    return answer
