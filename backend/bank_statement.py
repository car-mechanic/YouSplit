"""Kontoauszug-Parser (Epic 4.0 #3): PDF → Buchungen → Lebensmittel-Erkennung.

Bewusst **ohne** DB-/FastAPI-Bezug (nur ``pdfplumber`` fuer den PDF-Text), damit
die Logik testbar bleibt und spaeter fuer die Komplettanalyse aller Buchungen
wiederverwendbar ist (GitHub-Issue „Analyze full bank statements“).

Ansatz — **generisch fuer mehrere deutsche Banken**, kein bankspezifisches
Layout:

1. ``extract_lines``: Text je Seite zeilenweise aus dem PDF lesen.
2. ``parse_lines``: Eine Buchung beginnt mit einer Zeile, die mit einem Datum
   (``TT.MM.`` / ``TT.MM.JJ`` / ``TT.MM.JJJJ``) startet. Folgezeilen ohne Datum
   gehoeren zum Verwendungszweck. Der Betrag ist der deutsche Dezimalbetrag
   (``1.234,56``) mit Vorzeichen vorn/hinten (``-12,34`` / ``12,34-``) oder
   Soll/Haben-Kennzeichen (``S``/``H``).
3. ``classify``: Lebensmittel-Erkennung ueber (a) gelernte ``CategoryRule``-
   Stichwoerter der Liste (haben Vorrang) und (b) die Haendlerliste
   ``food_merchants.txt`` (von Hand erweiterbar, siehe Kopf der Datei).

Grenzen (generischer Parser!): Ohne Beispiel-PDF der konkreten Bank kann das
Layout im Einzelfall nicht passen — deshalb zeigt das Frontend vor dem Import
immer eine Vorschau. Gescannte (Bild-)PDFs enthalten keinen Text und werden
nicht unterstuetzt.
"""

import io
import logging
import re
import threading
import unicodedata
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

from statement_lines import (
    AMOUNT_RE,
    amount_alone,
    balance_gap,
    drop_page_footers,
    ends_booking,
    is_dated_balance,
    looks_like_purpose,
    mentions_balance,
    parse_amount,
)

logger = logging.getLogger("yousplit.bankstatement")

CATEGORY_FOOD = "Lebensmittel"

# Schutz vor riesigen/missbrauchten Uploads.
MAX_PAGES = 80

# Haendlerliste: eigene, von Hand pflegbare Textdatei neben diesem Modul. Sie wird
# bei Bedarf neu gelesen (Aenderung der Datei genuegt, kein Neustart). Format und
# Bedienung stehen im Kopf der Datei selbst.
FOOD_MERCHANTS_FILE = Path(__file__).with_name("food_merchants.txt")

# ---------------------------------------------------------------------------
# Regex-Bausteine
# ---------------------------------------------------------------------------

# Datum am Zeilenanfang: TT.MM. | TT.MM.JJ | TT.MM.JJJJ
_DATE_RE = re.compile(r"\s*(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?!\d)")

# Heading of a statement attachment (Volksbank: "Anlage 1" after the closing
# balance). It is followed by a bare document date that must not open a booking.
_ATTACHMENT_RE = re.compile(r"^ANLAGE\s+\d+$", re.IGNORECASE)
# Ohne Vorzeichen: diese Woerter deuten auf eine Gutschrift (Einnahme) hin.
_CREDIT_HINTS = (
    "GUTSCHRIFT",
    "GEHALT",
    "LOHN",
    "EINZAHLUNG",
    "ERSTATTUNG",
    "RUECKERSTATTUNG",
    "ZINSEN",
    "EINGANG",
)

_FOLD_TABLE = str.maketrans({"Ä": "AE", "Ö": "OE", "Ü": "UE", "ß": "SS"})


class StatementParseError(Exception):
    """Der Kontoauszug konnte nicht gelesen werden (nutzerverstaendliche Ursache)."""


@dataclass
class Booking:
    """Eine Buchung des Kontoauszugs. ``amount`` ist **negativ bei Ausgaben**."""

    booking_date: date | None
    description: str
    amount: float
    # Vorzeichen war im PDF nicht erkennbar (Betrag ohne +/-/S/H) → Annahme.
    sign_guessed: bool = False
    # May be a balance or purpose line; kept and reported in the warnings.
    uncertain: bool = False
    # ``description`` without the lines that may belong to the next booking
    # instead; ``None`` if there are none or the booking is uncertain anyway.
    own_description: str | None = None


@dataclass
class ParseResult:
    bookings: list[Booking]
    warnings: list[str] = field(default_factory=list)


@dataclass
class Classification:
    """Ergebnis der Kategorisierung einer Buchung."""

    category: str | None  # None = nicht erkannt
    label: str | None  # Haendler-/Stichwort-Anzeigename (Titel der Ausgabe)

    @property
    def is_food(self) -> bool:
        return self.category == CATEGORY_FOOD


# ---------------------------------------------------------------------------
# 1) PDF → Zeilen
# ---------------------------------------------------------------------------


# Pages whose share of space glyphs is below this ratio set every word as its
# own text run without a space character (comdirect "Finanzreport").
_SPACELESS_RATIO = 0.01
# Word gap that still counts as a space on such pages. pdfplumber's default of
# 3 pt swallows their ~2.8 pt word gaps ("LidlsagtDanke"); 1.5 pt still keeps
# the letters of one word together.
_SPACELESS_X_TOLERANCE = 1.5

