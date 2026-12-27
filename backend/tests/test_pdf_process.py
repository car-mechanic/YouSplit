"""Tests for the limits around reading an uploaded PDF.

All PDFs are built here; none of them is a real bank statement.
Run (in the backend folder):

    python -m unittest discover -s tests -v
"""

import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zlib
from pathlib import Path
from unittest import mock

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bank_statement  # noqa: E402
import pdf_chars  # noqa: E402
import pdf_limits  # noqa: E402
import pdf_process  # noqa: E402
import pdf_worker  # noqa: E402
from bank_statement import StatementParseError, parse_statement  # noqa: E402
from test_statement_lines import _column, _pdf  # noqa: E402

MB = 1024 * 1024
BOOKING = "02.08.2026 Lastschrift REWE M\u00fcnchen -20,00"


def _pdf_with_stream(content: bytes, extra: bytes = b"") -> bytes:
    """One page with a compressed content stream."""
    packed = zlib.compress(content, 9)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources"
        b" << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
        b"<< /Length %d /Filter /FlateDecode >>\nstream\n%s\nendstream"
        % (len(packed), packed),
    ]
    body = b"".join(
        b"%d 0 obj\n%s\nendobj\n" % (number, item)
        for number, item in enumerate(objects, 1)
    )
    # Without an xref table pdfminer searches the objects itself.
    return b"%PDF-1.4\n" + body + b"trailer << /Root 1 0 R >>\n%%EOF"


class PdfLimitTest(unittest.TestCase):
    def _assert_rejected(self, pdf: bytes, message: str, seconds: float) -> None:
        started = time.perf_counter()
        with self.assertRaisesRegex(StatementParseError, message):
            parse_statement(pdf)
        self.assertLess(time.perf_counter() - started, seconds)

    def test_compressed_statement_is_read(self) -> None:
        pdf = _pdf_with_stream(
            f"BT /F1 9 Tf 50 700 Td ({BOOKING}) Tj ET".encode("cp1252")
        )
        self.assertEqual([b.amount for b in parse_statement(pdf).bookings], [-20.0])

    def test_too_many_characters_on_a_page(self) -> None:
        count = pdf_limits.MAX_PAGE_OBJECTS + 1
        pdf = _pdf_with_stream(b"BT /F1 9 Tf (" + b"a" * count + b") Tj ET")
        self.assertLess(len(pdf), 2000)
        self._assert_rejected(pdf, "zu umfangreich", 20)

    def test_too_many_unpacked_bytes(self) -> None:
        pdf = _pdf_with_stream(b" " * (pdf_limits.MAX_DECODED_BYTES + 1))
        self._assert_rejected(pdf, "zu umfangreich", 20)

    def test_too_many_pages(self) -> None:
        page = _column([BOOKING])
        self._assert_rejected(
            _pdf([page] * (bank_statement.MAX_PAGES + 1)), "zu viele Seiten", 20
        )


