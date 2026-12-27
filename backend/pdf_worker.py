"""Child process of ``pdf_process``: PDF on stdin, JSON answer on stdout."""

import gc
import json
import logging
import sys
from dataclasses import asdict

import pdf_chars
import pdf_limits

TOO_LARGE = (
    "Das PDF ist zu umfangreich. Bitte einen Kontoauszug mit weniger Seiten "
    "hochladen."
)

logger = logging.getLogger("yousplit.pdf")


def _ran_out_of_memory(exc: BaseException | None) -> bool:
    """The PDF libraries wrap a MemoryError in their own exceptions."""
    while exc is not None:
        if isinstance(exc, MemoryError):
            return True
        exc = exc.__cause__ or exc.__context__
    return False


def _parse(pdf_bytes: bytes) -> bytes:
    # Imported here: the limits have to be in place first.
    import bank_statement

    try:
        pdf_limits.install_limits()
        pdf_chars.install_fast_chars()
    except ModuleNotFoundError:
        pass  # extract_lines reports the missing PDF library
    try:
        result = bank_statement.parse_lines(bank_statement.extract_lines(pdf_bytes))
    except bank_statement.StatementParseError as exc:
        if _ran_out_of_memory(exc):
            raise MemoryError from None
        return json.dumps({"error": str(exc)}).encode()
    answer = json.dumps(asdict(result), default=str).encode()
    if len(answer) > pdf_limits.MAX_RESULT_BYTES:
        raise pdf_limits.PdfLimitExceeded("result too large")
    return answer


def _read(pdf_bytes: bytes) -> bytes:
    try:
        return _parse(pdf_bytes)
    except MemoryError:
        # Nothing else in here: while an exception is handled, it keeps the
        # data of the PDF alive, and logging would run out of memory again.
        reason = "out of memory"
    except pdf_limits.PdfLimitExceeded as exc:
        reason = str(exc)
    gc.collect()
    logger.warning("PDF rejected: %s", reason)
    return json.dumps({"error": TOO_LARGE}).encode()


def main() -> None:
    pdf_limits.limit_process()
    # stdout carries the answer, so the log goes to stderr.
    logging.basicConfig(
        level=logging.WARNING,
        format="%(asctime)s %(levelname)-7s [%(name)s] %(message)s",
    )
    # One line per broken object: an upload could flood the log.
    logging.getLogger("pdfminer").setLevel(logging.CRITICAL)
    sys.stdout.buffer.write(_read(sys.stdin.buffer.read()))


if __name__ == "__main__":
    main()