_HEX_CODE = r"<([0-9A-Fa-f]+)>"
# Caps against hostile uploads: a real encoding CMap maps at most all 2-byte
# codes (65,536) and is a few KB in size.
_MAX_CMAP_CODES = 65_536
_MAX_CMAP_BYTES = 1_000_000

_cmap_support_lock = threading.Lock()
_cmap_support_installed = False


class _CMapTooLarge(ValueError):
    """Embedded CMap exceeds the size caps; pdfminer's empty CMap is used."""


def _parse_embedded_cmap(data: bytes):  # type: ignore[no-untyped-def]
    """Build a pdfminer CMap from an embedded encoding CMap stream.

    Only the ``cidrange``/``cidchar`` sections are needed to map character
    codes to CIDs; the text itself still comes from the font's ``ToUnicode``.
    Raises ``_CMapTooLarge`` if the stream or the number of codes exceeds the
    caps, so a crafted range list cannot make us loop over millions of codes.
    """
    from pdfminer.cmapdb import FileCMap

    if len(data) > _MAX_CMAP_BYTES:
        raise _CMapTooLarge(f"CMap stream has {len(data)} bytes")
    text = data.decode("latin-1")
    cmap = FileCMap()
    codes = 0

    def count(n: int) -> None:
        nonlocal codes
        codes += n
        if codes > _MAX_CMAP_CODES:
            raise _CMapTooLarge(f"CMap maps more than {_MAX_CMAP_CODES} codes")

    for block in re.findall(r"begincidrange(.*?)endcidrange", text, re.S):
        for low, high, cid in re.findall(
            rf"{_HEX_CODE}\s*{_HEX_CODE}\s*(\d+)", block
        ):
            width = len(low) // 2
            start, end = int(low, 16), int(high, 16)
            # At most 2-byte codes, as in the codespaces of real fonts.
            if not 1 <= width <= 2 or len(high) != len(low) or end < start:
                continue
            count(end - start + 1)
            for offset in range(end - start + 1):
                code = (start + offset).to_bytes(width, "big").decode("latin-1")
                cmap.add_code2cid(code, int(cid) + offset)
    for block in re.findall(r"begincidchar(.*?)endcidchar", text, re.S):
        for code, cid in re.findall(rf"{_HEX_CODE}\s*(\d+)", block):
            if len(code) in (2, 4):
                count(1)
                cmap.add_code2cid(bytes.fromhex(code).decode("latin-1"), int(cid))
    return cmap


def _wrap_get_cmap_from_spec(original):  # type: ignore[no-untyped-def]
    """Wrap pdfminer's ``PDFCIDFont.get_cmap_from_spec``.

    Only an empty CMap (pdfminer did not know the CMap by name) is replaced,
    and only if the font embeds a readable one. Any error in our code keeps
    pdfminer's own result instead of failing the whole PDF.
    """
    from pdfminer.cmapdb import CMap
    from pdfminer.pdftypes import PDFStream, resolve1

    def get_cmap_from_spec(self, spec, strict):  # type: ignore[no-untyped-def]
        cmap = original(self, spec, strict)
        if not isinstance(cmap, CMap) or cmap.code2cid:
            return cmap
        try:
            encoding = resolve1(spec.get("Encoding"))
            if not isinstance(encoding, PDFStream):
                return cmap
            # Check the raw size before decompressing as well.
            if len(encoding.rawdata or b"") > _MAX_CMAP_BYTES:
                raise _CMapTooLarge("raw CMap stream too large")
            embedded = _parse_embedded_cmap(encoding.get_data())
        except Exception as exc:  # noqa: BLE001 — keep pdfminer's fallback
            logger.debug("Embedded CMap not readable: %s", exc)
            return cmap
        return embedded if embedded.code2cid else cmap

    return get_cmap_from_spec


def _patch_cid_font(pdffont) -> bool:  # type: ignore[no-untyped-def]
    """Install the wrapper on ``pdffont.PDFCIDFont``; False if the hook is gone."""
    try:
        original = pdffont.PDFCIDFont.get_cmap_from_spec
        wrapped = _wrap_get_cmap_from_spec(original)
    except (ImportError, AttributeError) as exc:
        # A pdfminer update renamed the hook: only such PDFs stay unreadable.
        logger.warning("Embedded CMap support unavailable: %s", exc)
        return False
    pdffont.PDFCIDFont.get_cmap_from_spec = wrapped
    return True


def _install_embedded_cmap_support() -> None:
    """Teach pdfminer to read embedded encoding CMaps of CID fonts.

    pdfminer only knows CMaps by name. comdirect PDFs embed their own CMap
    (named "cmap"); pdfminer then falls back to an empty CMap, decodes no
    character at all and the statement looks like a scan. Patched once per
    process under a lock, because uploads are parsed in worker threads.
    """
    global _cmap_support_installed
    with _cmap_support_lock:
        if _cmap_support_installed:
            return
        _cmap_support_installed = True
        try:
            from pdfminer import pdffont
        except ImportError as exc:
            logger.warning("Embedded CMap support unavailable: %s", exc)
            return
        _patch_cid_font(pdffont)


def _page_text(page) -> str:  # type: ignore[no-untyped-def]
    """Text of one page; tighter word gaps for PDFs without space glyphs."""
    chars = page.chars
    spaces = sum(1 for char in chars if char.get("text") == " ")
    if chars and spaces < len(chars) * _SPACELESS_RATIO:
        return page.extract_text(x_tolerance=_SPACELESS_X_TOLERANCE) or ""
    return page.extract_text() or ""


