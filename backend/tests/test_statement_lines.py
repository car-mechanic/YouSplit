"""Tests for telling bookings, purpose text and page furniture apart.

All data is made up. The Sparkasse structure (``Kontostand am …``,
``Erläuterung``, ``Betrag EUR``, ``TT.MM.JJJJ``) follows publicly documented
layouts; no real statement was available.
"""

import io
import os
import sys
import unittest
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bank_statement import classify, parse_lines, parse_statement  # noqa: E402

PAGE_1 = [
    "1. September 2026",
    "Kontoauszug 8/2026 Seite 1 von 2",
    "Girokonto 1234567, DE00 0000 0000 0000 0000 00",
    "Datum Erläuterung Betrag EUR",
    "Kontostand am 31.07.2026, Auszug Nr. 7 1.000,00",
    "01.08.2026 Lastschrift -32,49",
    "EDEKA BEISPIELMARKT MUSTERSTADT",
    "30.07. 17.12 UHR 32,49 EUR",
    "03.08.2026 Gutschrift e. Überw. 50,00",
    "ERIKA BEISPIEL Danke",
]
PAGE_2 = [
    "1. September 2026",
    "Kontoauszug 8/2026 Seite 2 von 2",
    "Datum Erläuterung Betrag EUR",
    "14.08.2026 Kartenzahlung / Wert: 15.08.2026 -5,00",
    "Saldo Rechnung 4711",
    "REWE MUSTERSTADT",
    "Kontostand am 31.08.2026 um 20:04 Uhr 1.012,51",
    "Der Kontostand kann Beträge mit späterer Wertstellung enthalten, bitte "
    "Hinweise zum Kontoauszug beachten.",
]


def _amounts(lines: list[str]) -> list[float]:
    return [b.amount for b in parse_lines(lines).bookings]


class SparkasseLayoutTest(unittest.TestCase):
    def test_current_layout_over_two_pages(self) -> None:
        carry = "Übertrag 1.017,51"
        result = parse_lines([*PAGE_1, carry, *PAGE_2[:3], carry, *PAGE_2[3:]])
        bookings = result.bookings
        self.assertEqual([b.amount for b in bookings], [-32.49, 50.00, -5.00])
        self.assertEqual(
            [b.booking_date for b in bookings],
            [date(2026, 8, 1), date(2026, 8, 3), date(2026, 8, 14)],
        )
        self.assertEqual(classify(bookings[0].description).label, "Edeka")
        self.assertEqual(classify(bookings[2].description).label, "Rewe")
        self.assertNotIn("Girokonto", bookings[1].description)
        self.assertEqual(result.warnings, [])
        self.assertAlmostEqual(1000 + sum(b.amount for b in bookings), 1012.51)

    def test_layout_with_value_date_and_trailing_signs(self) -> None:
        result = parse_lines(
            [
                "Datum Wert Erläuterung Betrag EUR",
                "Kontostand am 31.07.2020, Auszug Nr. 7 500,11+",
                "03.08.2020 03.08.2020 Gutschrift e. Überw. 100,00+",
                "BEISPIEL GMBH",
                "28.08.2020 28.08.2020 Lastschrift",
                "12,81-",
                "BEISPIEL TELEFON KD 000000",
                "Kontostand am 31.08.2020 um 20:04 Uhr 587,30+",
            ]
        )
        self.assertEqual([b.amount for b in result.bookings], [100.00, -12.81])
        self.assertEqual(result.warnings, [])


