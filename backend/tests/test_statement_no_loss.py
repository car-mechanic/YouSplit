"""A dated line with an amount must never vanish without a trace.

Every such line is a booking of its own or repeats the amount of the booking it
is attached to. All data is made up.
"""

import os
import random
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from bank_statement import parse_lines  # noqa: E402

# Few amounts, so that equal neighbours are common.
AMOUNTS = ("5,00", "7,00", "32,49", "1.500,00")
WORDS = (
    "Kartenzahlung",
    "Lohn",
    "Übertrag",
    "Übertrag auf Sparkonto",
    "Saldo Rechnung",
    "Kontostand Abfrage",
    "Neuer Saldo Vertrag",
    "Seite 3",
    "",
)
UNDATED = (
    "Seite 1 von 2",
    "Kontoauszug 8/2026 Seite 2 von 2",
    "Übertrag 967,51",
    "Kontostand am 31.08.2026 um 20:04 Uhr 990,00",
    "Anlage 1",
    "ERIKA BEISPIEL Danke",
    "Rechnung 99,00 vom Mai",
    "12,81-",
    "7,00",
    "30.02. Rechnung 8,00",
)


def _dated_line(rng: random.Random, token: str, balance_column: bool) -> tuple[str, str]:
    """One dated line with an amount, and that amount."""
    year = rng.choice(("", "2026", "26"))
    value_date = rng.choice(("", "", f" 02.08.{year}"))
    clock = rng.choice(("", "", " 17.12 UHR", " 08:15 Uhr", " um 09:30:10 Uhr"))
    amount = rng.choice(AMOUNTS)
    printed = rng.choice(("{}", "{}", "-{}", "{}-", "{} -", "+{}", "{} S", "{} H"))
    currency = rng.choice(("", " EUR"))
    line = (
        f"{rng.randint(1, 28):02}.08.{year}{value_date}{clock} "
        f"{rng.choice(WORDS)} {token} {printed.format(amount)}{currency}"
    )
    if balance_column and rng.random() < 0.8:
        line += " 1.234,56"
    return line, amount


def _statement(rng: random.Random) -> tuple[list[str], dict[str, str]]:
    balance_column = rng.random() < 0.2
    lines = ["Datum Text Betrag Saldo"] if balance_column else []
    amounts: dict[str, str] = {}
    for number in range(rng.randint(2, 9)):
        kind = rng.random()
        if kind < 0.65:
            token = f"T{number}X"
            line, amounts[token] = _dated_line(rng, token, balance_column)
            lines.append(line)
        elif kind < 0.75:
            lines.append(f"0{rng.randint(1, 9)}.08.{rng.choice(('', '2026'))} Valuta")
        else:
            lines.append(rng.choice(UNDATED))
    return lines, amounts


class NoLossTest(unittest.TestCase):
    def test_every_dated_amount_is_kept(self) -> None:
        rng = random.Random(20260801)
        for _ in range(20_000):
            lines, amounts = _statement(rng)
            bookings = parse_lines(lines).bookings
            for token, printed in amounts.items():
                value = float(printed.replace(".", "").replace(",", "."))
                found = [abs(b.amount) for b in bookings if token in b.description]
                if found != [value]:
                    self.fail(f"{token} {value} -> {found} in {lines}")

    def test_uncertain_line_is_no_reference_for_the_next_bookings(self) -> None:
        result = parse_lines(
            [
                "01.08.2026 Kartenzahlung -32,49",
                "Seite 1 von 2",
                "30.07. 17.12 UHR 32,49 EUR",
                "02.08.2026 Lohn 2.000,00",
                "03.08.2026 Erstattung 7,00",
            ]
        )
        self.assertEqual(
            [(b.amount, b.uncertain) for b in result.bookings],
            [(-32.49, False), (32.49, True), (2000.00, False), (7.00, False)],
        )

    def test_other_amount_is_an_uncertain_booking(self) -> None:
        for lines, amounts in (
            (
                [
                    "01.08.2026 Kartenzahlung -32,49",
                    "02.08.2026 08:15 Uhr Bareinzahlung 500,00",
                ],
                [-32.49, 500.00],
            ),
            (
                ["01.12.2026 Lastschrift Rewe 5,00", "02.12. Edeka Einkauf 7,00"],
                [-5.00, -7.00],
            ),
        ):
            with self.subTest(lines=lines):
                result = parse_lines(lines)
                self.assertEqual([b.amount for b in result.bookings], amounts)
                self.assertEqual([b.uncertain for b in result.bookings], [False, True])
                self.assertIn("vielleicht keine eigene Buchung", result.warnings[-1])

    def test_purpose_line_below_an_uncertain_first_booking_is_reported(self) -> None:
        # No certain booking yet: the terminal line must not become the reference.
        result = parse_lines(
            [
                "01.08.2026 Übertrag Karte -20,00",
                "30.07. 17.12 UHR 20,00 EUR",
                "02.08.2026 Lohn 2.000,00",
            ]
        )
        self.assertEqual(
            [(b.amount, b.uncertain) for b in result.bookings],
            [(-20.00, True), (20.00, True), (2000.00, False)],
        )

    def test_attached_line_keeps_the_amount_from_a_line_below(self) -> None:
        # "99,00" further down must not replace the amount already compared.
        bookings = parse_lines(
            [
                "01.08.2026 Lastschrift",
                "REWE 32,49-",
                "30.07. 17.12 UHR 32,49 EUR",
                "Rechnung 99,00 vom Mai",
            ]
        ).bookings
        self.assertEqual([b.amount for b in bookings], [-32.49])
        self.assertIn("17.12 UHR 32,49", bookings[0].description)

    def test_dated_text_starting_with_a_balance_word_is_reported(self) -> None:
        result = parse_lines(["02.08.2026 Kontostand Abfrage per SMS -0,10"])
        self.assertEqual([b.amount for b in result.bookings], [-0.10])
        self.assertTrue(result.bookings[0].uncertain)


class LongLineTest(unittest.TestCase):
    def test_crafted_lines_do_not_blow_up(self) -> None:
        # Uploads are untrusted; quadratic patterns take many seconds here.
        repeated = (
            "SEITE 1 ", "IBAN ", "KONTOAUSZUG ", "- SEITE 1 ", "SALDO ", "1", "1,",
            "1.1.11 ", " ", "5,00 - ", "12.12.12,12 - ", "17.12 ",
        )  # fmt: skip
        starts = (
            "", "Saldo ", "Datum ", "5,00 -", "Kontostand am 31.07.2026, Auszug Nr. 7 ",
        )  # fmt: skip
        for start in starts:
            for unit in repeated:
                body = start + unit * (40_000 // len(unit)) + "x"
                begin = time.perf_counter()
                parse_lines(["01.08.2026 REWE -1,00", body, f"02.08.2026 {body}"])
                seconds = time.perf_counter() - begin
                with self.subTest(start=start, unit=unit):
                    self.assertLess(seconds, 1)


if __name__ == "__main__":
    unittest.main()