def extract_lines(pdf_bytes: bytes) -> list[str]:
    """Liest den Text aller Seiten und liefert ihn zeilenweise.

    Raises:
        StatementParseError: PDF nicht lesbar, verschluesselt oder ohne Text
            (z. B. eingescannt).
    """
    # Lazy-Import: fehlt pdfplumber (z. B. Backend-Image noch nicht neu gebaut),
    # darf NUR der Kontoauszug-Import ausfallen — nicht der ganze Backend-Start.
    try:
        import pdfplumber
    except ImportError as exc:
        raise StatementParseError(
            "Die PDF-Bibliothek fehlt im Backend. Bitte einmal "
            "`docker compose up --build` ausführen."
        ) from exc

    _install_embedded_cmap_support()
    lines: list[str] = []
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise StatementParseError(
                    f"Das PDF hat zu viele Seiten (max. {MAX_PAGES})."
                )
            texts = [_page_text(page).splitlines() for page in pdf.pages]
            for text in drop_page_footers(pdf.pages, texts):
                lines.extend(text)
    except StatementParseError:
        raise
    except Exception as exc:  # noqa: BLE001 — pdfplumber/pdfminer werfen vielerlei
        logger.warning("PDF nicht lesbar: %s", exc)
        raise StatementParseError(
            "Das PDF konnte nicht gelesen werden (beschädigt oder passwortgeschützt?)."
        ) from exc

    if not any(line.strip() for line in lines):
        raise StatementParseError(
            "Im PDF wurde kein Text gefunden – vermutlich ein eingescannter "
            "Kontoauszug. Bitte das PDF direkt aus dem Online-Banking laden."
        )
    return lines


# ---------------------------------------------------------------------------
# 2) Zeilen → Buchungen
# ---------------------------------------------------------------------------


def _to_date(day: str, month: str, year: str | None, default_year: int) -> date | None:
    """Baut ein Datum; zweistellige Jahre → 20xx; fehlendes Jahr → ``default_year``."""
    if year is None:
        y = default_year
    elif len(year) == 2:
        y = 2000 + int(year)
    else:
        y = int(year)
    try:
        return date(y, int(month), int(day))
    except ValueError:
        return None


def _infer_year(lines: list[str]) -> int:
    """Haeufigstes Jahr aus vollstaendigen Datumsangaben des Dokuments (Fallback:
    laufendes Jahr). Noetig fuer Banken, die Buchungen nur als ``TT.MM.`` listen."""
    years = Counter(
        int(m.group(1))
        for line in lines
        for m in re.finditer(r"\d{1,2}\.\d{1,2}\.(20\d{2})(?!\d)", line)
    )
    if years:
        return years.most_common(1)[0][0]
    return date.today().year


def _strip_leading_dates(text: str) -> tuple[re.Match[str] | None, str]:
    """Trennt ein fuehrendes Datum (und ein direkt folgendes zweites, z. B. die
    Wertstellung) vom Rest der Zeile ab."""
    first = _DATE_RE.match(text)
    if first is None:
        return None, text
    rest = text[first.end():]
    second = _DATE_RE.match(rest)
    if second is not None:
        rest = rest[second.end():]
    return first, rest.strip()


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


@dataclass
class _Block:
    """Zwischenzustand einer Buchung waehrend des Zeilen-Scans."""

    first_date: tuple[str, str, str | None] | None
    first_text: str
    extra: list[str] = field(default_factory=list)
    # Betrag aus der ersten Zeile (falls dort vorhanden)
    amount_match: re.Match[str] | None = None
    uncertain: bool = False
    # Index in ``extra`` and amount, if the first line has none
    extra_amount: tuple[int, re.Match[str]] | None = None
    # Set if this block may be purpose text of that booking
    purpose_of: "_Block | None" = None
    # Lines of ``extra`` that were printed below such a block
    shared_lines: set[int] = field(default_factory=set)

    def add_text(self, line: str) -> None:
        """Add an undated line, also to the booking this block may belong to:
        otherwise a purchase loses the merchant printed below."""
        self.extra.append(line)
        if self.purpose_of is not None:
            self.purpose_of.shared_lines.add(len(self.purpose_of.extra))
            self.purpose_of.extra.append(line)

    def find_amount(self) -> re.Match[str] | None:
        """Amount of the booking. Once found it is final: lines added later were
        compared with it."""
        if self.amount_match is None and self.extra_amount is None:
            self.extra_amount = self._amount_in_extra()
        return self.extra_amount[1] if self.extra_amount else self.amount_match

    def _amount_in_extra(self) -> tuple[int, re.Match[str]] | None:
        """First line that is little more than an amount, else the last amount."""
        result = None
        for index, line in enumerate(self.extra):
            found = list(AMOUNT_RE.finditer(line))
            if not found:
                continue
            result = (index, found[-1])
            if len((line[: found[-1].start()] + line[found[-1].end() :]).strip()) <= 3:
                break
        return result