class ContinuationLineTest(unittest.TestCase):
    def test_purpose_line_with_date_and_amount_is_no_booking(self) -> None:
        for line in (
            "30.07. 17.12 UHR 32,49 EUR",
            "30.07. Einkauf 32,49 EUR",
            "30.07.2026 17:12 Uhr 32,49 EUR",
        ):
            with self.subTest(line=line):
                bookings = parse_lines(
                    ["01.08.2026 Lastschrift -32,49", line, "REWE MUSTERSTADT"]
                ).bookings
                self.assertEqual([b.amount for b in bookings], [-32.49])
                self.assertIn("REWE", bookings[0].description)

    def test_terminal_time_in_statement_without_years(self) -> None:
        lines = ["01.08. Lastschrift 32,49 S", "30.07. 17.12 UHR 32,49 EUR"]
        self.assertEqual(_amounts(lines), [-32.49])

    def test_signed_line_stays_a_booking(self) -> None:
        # A sign marks the amount column, so nothing is swallowed.
        lines = ["01.08.2026 Lastschrift -32,49", "02.08. Kartenzahlung -5,00"]
        self.assertEqual(_amounts(lines), [-32.49, -5.00])

    def test_statement_listing_times_keeps_all_bookings(self) -> None:
        lines = [
            "01.08.2026 09:15 Uhr Kartenzahlung REWE 8,00",
            "02.08.2026 10:20 Uhr Kartenzahlung ALDI 9,00",
        ]
        self.assertEqual(_amounts(lines), [-8.00, -9.00])

    def test_bare_date_above_does_not_swallow_a_booking(self) -> None:
        lines = ["30.09.2026", "15.09. Kartenzahlung REWE 8,00"]
        self.assertEqual(_amounts(lines), [-8.00])

    def test_ambiguous_line_is_kept_and_reported(self) -> None:
        for lines in (
            # Same date style, but "EUR" that the amount column does not use
            ["01.08.2026 Lastschrift -32,49", "30.07.2026 Einkauf 32,49 EUR"],
            # Purpose continued behind a page header
            [
                "01.08.2026 Lastschrift -32,49",
                "Kontoauszug 8/2026 Seite 2 von 2",
                "30.07. 17.12 UHR 32,49 EUR",
            ],
        ):
            with self.subTest(lines=lines):
                result = parse_lines(lines)
                self.assertEqual(len(result.bookings), 2)
                self.assertTrue(result.bookings[1].uncertain)
                self.assertEqual(len(result.warnings), 1)
                self.assertIn("32,49", result.warnings[0])


class MerchantBelowTerminalLineTest(unittest.TestCase):
    PURCHASE = "01.08.2026 Kartenzahlung -32,49"
    TERMINAL = "30.07. 17.12 UHR 35,10 EUR"

    def test_merchant_reaches_the_purchase(self) -> None:
        for lines in (
            [self.PURCHASE, self.TERMINAL],
            # Several surplus lines in a row
            [self.PURCHASE, self.TERMINAL, "30.07. 17.13 UHR 36,20 EUR"],
            # Amount of the purchase on its own line
            ["01.08.2026 Kartenzahlung", "-32,49", self.TERMINAL],
        ):
            with self.subTest(lines=lines):
                bookings = parse_lines([*lines, "REWE Musterstadt"]).bookings
                self.assertEqual(bookings[0].amount, -32.49)
                self.assertEqual(
                    bookings[0].description, "Kartenzahlung REWE Musterstadt"
                )
                self.assertIn("REWE", bookings[-1].description)
                self.assertTrue(all(b.uncertain for b in bookings[1:]))

    def test_text_below_the_next_certain_booking_stays_there(self) -> None:
        bookings = parse_lines(
            [self.PURCHASE, self.TERMINAL, "02.08.2026 Kartenzahlung -5,00", "REWE"]
        ).bookings
        self.assertEqual(
            [b.description for b in bookings],
            ["Kartenzahlung", "17.12 UHR", "Kartenzahlung REWE"],
        )

    def test_text_below_a_page_header_stays_out(self) -> None:
        lines = [self.PURCHASE, self.TERMINAL, "Seite 1 von 2", "REWE Musterstadt"]
        for booking in parse_lines(lines).bookings:
            self.assertNotIn("REWE", booking.description)

    def test_amount_below_does_not_become_a_second_booking(self) -> None:
        # The first line has no amount of its own: it must not adopt the one
        # printed below the terminal line.
        lines = [
            "31.07.2026 Lastschrift -1,00",
            "Seite 1 von 2",
            "01.08.2026 Hinweis",
            self.TERMINAL,
            "7,00",
        ]
        self.assertEqual(_amounts(lines), [-1.00, 35.10])


