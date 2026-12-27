"""Test for the faster character conversion, against pdfplumber's own one.

Run (in the backend folder):

    python -m unittest discover -s tests -v
"""

import io
import os
import sys
import unittest
from unittest import mock

import pdfplumber
from pdfplumber.page import Page

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pdf_chars  # noqa: E402
from bank_statement import extract_lines  # noqa: E402
from test_statement_lines import _column, _pdf  # noqa: E402

LINES = ["02.08.2026 Lastschrift REWE München -20,00", "Filiale 7"]


class FastCharsTest(unittest.TestCase):
    def setUp(self) -> None:
        # Second page: rotated text and a rectangle; the page box of both pages
        # does not start at 0/0.
        pages = [_column(LINES), _column(LINES)]
        self.pdf = _pdf(pages).replace(b"[0 0 595 842]", b"[9 7 604 849]")
        line = b"BT /F1 9 Tf 50 766 Td"
        rotated = b"9 9 50 5 re f BT /F1 9 Tf 0 1 -1 0 50 90 Tm"
        self.pdf = rotated.join(self.pdf.rsplit(line, 1))

    def _read(self) -> tuple[list[dict], list[str]]:
        with pdfplumber.open(io.BytesIO(self.pdf)) as pdf:
            objects = [o for page in pdf.pages for o in page.chars + page.rects]
        return objects, extract_lines(self.pdf)

    def test_same_values_and_text_as_pdfplumber(self) -> None:
        expected, expected_lines = self._read()
        self.assertEqual({o["object_type"] for o in expected}, {"char", "rect"})
        self.assertEqual({o.get("upright") for o in expected}, {True, False, None})

        with mock.patch.object(Page, "process_object", Page.process_object):
            pdf_chars.install_fast_chars()
            objects, lines = self._read()
        self.assertEqual(lines, expected_lines)
        self.assertEqual(len(objects), len(expected))
        for fast, full in zip(objects, expected):
            self.assertEqual(fast, {key: full[key] for key in fast})


if __name__ == "__main__":
    unittest.main()