def parse_lines(lines: list[str]) -> ParseResult:
    """Erkennt Buchungen in den Textzeilen eines Kontoauszugs (generisch)."""
    warnings: list[str] = []
    default_year = _infer_year(lines)
    # Banken mit Betrags- UND Saldospalte: dann ist der Betrag der vorletzte.
    balance_column = any(
        re.search(r"\bBETRAG\b", line, re.IGNORECASE)
        and re.search(r"\bSALDO\b", line, re.IGNORECASE)
        for line in lines
    )

    blocks: list[_Block] = []
    current: _Block | None = None
    # Shows how this statement prints its bookings: the last certain one. An
    # uncertain block may be purpose text and would misjudge all that follow; it
    # only stands in until there is a certain one.
    reference: _Block | None = None

    previous = ""
    for index, raw in enumerate(lines):
        line = raw.strip()
        if not line:
            continue
        after_attachment = _ATTACHMENT_RE.match(previous) is not None
        previous = line

        date_match, rest = _strip_leading_dates(line)

        if date_match is not None:
            valid = _to_date(
                date_match.group(1),
                date_match.group(2),
                date_match.group(3),
                default_year,
            )
            if valid is None:
                # Sieht nur wie ein Datum aus (z. B. "99.99.") → Fliesstext
                date_match = None

        if date_match is None:
            # Folgezeile: gehoert zur offenen Buchung, ausser sie ist Seitenkopf/-fuss
            if current is None:
                continue
            if ends_booking(line):
                current = None
                continue
            current.add_text(line)
            continue

        # Dated line
        if not rest and after_attachment:
            # A bare date right under an attachment heading is the date of the
            # Volksbank closing note ("Anlage 1"), which itemises interest and
            # fees already booked as "Abschluss". Opening a booking here would
            # invent a phantom expense. Elsewhere a bare date may well start a
            # booking whose text and amount follow on the next line.
            current = None
            continue
        if is_dated_balance(rest):
            current = None  # balance/carry-over line, not a booking
            continue

        amounts = list(AMOUNT_RE.finditer(rest))
        uncertain = mentions_balance(rest)
        if not amounts and current is not None and current.amount_match is not None:
            # Older Sparkasse layout: the amount stands alone on the next line
            below = amount_alone(lines[index + 1 : index + 2])
            if below is None or below == (parse_amount(current.amount_match)[0], None):
                # E.g. ING: second line with the value date but no amount
                current.extra.append(rest)
                continue
            # Without a sign it may be purpose text, but it must not vanish.
            uncertain = uncertain or below[1] is None

        chosen: re.Match[str] | None = None
        if amounts:
            chosen = amounts[-2] if (balance_column and len(amounts) >= 2) else amounts[-1]

        purpose_of: _Block | None = None
        if (
            blocks
            and blocks[-1].find_amount() is not None
            and (reference is None or not blocks[-1].uncertain)
        ):
            reference = blocks[-1]
        if chosen is not None and reference is not None and reference.first_date:
            if looks_like_purpose(
                rest,
                chosen,
                date_match.group(3),
                reference.first_text,
                reference.first_date[2],
            ):
                booked = reference.find_amount()
                # Only a repeated amount may join the booking, any other amount
                # would vanish.
                if (
                    current is reference
                    and not current.uncertain
                    and booked is not None
                    and parse_amount(booked)[0] == parse_amount(chosen)[0]
                ):
                    current.extra.append(line)
                    continue
                uncertain = True
                purpose_of = current
            elif (
                reference.amount_match is not None
                and chosen.group("currency")
                and not reference.amount_match.group("currency")
                and parse_amount(chosen)[1] is None
            ):
                uncertain = True
                purpose_of = current
        if purpose_of is not None:
            purpose_of = purpose_of.purpose_of or purpose_of
            if purpose_of.find_amount() is None:
                # It would take over the next amount, which belongs here.
                purpose_of = None

        current = _Block(
            first_date=(
                date_match.group(1),
                date_match.group(2),
                date_match.group(3),
            ),
            first_text=rest,
            amount_match=chosen,
            uncertain=uncertain,
            purpose_of=purpose_of,
        )
        blocks.append(current)

    bookings: list[Booking] = []
    skipped_without_amount = 0
    any_guessed = False

    # Vorzeichen-Konvention des Dokuments: Zeigt das PDF Ausgaben explizit mit
    # Minus (Sparkasse: "-45,67"), aber keine explizit markierten Einnahmen
    # ("+"/"H"), dann sind Betraege OHNE Vorzeichen Gutschriften.
    explicit = [
        parse_amount(b.amount_match)[1]
        for b in blocks
        if b.amount_match is not None
    ]
    unsigned_is_credit = (True in explicit) and (False not in explicit)

    for block in blocks:
        match = block.amount_match
        description_parts: list[str] = []

        if match is not None:
            before = block.first_text[: match.start()]
            after = block.first_text[match.end():]
            description_parts.append(f"{before} {after}")
        else:
            description_parts.append(block.first_text)
            # The amount is on a following line
            match = block.find_amount()
            if match is not None and block.extra_amount is not None:
                index = block.extra_amount[0]
                extra = block.extra[index]
                block.extra[index] = extra[: match.start()] + extra[match.end():]

        if match is None:
            skipped_without_amount += 1
            continue

        own_description = None
        if block.shared_lines and not block.uncertain:
            own_lines = [
                line
                for index, line in enumerate(block.extra)
                if index not in block.shared_lines
            ]
            own_description = _normalize(" ".join(description_parts + own_lines))
        description_parts.extend(block.extra)
        description = _normalize(" ".join(description_parts))
        amount, is_expense = parse_amount(match)

        guessed = False
        if is_expense is None:
            if unsigned_is_credit:
                is_expense = False
            else:
                guessed = True
                folded = _fold(description)
                is_expense = not any(hint in folded for hint in _CREDIT_HINTS)
                any_guessed = True

        d = block.first_date
        booking_date = _to_date(d[0], d[1], d[2], default_year) if d else None
        # Jahreswechsel: Auszug Dez→Jan ohne Jahr in den Buchungen — ein Dezember-
        # Datum in einem Dokument, das ueberwiegend Januar-Buchungen hat, gehoert
        # zum Vorjahr. Wird unten nachkorrigiert.
        bookings.append(
            Booking(
                booking_date=booking_date,
                description=description,
                amount=-abs(amount) if is_expense else abs(amount),
                sign_guessed=guessed,
                uncertain=block.uncertain,
                own_description=own_description,
            )
        )

    _fix_year_wrap(bookings, lines)

    if skipped_without_amount:
        warnings.append(
            f"{skipped_without_amount} Zeile(n) mit Datum, aber ohne erkennbaren "
            "Betrag wurden übersprungen."
        )
    if any_guessed:
        warnings.append(
            "Bei manchen Buchungen war das Vorzeichen im PDF nicht erkennbar – "
            "sie wurden als Ausgabe gewertet (außer bei Wörtern wie Gutschrift/"
            "Gehalt). Bitte in der Vorschau prüfen."
        )
    warnings.extend(_uncertain_warnings(bookings))
    if bookings and balance_gap(lines, [b.amount for b in bookings]):
        warnings.append(
            "Anfangs- und Endsaldo (Kontostand) passen nicht zu den erkannten "
            "Buchungen. Vermutlich fehlt eine Buchung oder ein Betrag ist falsch. "
            "Bitte mit dem Auszug vergleichen."
        )
    if not bookings:
        warnings.append("Es wurden keine Buchungen erkannt.")
    return ParseResult(bookings=bookings, warnings=warnings)