class BalanceLineTest(unittest.TestCase):
    def test_dated_transfer_type_is_kept_and_reported(self) -> None:
        for text in ("Übertrag", "Übertrag auf Sparkonto", "Lastschrift Saldo Karte"):
            with self.subTest(text=text):
                result = parse_lines([f"02.08.2026 {text} -20,00"])
                self.assertEqual([b.amount for b in result.bookings], [-20.00])
                self.assertTrue(result.bookings[0].uncertain)
                self.assertIn("02.08.2026", result.warnings[0])

    def test_dated_balance_lines_are_no_bookings(self) -> None:
        for text in (
            "Übertrag auf Blatt 2 1.234,56 H",
            "Übertrag vom 31.07.2026 1.234,56",
            "Saldo 1.234,56",
            "Neuer Saldo EUR 1.234,56",
            "Saldovortrag 1.234,56",
            "Endsaldo 1.234,56",
            "Kontostand 1.234,56 +",
            "Alter Kontostand 1.234,56",
            "Neuer Saldo zu Ihren Gunsten 1.234,56",
            "Neuer Saldo zu Ihren Lasten 1.234,56",
            "Kontostand Girokonto 1.234,56",
        ):
            with self.subTest(text=text):
                self.assertEqual(
                    _amounts([f"02.08.2026 {text}", "03.08.2026 REWE -9,99"]),
                    [-9.99],
                )

    def test_transfer_to_an_account_is_no_balance_line(self) -> None:
        for text in ("Übertrag auf Girokonto", "Saldo Girokonto", "Kontostand Abfrage"):
            with self.subTest(text=text):
                self.assertEqual(_amounts([f"02.08.2026 {text} -20,00"]), [-20.00])

    def test_balance_words_in_the_purpose_do_not_end_the_booking(self) -> None:
        for text in (
            "Saldo Rechnung 4711",
            "Restsaldo Vertrag 12",
            "Übertrag Haushaltskasse",
            # Must not backtrack exponentially (uploads are untrusted)
            "Saldo " + "12.12.12,12 - 1.1.11 " * 500 + "x",
            "Übertrag",
            "Rechnung 12 Seite 3",
            "Seite 3 Katalog",
            "Gebühr Kontoauszug Versand",
        ):
            with self.subTest(text=text):
                bookings = parse_lines(
                    ["02.08.2026 Lastschrift -20,00", text, "REWE MUSTERSTADT"]
                ).bookings
                self.assertIn("REWE", bookings[0].description)

    def test_page_furniture_still_ends_the_booking(self) -> None:
        for text in (
            "Übertrag 967,51",
            "Übertrag auf Seite 2",
            "Saldo 967,51 H",
            "Alter Saldo 01.05.2026 +100,00",
            "Kontostand am 31.07.2026, Auszug Nr. 7 1.000,00",
            "Datum Erläuterung Betrag EUR",
            "Buchungstag Text Betrag Saldo",
            "Seite 3",
            "Seite 3/5",
            "Musterbank Seite 3 von 5",
            "Finanzreport Nr. 7 per 01.06.2026 - Seite 3",
            "Musterbank Kontoauszug Nr. 5",
            "Kontoauszug 8/2026",
        ):
            with self.subTest(text=text):
                bookings = parse_lines(
                    ["02.08.2026 Lastschrift -20,00", text, "Musterstrasse 1"]
                ).bookings
                self.assertNotIn("Musterstrasse", bookings[0].description)


