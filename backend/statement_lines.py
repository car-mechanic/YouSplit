"""Tell bookings, purpose text and page furniture of a statement apart.

Used by ``bank_statement.parse_lines``. When a line is ambiguous it counts as a
booking and is reported as uncertain: the user can untick a surplus booking in
the preview, but cannot see one that was dropped silently.
"""

import re
from collections import Counter

# German amount: 1.234,56 | 12,34. The sign sits directly before or after it, or
# a debit/credit mark (S/H) follows; optional EUR/€ suffix. A sign after a space
# ("40,00 -") only counts at the end of the line or before a balance column,
# otherwise it is a dash in the text.
AMOUNT_RE = re.compile(
    r"(?<![\w.,])"
    r"(?P<lead>[+-]?)"
    r"(?P<int>\d{1,3}(?:\.\d{3})+|\d+),(?P<dec>\d{2})(?!\d)"
    r"(?P<trail>[+-]|\s?[SH](?![A-Za-z0-9])"
    r"|\s[+-](?=\s*(?:(?:EUR|€)\s*)?$|\s+(?:(?:EUR|€)\s*)?\d[\d.]*,\d{2}))?"
    r"(?:\s?(?P<currency>EUR|€))?"
)


def parse_amount(match: re.Match[str]) -> tuple[float, bool | None]:
    """Unsigned amount of a match. Second value: True = expense, False =
    income, None = no sign printed."""
    value = float(match.group("int").replace(".", "") + "." + match.group("dec"))
    lead = match.group("lead")
    trail = (match.group("trail") or "").strip()
    if lead == "-" or trail in ("-", "S"):
        return value, True
    if lead == "+" or trail in ("+", "H"):
        return value, False
    return value, None


def amount_alone(lines: list[str]) -> tuple[float, bool | None] | None:
    """``parse_amount`` of the given next line if it holds nothing else."""
    match = AMOUNT_RE.fullmatch(lines[0].strip()) if lines else None
    return parse_amount(match) if match else None


# --- Balance lines and page furniture ----------------------------------------

_AGE = (
    r"(?:ALTER|NEUER|LETZTER|AKTUELLER|VORHERIGER|VORLÄUFIGER|IHR)"
    r"(?:\s+(?:ALTER|NEUER|LETZTER|AKTUELLER))?"
)
_SALDO = r"(?:ANFANGS|END|SCHLUSS|ZWISCHEN|ABSCHLUSS)?SALDO(?:VORTRAG)?"
# "Übertrag /" with a slash is a booking type (comdirect: "Übertrag /
# Überweisung"), not a carry-over line.
_CARRY = r"(?:ÜBERTRAG|UEBERTRAG)(?!\s*/)"
_PAGE_REF = r"(?:BLATT|SEITE|AUSZUG)\s*(?:NR\.?\s*)?\d+(?:/\d+)?"
_DATE = r"\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})?"
# Bounded: an open-ended digit run makes a search quadratic on long lines.
_AMOUNT = r"[+-]?\s?\d[\d.]{0,14},\d{2}\s?(?:[+-]|[SH]\b)?"
# What a balance line may contain besides its key word. Anything else
# ("Saldo Rechnung 4711") is purpose text. The tokens are removed one by one; a
# single repeated pattern would backtrack exponentially on crafted uploads.
_TAIL_TOKEN_RE = re.compile(
    rf"{_PAGE_REF}|{_AMOUNT}|{_DATE}|\d{{1,2}}[:.]\d{{2}}(?!\d)"
    r"|\b(?:AUF|VON|VOM|AUS|AM|PER|ZUM|UM|IN|NEU|ALT|UHR|EUR)\b|[\s:,€]",
    re.IGNORECASE,
)

_BALANCE_WORD_RE = re.compile(rf"KONTOSTAND|SALDO|{_CARRY}", re.IGNORECASE)
# Not a _TAIL_TOKEN_RE: "Übertrag auf Girokonto" is a transfer.
_BALANCE_SUFFIX = r"(?:\s+(?:ZU IHREN (?:GUNSTEN|LASTEN)|GIROKONTO)\b)?"
_BALANCE_START_RE = re.compile(
    rf"(?:(?:{_AGE}\s+)?KONTOSTAND|{_AGE}\s+{_SALDO})\b{_BALANCE_SUFFIX}",
    re.IGNORECASE,
)
_BARE_SALDO_RE = re.compile(rf"{_SALDO}\b", re.IGNORECASE)
_CARRY_OVER_RE = re.compile(rf"{_CARRY}\b", re.IGNORECASE)
_PAGE_WORD_RE = re.compile(
    rf"{_PAGE_REF}|\b(?:AUF|VON|VOM|AUS)\b", re.IGNORECASE
)
_FURNITURE_RE = re.compile(
    r"KONTOSTAND"
    # "USt-ID" is the comdirect page footer.
    r"|\bUST-ID\b"
    r"|^KONTOAUSZUG|\bKONTOAUSZUG(?:\s+(?:NR|VOM|\d+/\d+)|$)"
    r"|^SEITE\s*\d+$|\bSEITE\s*\d+\s*(?:VON|/)\s*\d+|[-–|]\s*SEITE\s*\d+$"
    # Column header repeated on every page
    r"|^(?:DATUM|BUCHUNG(?:STAG)?|VALUTA|WERT)\b.*\b(?:BETRAG|SALDO)\b",
    re.IGNORECASE,
)
# A line with both is a page header. Searched separately: one pattern joined by
# ".*" takes quadratic time on a line that repeats either word.
_PAGE_NUMBER_RE = re.compile(r"\bSEITE\s*\d", re.IGNORECASE)
_STATEMENT_WORD_RE = re.compile(r"\b(?:AUSZUG|IBAN)\b", re.IGNORECASE)