def _uncertain_warnings(bookings: list[Booking]) -> list[str]:
    uncertain = [b for b in bookings if b.uncertain]
    if not uncertain:
        return []
    examples = ", ".join(
        (f"{b.booking_date:%d.%m.%Y} " if b.booking_date else "")
        + f"{abs(b.amount):.2f} €".replace(".", ",")
        for b in uncertain[:3]
    )
    return [
        f"{len(uncertain)} Zeile(n) sind vielleicht keine eigene Buchung, sondern "
        f"ein Saldo oder Verwendungszweck ({examples}). Bitte in der Vorschau prüfen."
    ]


def _fix_year_wrap(bookings: list[Booking], lines: list[str]) -> None:
    """Jahreswechsel-Korrektur fuer Auszuege ohne Jahr in den Buchungszeilen.

    Greift nur, wenn das Jahr aus den Kopfzeilen abgeleitet wurde und der Auszug
    Dezember- UND Januar-Buchungen enthaelt: Dezember-Buchungen liegen dann im
    Vorjahr der Januar-Buchungen.
    """
    dated = [b for b in bookings if b.booking_date is not None]
    months = {b.booking_date.month for b in dated if b.booking_date}
    if not (12 in months and 1 in months):
        return
    # Nur anfassen, wenn KEINE Zeile ein explizites Jahr in der Buchung traegt.
    explicit = any(
        re.match(r"\s*\d{1,2}\.\d{1,2}\.\d{2,4}(?!\d)", line) for line in lines
    )
    if explicit:
        return
    for booking in dated:
        d = booking.booking_date
        if d is not None and d.month == 12:
            booking.booking_date = date(d.year - 1, 12, d.day)


# ---------------------------------------------------------------------------
# 3) Kategorisierung (Lebensmittel)
# ---------------------------------------------------------------------------


def _fold(text: str) -> str:
    """Normalisiert Text fuer den Stichwort-Abgleich: GROSSBUCHSTABEN, Umlaute/ß
    aufgeloest (Ä→AE), Akzente entfernt (É→E), alle Sonderzeichen/Folgen davon
    zu einem Leerzeichen. So sind "E-Center", "E CENTER" und "e.center" gleich und
    "PayPal *LIDL SAGT DANKE" wird zu "PAYPAL LIDL SAGT DANKE"."""
    upper = text.upper().translate(_FOLD_TABLE)
    stripped = "".join(
        ch
        for ch in unicodedata.normalize("NFKD", upper)
        if not unicodedata.combining(ch)
    )
    return re.sub(r"[^A-Z0-9]+", " ", stripped).strip()


def fold_keyword(text: str) -> str:
    """Public form of ``_fold`` for rule keywords.

    Rules are matched on the folded text, so callers that store or compare
    keywords (``category_rules``) must use the very same normalization.
    """
    return _fold(text)


@dataclass(frozen=True)
class MerchantEntry:
    """Ein Eintrag der Haendlerliste (Stichwort bereits mit ``_fold`` normalisiert)."""

    keyword: str
    # True = auch als Teil eines laengeren Worts treffen ("*FLEISCHEREI" findet
    # "LANDFLEISCHEREI"); False = nur als ganzes Wort/ganze Wortfolge.
    substring: bool = False
    # True = also fits other trades ("GO ASIA" is a grocery chain and part of
    # travel agency names), so the entry yields to _AMBIGUOUS_EXCLUDE_RE.
    ambiguous: bool = False
    # Titel der Ausgabe statt des gefundenen Worts ("YAZICI EINZELHANDELS = Rewe":
    # Franchise-Maerkte stehen im Auszug unter dem Betreiber, nicht der Kette).
    display: str | None = None