class SeparateAmountLineTest(unittest.TestCase):
    def test_signed_amount_below_a_dated_line_is_its_own_booking(self) -> None:
        lines = ["01.08.2026 Lastschrift -1,00", "02.08.2026 Überw. beleglos", "-20,00"]
        self.assertEqual(_amounts(lines), [-1.00, -20.00])

    def test_other_unsigned_amount_below_a_dated_line_is_reported(self) -> None:
        for amount in ("500,00", "500,00 EUR"):
            with self.subTest(amount=amount):
                result = parse_lines(
                    [
                        "01.08.2026 Lastschrift REWE -32,49",
                        "02.08.2026 Gutschrift Muster",
                        amount,
                    ]
                )
                self.assertEqual(
                    [(b.description, b.amount, b.uncertain) for b in result.bookings],
                    [
                        ("Lastschrift REWE", -32.49, False),
                        ("Gutschrift Muster", 500.00, True),
                    ],
                )
                self.assertIn("500,00", result.warnings[-1])

    def test_repeated_amount_below_a_value_date_opens_no_booking(self) -> None:
        lines = ["01.08.2026 Lastschrift REWE -32,49", "02.08.2026 Valuta", "32,49"]
        self.assertEqual(_amounts(lines), [-32.49])


class SpacedSignTest(unittest.TestCase):
    def test_trailing_sign_after_a_space(self) -> None:
        result = parse_lines(
            [
                "02.08.2026 Lastschrift 40,00 -",
                "03.08.2026 Überweisung ERIKA BEISPIEL 100,00 +",
                "04.08.2026 Lastschrift 5,00 - EUR",
            ]
        )
        self.assertEqual([b.amount for b in result.bookings], [-40.00, 100.00, -5.00])
        self.assertEqual(result.bookings[0].description, "Lastschrift")
        self.assertEqual(result.warnings, [])

    def test_spaced_sign_before_a_balance_column(self) -> None:
        for text in ("REWE 40,00 - 960,00 +", "REWE 40,00 - EUR 960,00"):
            with self.subTest(text=text):
                lines = ["Datum Text Betrag Saldo", f"02.08.2026 {text}"]
                self.assertEqual(_amounts(lines), [-40.00])

    def test_dash_that_is_no_sign(self) -> None:
        for text in ("REWE 40,00 - Rechnung 7", "REWE 40,00 -1.200,00"):
            lines = ["Datum Text Betrag Saldo", f"02.08.2026 {text}"]
            with self.subTest(text=text):
                self.assertTrue(parse_lines(lines).bookings[0].sign_guessed)


class BalanceCheckTest(unittest.TestCase):
    OPENING = "Kontostand am 31.07.2026, Auszug Nr. 7 100,00"
    CLOSING = "Kontostand am 31.08.2026 um 20:04 Uhr 69,90"
    BOOKINGS = ["02.08.2026 Lastschrift -20,00", "03.08.2026 Lastschrift -10,10"]

    def test_missing_booking_is_reported(self) -> None:
        complete = [self.OPENING, *self.BOOKINGS, self.CLOSING]
        self.assertEqual(parse_lines(complete).warnings, [])
        incomplete = [self.OPENING, self.BOOKINGS[0], self.CLOSING]
        warnings = parse_lines(incomplete).warnings
        self.assertEqual(len(warnings), 1)
        self.assertIn("Kontostand", warnings[0])

    def test_sign_of_the_balance_survives_a_space(self) -> None:
        booking = "02.08.2026 Lastschrift -20,00"
        for opening, closing in (
            ("- 100,00", "- 120,00"),
            ("-100,00", "-120,00"),
            ("100,00 -", "120,00 -"),
            ("100,00 S", "120,00 S"),
            ("+ 100,00", "+ 80,00"),
        ):
            with self.subTest(opening=opening):
                lines = [
                    f"Kontostand am 31.07.2026, Auszug Nr. 7 {opening}",
                    booking,
                    f"Kontostand am 31.08.2026 um 20:04 Uhr {closing}",
                ]
                self.assertEqual(parse_lines(lines).warnings, [])
                self.assertEqual(len(parse_lines([lines[0], *lines[2:]]).warnings), 1)
                self.assertEqual(
                    len(parse_lines([*lines[:2], booking, lines[2]]).warnings), 1
                )

    def test_no_check_without_exactly_one_balance_pair(self) -> None:
        for lines in (
            [self.BOOKINGS[0], self.CLOSING],
            [self.OPENING, self.BOOKINGS[0]],
            # Several statements in one PDF
            [self.OPENING, self.BOOKINGS[0], self.CLOSING, self.CLOSING],
            # Other wording is not documented well enough to rely on it
            ["alter Kontostand vom 31.07.2026 1,00 H", self.BOOKINGS[0], self.CLOSING],
        ):
            with self.subTest(lines=lines):
                self.assertEqual(parse_lines(lines).warnings, [])