def _is_furniture(line: str) -> bool:
    return bool(
        _FURNITURE_RE.search(line)
        or (_PAGE_NUMBER_RE.search(line) and _STATEMENT_WORD_RE.search(line))
    )


def _matches_alone(pattern: re.Pattern[str], text: str) -> bool:
    """Key word at the start, followed only by what a balance line contains."""
    match = pattern.match(text)
    return match is not None and not _TAIL_TOKEN_RE.sub("", text[match.end() :])


def is_dated_balance(text: str) -> bool:
    """Is the text behind a leading date a balance or carry-over, no booking?

    A plain "Übertrag" may also be a transfer, so only a page reference
    ("Übertrag auf Blatt 2") makes it a carry-over here.
    """
    return bool(
        _matches_alone(_BALANCE_START_RE, text)
        or _matches_alone(_BARE_SALDO_RE, text)
        or (_matches_alone(_CARRY_OVER_RE, text) and _PAGE_WORD_RE.search(text))
    )


def mentions_balance(text: str) -> bool:
    return _BALANCE_WORD_RE.search(text) is not None


def ends_booking(line: str) -> bool:
    """Undated line that ends a booking: balance or page header/footer."""
    if _is_furniture(line):
        return True
    if _BALANCE_START_RE.match(line):
        return True
    # A lone "Übertrag" or "Saldo" without any figure is purpose text.
    return any(ch.isdigit() for ch in line) and (
        _matches_alone(_BARE_SALDO_RE, line) or _matches_alone(_CARRY_OVER_RE, line)
    )


# --- Purpose lines that look like a booking ----------------------------------

_TIME_RE = re.compile(r"(?:UM\s+)?\d{1,2}[.:]\d{2}(?:[.:]\d{2})?\s*UHR\b", re.I)


def starts_with_time(text: str) -> bool:
    return _TIME_RE.match(text) is not None


def looks_like_purpose(
    text: str,
    amount: re.Match[str],
    year: str | None,
    booking_text: str,
    booking_year: str | None,
) -> bool:
    """May a dated line with an amount be purpose text of the previous booking?

    Card terminals print "30.07. 17.12 UHR 32,49 EUR" below the booking. Signs
    are a date written unlike the booking dates or a time the booking itself
    does not start with. Neither is proof: the caller must not drop a line whose
    amount differs from the booking. A signed amount belongs to the amount column.
    """
    if parse_amount(amount)[1] is not None:
        return False
    return len(year or "") != len(booking_year or "") or (
        starts_with_time(text) and not starts_with_time(booking_text)
    )


# --- Opening and closing balance ---------------------------------------------

# Documented Sparkasse wording: "Kontostand am 31.07.2026, Auszug Nr. 7 1.000,00"
# opens a statement, "Kontostand am 31.08.2026 um 20:04 Uhr 990,00" closes it.
_OPENING_RE = re.compile(
    rf"KONTOSTAND AM {_DATE}, AUSZUG NR\. \d+\s+(?P<amount>{_AMOUNT})$", re.I
)
_CLOSING_RE = re.compile(
    rf"KONTOSTAND AM {_DATE} UM \d{{1,2}}:\d{{2}} UHR\s+(?P<amount>{_AMOUNT})$", re.I
)


def _balances(lines: list[str], pattern: re.Pattern[str]) -> list[float]:
    values = []
    for line in lines:
        match = pattern.match(line.strip())
        # Without spaces: AMOUNT_RE does not see the sign in "- 100,00".
        amount = (
            AMOUNT_RE.search(re.sub(r"\s", "", match.group("amount")))
            if match
            else None
        )
        if amount is not None:
            value, negative = parse_amount(amount)
            values.append(-value if negative else value)
    return values


def balance_gap(lines: list[str], amounts: list[float]) -> float | None:
    """Closing balance minus (opening balance + bookings), rounded to cents.

    ``None`` unless the text holds exactly one opening and one closing balance
    in the documented wording: any other case could raise a false alarm.
    """
    opening = _balances(lines, _OPENING_RE)
    closing = _balances(lines, _CLOSING_RE)
    if len(opening) != 1 or len(closing) != 1:
        return None
    return round(closing[0] - opening[0] - sum(amounts), 2)


# --- Page footer -------------------------------------------------------------

# Sparkasse statements hold no bookings below this height (points from the
# bottom edge), only the footer.
_FOOTER_HEIGHT = 58


def bottom_margin(page) -> set[tuple[str, int]]:  # type: ignore[no-untyped-def]
    """Lines in the bottom margin of a page with their height above its edge."""
    x0, top, x1, bottom = page.bbox
    if x0 == x1 or top == bottom:
        return set()  # Page box without an area: pdfplumber cannot crop it
    margin = page.within_bbox((x0, max(top, bottom - _FOOTER_HEIGHT), x1, bottom))
    return {
        (line["text"], round(bottom - line["top"]))
        for line in margin.extract_text_lines(return_chars=False)
    }


def drop_page_footers(
    margins: list[set[tuple[str, int]]], texts: list[list[str]]
) -> list[list[str]]:
    """Remove footers that no key word identifies ("Vorstand: …").

    Only for the Sparkasse layout, and only lines printed identically at the
    same height in the bottom margin of several pages (``bottom_margin``).
    """
    if not _balances([line for text in texts for line in text], _OPENING_RE):
        return texts
    seen = Counter(entry for margin in margins for entry in margin)
    result = []
    for text, margin in zip(texts, margins):
        footer = {
            line
            for line, height in margin
            if seen[line, height] > 1 and not AMOUNT_RE.search(line)
        }
        kept = list(text)
        while kept and kept[-1] in footer:
            kept.pop()
        result.append(kept)
    return result