class PdfProcessTest(unittest.TestCase):
    def test_same_result_as_in_this_process(self) -> None:
        pdf = _pdf([_column(["Umsätze August", BOOKING, "Filiale 7"])] * 2)
        expected = bank_statement.parse_lines(bank_statement.extract_lines(pdf))
        self.assertEqual(len(expected.bookings), 2)
        self.assertEqual(parse_statement(pdf), expected)

    def _worker(self, code: str) -> None:
        """Replace the worker by a small script."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        script = Path(folder.name, "worker.py")
        script.write_text(code, encoding="utf-8")
        patcher = mock.patch.object(pdf_process, "WORKER", script)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_timeout_stops_the_worker_and_frees_the_slot(self) -> None:
        self._worker("import time\ntime.sleep(60)")
        with mock.patch.object(pdf_process, "TIMEOUT_SECONDS", 1):
            for _ in range(2):
                started = time.perf_counter()
                with self.assertRaisesRegex(StatementParseError, "zu lange"):
                    parse_statement(b"%PDF")
                self.assertLess(time.perf_counter() - started, 10)
        if sys.platform == "linux":
            # No child left, not even a finished one nobody waited for
            with self.assertRaises(ChildProcessError):
                os.waitpid(-1, os.WNOHANG)

    def test_crashed_worker_and_broken_answer(self) -> None:
        for code in ("import os\nos._exit(3)", "print('no json')", ""):
            with self.subTest(code):
                self._worker(code)
                with self.assertRaisesRegex(StatementParseError, "nicht gelesen"):
                    parse_statement(b"%PDF" + b"x" * MB)

    def test_second_pdf_is_turned_away(self) -> None:
        with pdf_process._slot:
            with self.assertRaisesRegex(StatementParseError, "noch einmal"):
                parse_statement(b"%PDF")

    def test_worker_does_not_get_the_secrets(self) -> None:
        self._worker("import json, os\nprint(json.dumps(dict(os.environ)))")
        secrets = {"DATABASE_URL": "postgresql://a:b@c/d", "SUPERVISOR_TOKEN": "x"}
        with mock.patch.dict(os.environ, {**secrets, "TZ": "UTC"}):
            environment = pdf_process.read_pdf(b"%PDF")
        self.assertEqual(environment["TZ"], "UTC")
        # Python itself may set LC_CTYPE at the start
        self.assertLessEqual(
            {name.upper() for name in environment},
            {*pdf_process.WORKER_ENVIRONMENT, "LC_CTYPE"},
        )

    def test_sigterm_stops_the_worker_and_calls_the_previous_handler(self) -> None:
        self._worker("import time\ntime.sleep(30)")
        previous = mock.Mock()
        self.addCleanup(signal.signal, signal.SIGTERM, signal.getsignal(signal.SIGTERM))
        self.addCleanup(setattr, pdf_process, "_stopping", False)
        signal.signal(signal.SIGTERM, previous)
        pdf_process.stop_worker_on_sigterm()

        timer = threading.Timer(1, signal.raise_signal, [signal.SIGTERM])
        errors: list[str] = []

        def read() -> None:
            try:
                pdf_process.read_pdf(b"%PDF")
            except pdf_process.PdfProcessError as exc:
                errors.append(str(exc))

        # As in the server: the PDF is read in a thread, the signal arrives in
        # the main thread.
        reader = threading.Thread(target=read)
        started = time.perf_counter()
        timer.start()
        reader.start()
        while reader.is_alive():
            reader.join(0.1)
        self.assertLess(time.perf_counter() - started, 10)
        self.assertRegex(errors[0], "beendet")
        previous.assert_called_once()

        # A request that was still waiting must not start a new worker.
        started = time.perf_counter()
        read()
        self.assertLess(time.perf_counter() - started, 10)
        self.assertRegex(errors[1], "beendet")

    @unittest.skipUnless(sys.platform == "linux", "kernel limits exist on Linux only")
    def test_memory_limit_of_the_worker(self) -> None:
        code = (
            "import pdf_limits\npdf_limits.limit_process()\n"
            "try:\n    bytearray(pdf_limits.MEMORY_BYTES)\n"
            "except MemoryError:\n    print('limited')"
        )
        done = subprocess.run(
            [sys.executable, "-c", code], cwd=BACKEND, capture_output=True, text=True
        )
        self.assertEqual(done.stdout.strip(), "limited", done.stderr)


class WorkerMemoryTest(unittest.TestCase):
    def test_second_memory_error_still_gives_the_message(self) -> None:
        # Memory is still full while the first error is handled.
        with (
            mock.patch.object(pdf_limits, "install_limits"),
            mock.patch.object(pdf_chars, "install_fast_chars"),
            mock.patch.object(
                bank_statement, "extract_lines", side_effect=StatementParseError("x")
            ),
            mock.patch.object(
                pdf_worker, "_ran_out_of_memory", side_effect=MemoryError
            ),
            self.assertLogs("yousplit.pdf", "WARNING"),
        ):
            answer = json.loads(pdf_worker._read(b"%PDF"))
        self.assertEqual(answer, {"error": pdf_worker.TOO_LARGE})


if __name__ == "__main__":
    unittest.main()