def _pdf(pages: list[list[tuple[int, str]]]) -> bytes:
    """Minimal PDF; every page is a list of (y from the bottom, text)."""
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica"
        b" /Encoding /WinAnsiEncoding >>",
    ]
    for index, page in enumerate(pages):
        stream = "\n".join(
            f"BT /F1 9 Tf 50 {y} Td ({text}) Tj ET" for y, text in page
        ).encode("cp1252")
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources"
            b" << /Font << /F1 3 0 R >> >> /Contents %d 0 R >>" % (5 + 2 * index)
        )
        objects.append(
            b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream)
        )
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n%s\nendobj\n" % (number, body))
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    out.writelines(b"%010d 00000 n \n" % offset for offset in offsets)
    out.write(
        b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF"
        % (len(objects) + 1, xref)
    )
    return out.getvalue()


def _column(lines: list[str]) -> list[tuple[int, str]]:
    return [(780 - 14 * index, line) for index, line in enumerate(lines)]


class PageFooterTest(unittest.TestCase):
    FOOTER = [(40, "Beispielbank Musterstadt"), (28, "Vorstand: Erika Edeka")]

    def test_two_page_pdf_with_repeated_footer(self) -> None:
        pdf = _pdf([_column(PAGE_1) + self.FOOTER, _column(PAGE_2) + self.FOOTER])
        result = parse_statement(pdf)
        self.assertEqual([b.amount for b in result.bookings], [-32.49, 50.00, -5.00])
        self.assertEqual(result.warnings, [])
        self.assertNotIn("Vorstand", result.bookings[1].description)
        self.assertNotIn("Musterstadt", result.bookings[1].description)

    def test_only_repeated_lines_in_the_margin_are_dropped(self) -> None:
        opening = (120, "Kontostand am 31.07.2026, Auszug Nr. 7 100,00")
        first = (100, "02.08.2026 Lastschrift -20,00")
        second = (100, "03.08.2026 Lastschrift -20,00")
        for name, pages in (
            ("above the margin", [[opening, first, (86, "REWE")], [second, (86, "REWE")]]),
            ("printed once", [[opening, first, (40, "REWE")]]),
            ("other height", [[opening, first, (40, "REWE")], [second, (30, "REWE")]]),
            ("other layout", [[first, (40, "REWE")], [second, (40, "REWE")]]),
        ):
            with self.subTest(name):
                bookings = parse_statement(_pdf(pages)).bookings
                self.assertEqual(len(bookings), len(pages))
                for booking in bookings:
                    self.assertIn("REWE", booking.description)

    def test_page_box_without_area_is_still_read(self) -> None:
        pdf = _pdf([[(700, "02.08.2026 Lastschrift REWE -20,00")]])
        pdf = pdf.replace(b"[0 0 595 842]", b"[0 0 0 0]")
        self.assertEqual(len(parse_statement(pdf).bookings), 1)

    def test_booking_in_the_margin_is_never_dropped(self) -> None:
        opening = (120, "Kontostand am 31.07.2026, Auszug Nr. 7 100,00")
        page = [opening, (40, "02.08.2026 Lastschrift REWE -20,00")]
        self.assertEqual(len(parse_statement(_pdf([page, page])).bookings), 2)


if __name__ == "__main__":
    unittest.main()
