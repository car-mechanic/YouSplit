"""Tests for reading embedded CMaps: the time has to stay linear.

Run (in the backend folder):

    python -m unittest discover -s tests -v
"""

import os
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from pdf_cmap import parse_embedded_cmap  # noqa: E402

SIZE = 250_000


class CMapTimeTest(unittest.TestCase):
    def test_unfinished_sections_are_read_in_linear_time(self) -> None:
        for name, unit in (
            ("open ranges", b"begincidrange "),
            ("open chars", b"begincidchar "),
            ("ranges without numbers", b"<41> "),
            ("open brackets", b"<4"),
            ("spaces", b" "),
        ):
            for prefix, suffix in (
                (b"", b""),
                (b"begincidrange <41>", b" endcidrange"),
                (b"begincidchar <41>", b" endcidchar"),
            ):
                data = prefix + unit * (SIZE // len(unit)) + suffix
                with self.subTest(name, prefix=prefix):
                    started = time.perf_counter()
                    cmap = parse_embedded_cmap(data)
                    self.assertLess(time.perf_counter() - started, 1.0)
                    self.assertFalse(cmap.code2cid)

    def test_sections_after_each_other_are_all_read(self) -> None:
        cmap = parse_embedded_cmap(
            b"begincidrange\n<01> <02> 5\nendcidrange\n"
            b"begincidrange <0a><0B>7 endcidrange\n"
            b"begincidchar\n<20> 1\nendcidchar\nbegincidchar <21> 2 endcidchar"
            b" begincidchar <22> 3"
        )
        self.assertEqual(
            cmap.code2cid, {1: 5, 2: 6, 10: 7, 11: 8, 32: 1, 33: 2}
        )

    def test_long_numbers_do_not_abort_the_other_entries(self) -> None:
        cmap = parse_embedded_cmap(
            b"begincidchar\n<" + b"4" * 9000 + b"> 1\n<41> 5\nendcidchar\n"
        )
        self.assertEqual(cmap.code2cid, {0x41: 5})


if __name__ == "__main__":
    unittest.main()