def parse_merchant_lines(lines: list[str]) -> list[MerchantEntry]:
    """Liest die Zeilen der Haendlerliste (``food_merchants.txt``).

    ``#`` leitet einen Kommentar ein (auch am Zeilenende), leere Zeilen werden
    ignoriert, ein fuehrender ``*`` markiert einen Teilwort-Treffer, ein
    fuehrendes ``?`` einen mehrdeutigen Eintrag (``ambiguous``), ``= Name``
    am Ende setzt den Anzeigenamen. Doppelte Eintraege werden verworfen.
    """
    entries: list[MerchantEntry] = []
    seen: set[tuple[str, bool]] = set()
    for raw in lines:
        text = raw.split("#", 1)[0].strip()
        if not text:
            continue
        text, _, display = text.partition("=")
        text = text.strip()
        ambiguous = text.startswith("?")
        text = text.lstrip("?")
        substring = text.startswith("*")
        keyword = _fold(text.lstrip("*"))
        if not keyword or (keyword, substring) in seen:
            continue
        seen.add((keyword, substring))
        entries.append(
            MerchantEntry(
                keyword=keyword,
                substring=substring,
                ambiguous=ambiguous,
                display=display.strip() or None,
            )
        )
    return entries


# Cache je Datei: (mtime, Eintraege) — Datei wird nur neu gelesen, wenn sie
# veraendert wurde (der Upload ruft classify() je Buchung auf).
_merchant_cache: dict[str, tuple[float, list[MerchantEntry]]] = {}


def load_food_merchants(path: Path = FOOD_MERCHANTS_FILE) -> list[MerchantEntry]:
    """Haendlerliste laden (mit mtime-Cache). Fehlt die Datei, wird geloggt und
    eine leere Liste genutzt — der Import laeuft dann nur mit den CategoryRules."""
    try:
        mtime = path.stat().st_mtime
    except OSError:
        logger.warning("Haendlerliste nicht gefunden: %s", path)
        return []

    cached = _merchant_cache.get(str(path))
    if cached is not None and cached[0] == mtime:
        return cached[1]

    entries = parse_merchant_lines(path.read_text(encoding="utf-8").splitlines())
    _merchant_cache[str(path)] = (mtime, entries)
    logger.info("Haendlerliste geladen: %d Eintraege (%s)", len(entries), path.name)
    return entries


def _match(folded_text: str, entry: MerchantEntry) -> str | None:
    """Trifft der Eintrag auf den normalisierten Text? Rueckgabe: das gefundene
    Wort (bei Teilwort-Treffer das ganze umgebende Wort, z. B. "LANDFLEISCHEREI")
    bzw. das Stichwort selbst — als Basis fuer den Anzeigenamen."""
    if not entry.substring:
        if f" {entry.keyword} " in f" {folded_text} ":
            return entry.keyword
        return None
    index = folded_text.find(entry.keyword)
    if index < 0:
        return None
    start = folded_text.rfind(" ", 0, index) + 1
    end = folded_text.find(" ", index)
    return folded_text[start : end if end != -1 else len(folded_text)]


# Anzeigenamen: aus dem normalisierten Text lassen sich Umlaute nicht zurueck-
# gewinnen — die haeufigsten Faelle werden hier huebsch gemacht.
_DISPLAY_FIXES = (
    ("Baeck", "Bäck"),
    ("Getraenk", "Getränk"),
    ("Gemuese", "Gemüse"),
    ("Brueck", "Brück"),
)


def _display_name(word: str) -> str:
    title = word.title()
    for plain, pretty in _DISPLAY_FIXES:
        title = title.replace(plain, pretty)
    return title


# --- Owner-run markets (heuristic) ------------------------------------------
# Independent Edeka/Rewe merchants often appear on statements only under their
# own company ("Max Mustermann e.K.", "Mueller OHG"). A legal form alone says
# nothing about the trade, so the heuristic needs a legal form AND a grocery
# sector word. All phrases are in ``_fold`` form and match whole words only.
#
# Only sole-trader and partnership forms count (e.K., OHG, KG incl. GmbH & Co.
# KG): Edeka and Rewe hand stores to independent merchants mostly in exactly
# these forms. GmbH, UG and AG are deliberately left out. They are by far the
# most common forms of every other kind of business (doctors' practices, studios,
# service companies), so they would multiply false hits, while the few grocery
# companies using them (e.g. Simmel AG) are named in ``food_merchants.txt``.
_LEGAL_FORMS = ("GMBH CO KG", "E KFM", "E KFR", "E K", "OHG", "KG")
# Sector words that identify a grocery store on their own. A bare "CENTER" is
# not one of them: dentists, rehab, copy shops and studios all call themselves
# "Center", so only the grocery formats "E Center"/"Frische Center" remain.
_SECTOR_WORDS = (
    "FRISCHE CENTER",
    "E CENTER",
    "AKTIV MARKT",
    "FRISCHEMARKT",
    "SUPERMARKT",
    "LEBENSMITTEL",
    "FEINKOST",
)
# A bare "MARKT" is just as ambiguous ("Ford Markt KG", "Kiosk Markt OHG"); it
# only counts when one of these grocery hints directly precedes it ("SB Markt",
# "Nah-Markt"). A hint elsewhere in the text ("SB Waschanlage ... Markt") says
# nothing about the trade.
_WEAK_SECTOR_WORD = "MARKT"
_FOOD_HINTS = ("EDEKA", "REWE", "LEBENSMITTEL", "FRISCH", "NAH", "AKTIV", "SB")
_WEAK_SECTOR_PHRASES = tuple(f"{hint} {_WEAK_SECTOR_WORD}" for hint in _FOOD_HINTS)
# Words that describe the trade, not the owner. Walking back from the legal
# form stops at them so "Kiosk Markt OHG" does not become the title "Kiosk Markt".
_SECTOR_STOP_WORDS = frozenset(
    word
    for phrase in (*_SECTOR_WORDS, _WEAK_SECTOR_WORD, *_FOOD_HINTS)
    for word in phrase.split()
)
# "MARKT"/"CENTER" are also used by DIY, electronics, furniture, car and other
# non-food businesses. These stems match anywhere in a word (compounds like
# "HAGEBAUMARKT"), so they must be long and distinctive.
_NON_FOOD_STEMS = (
    "BAUMARKT",
    "BAUSTOFF",
    "BAUZENTRUM",
    "HEIMWERK",
    "GARTENCENTER",
    "GARTENMARKT",
    "MEDIAMARKT",
    "WERKZEUG",
    "TANKSTELLE",
    "AUTOHAUS",
    "AUTOREIFEN",
    "AUTOTEILE",
    # Car washes. Not a bare "WASCH" prefix: family names like "Waschke".
    "WASCHSTRASSE",
    "WASCHANLAGE",
    "WASCHPARK",
    "WASCHCENTER",
    "WASCHSALON",
    "SANITAET",
    "TIERBEDARF",
    "TIERMARKT",
    "ZOOFACH",
    "SPIELWAREN",
    "SPIELZEUG",
    "MOBILFUNK",
    "BUEROBEDARF",
    "HAUSVERWALTUNG",
    "REISEBUERO",
    "FLORISTIK",
    # Eating out is not a grocery purchase.
    "RESTAURANT",
    "GASTSTAETTE",
    "PIZZERIA",
)
# Mid-length stems only match at the start of a word ("ELEKTROMARKT"), not
# inside one, so they do not hit unrelated names.
_NON_FOOD_PREFIXES = (
    "ELEKTRO",
    "MOEBEL",
    "KUECHEN",
    "TEPPICH",
    "FLIESEN",
    "TAPETEN",
    "APOTHEKE",
    "TEXTIL",
    "FAHRRAD",
    "ZWEIRAD",
    "FITNESS",
    "COMPUTER",
    "JUWELIER",
    "PARFUEM",
    "CAMPING",
    "FERNSEH",
    "KIOSK",
    # Fuel stations ("Tankcenter", "Tankstation"); no common family name starts
    # with "Tank".
    "TANK",
)
# Short stems are also the start of place and family names ("GREIFENBERG",
# "BLUMENTHAL", "SCHUHMACHER"). They only count as a whole word or followed by
# a typical shop suffix ("BLUMENLADEN", "REIFENSERVICE", "OPTIKER").
_NON_FOOD_SHORT_STEMS = (
    "REIFEN",
    "BLUMEN",
    "BETTEN",
    "OPTIK",
    "SCHUH",
    "FARBEN",
    "TABAK",
    "HANDY",
)
_SHOP_SUFFIXES = frozenset(
    {
        "", "E", "ER", "HAUS", "LADEN", "MARKT", "CENTER", "SHOP", "WELT",
        "STUDIO", "HANDEL", "GESCHAEFT", "ZENTRUM", "SERVICE", "DIENST",
        "BEDARF", "MODE", "WAREN", "STUBE", "BOERSE", "LAGER", "OUTLET",
    }
)
# Short brand names and generic words: whole words only.
_NON_FOOD_WORDS = (
    "MEDIA MARKT",
    "SATURN",
    "EXPERT",
    "EURONICS",
    "OBI",
    "HORNBACH",
    "BAUHAUS",
    "TOOM",
    "HAGEBAU",
    "IKEA",
    "POCO",
    "ROLLER",
    "XXXLUTZ",
    "FRESSNAPF",
    "FUTTERHAUS",
    "SHELL",
    "ARAL",
    "ESSO",
    "JET",
    "AGIP",
    "AUTO",
    "KFZ",
    "MODE",
    "SPORT",
    "ZOO",
    "HOTEL",
    "DIGITAL",
    "REISEN",
    "MIETE",
)
# Other trades that share a name with an ambiguous ("?") merchant entry. Not the
# lists above: a market keeps its name next to "Am Zoo" or "Am Hotel".
_AMBIGUOUS_EXCLUDE_RE = re.compile(r"\bREISEN\b|REISEBUERO|MIETE|HAUSVERWALTUNG")
# Booking prefixes that precede the merchant name; they must not end up in
# the expense title.
_LABEL_NOISE = frozenset(
    {
        "KARTENZAHLUNG", "LASTSCHRIFT", "BASISLASTSCHRIFT", "FOLGELASTSCHRIFT",
        "ERSTLASTSCHRIFT", "UEBERWEISUNG", "DAUERAUFTRAG", "SEPA", "PAYPAL",
        "GIROCARD", "DEBITK", "DEBIT", "VISA", "MASTERCARD", "MAESTRO", "EC",
        "KARTE", "ZAHLUNG", "KAUF", "EINKAUF", "UMSATZ", "POS", "ELV", "OLV",
        "APPLE", "GOOGLE", "PAY", "KONTAKTLOS", "NR", "VOM", "UHR", "EUR",
    }
)
_OWNER_LABEL_MAX_WORDS = 3


def _has_phrase(folded_text: str, phrases: tuple[str, ...]) -> str | None:
    """First phrase that occurs as whole word(s) in the folded text."""
    padded = f" {folded_text} "
    return next((p for p in phrases if f" {p} " in padded), None)


def _is_non_food(folded: str) -> bool:
    """True if the booking names a non-food trade (DIY, car, florist, ...)."""
    words = folded.split()
    return (
        any(stem in folded for stem in _NON_FOOD_STEMS)
        or any(w.startswith(_NON_FOOD_PREFIXES) for w in words)
        or any(
            w.startswith(stem) and w[len(stem) :] in _SHOP_SUFFIXES
            for w in words
            for stem in _NON_FOOD_SHORT_STEMS
        )
        or _has_phrase(folded, _NON_FOOD_WORDS) is not None
    )


def _owner_market_label(folded: str) -> str | None:
    """Heuristic for owner-run grocery markets; returns the expense title or
    ``None``. Only called when neither a user rule nor the merchant list hit."""
    legal_form = _has_phrase(folded, _LEGAL_FORMS)
    if legal_form is None:
        return None
    has_sector = (
        _has_phrase(folded, _SECTOR_WORDS) is not None
        or _has_phrase(folded, _WEAK_SECTOR_PHRASES) is not None
    )
    if not has_sector or _is_non_food(folded):
        return None

    # The merchant name is what directly precedes the legal form ("Max
    # Mustermann e.K."); walk back until a booking prefix, a number or a
    # sector word.
    words = folded.split()
    form_words = legal_form.split()
    start = next(
        i
        for i in range(len(words))
        if words[i : i + len(form_words)] == form_words
    )
    name: list[str] = []
    for word in reversed(words[:start]):
        if (
            word in _LABEL_NOISE
            or word in _SECTOR_STOP_WORDS
            or any(ch.isdigit() for ch in word)
        ):
            break
        name.insert(0, word)
        if len(name) == _OWNER_LABEL_MAX_WORDS:
            break
    if not name:
        # Without an owner name ("SB Markt e.K.") the booking is too vague to
        # file automatically; fail closed and let the user add a rule.
        return None
    label = _display_name(" ".join(name))
    logger.debug("Owner-market heuristic matched: %r", label)
    return label


@dataclass(frozen=True)
class PreparedRules:
    """Rule pairs with the keyword already folded (see ``prepare_rules``)."""

    entries: tuple[tuple[str, str], ...]


def prepare_rules(rules: list[tuple[str, str]] | None) -> PreparedRules:
    """Fold the rule keywords once for many ``classify`` calls.

    A preview classifies every booking against every rule; folding the
    keywords per booking would repeat the same work bookings x rules times.
    Keywords that fold to nothing could never match and are dropped.
    """
    entries = []
    for keyword, category in rules or []:
        normalized = _fold(keyword)
        if normalized:
            entries.append((normalized, category))
    return PreparedRules(entries=tuple(entries))


def classify(
    description: str,
    rules: PreparedRules | list[tuple[str, str]] | None = None,
) -> Classification:
    """Assign a category to a booking.

    ``rules`` are the list's learned ``CategoryRule`` pairs ``(keyword,
    category)``. They take **precedence** over ``food_merchants.txt`` so a user
    can deliberately file e.g. "REWE" elsewhere; among several hits the longest
    keyword wins. The owner-market heuristic (legal form + grocery sector word,
    see ``_owner_market_label``) is the last resort because it is the least
    certain. No hit: ``category=None``.

    Callers classifying many bookings should pass ``prepare_rules(...)`` so
    the keywords are folded once instead of per booking.
    """
    folded = _fold(description)
    prepared = rules if isinstance(rules, PreparedRules) else prepare_rules(rules)

    best_rule: tuple[str, str] | None = None
    for normalized, category in prepared.entries:
        if f" {normalized} " in f" {folded} ":
            if best_rule is None or len(normalized) > len(best_rule[0]):
                best_rule = (normalized, category)
    if best_rule is not None:
        return Classification(
            category=best_rule[1], label=_display_name(best_rule[0])
        )

    best: tuple[int, str] | None = None
    other_trade = _AMBIGUOUS_EXCLUDE_RE.search(folded) is not None
    for entry in load_food_merchants():
        if entry.ambiguous and other_trade:
            continue
        word = _match(folded, entry)
        if word is not None and (best is None or len(entry.keyword) > best[0]):
            best = (len(entry.keyword), entry.display or _display_name(word))
    if best is not None:
        return Classification(category=CATEGORY_FOOD, label=best[1])

    owner_label = _owner_market_label(folded)
    if owner_label is not None:
        return Classification(category=CATEGORY_FOOD, label=owner_label)
    return Classification(category=None, label=None)


# ---------------------------------------------------------------------------
# Komfort-Einstieg
# ---------------------------------------------------------------------------


def parse_statement(pdf_bytes: bytes) -> ParseResult:
    """PDF-Bytes → erkannte Buchungen (+ Warnungen)."""
    return parse_lines(extract_lines(pdf_bytes))
