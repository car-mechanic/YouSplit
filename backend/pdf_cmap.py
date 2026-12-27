"""Read embedded encoding CMaps of PDF fonts in linear time.

The stream comes from an upload anybody can send, so its size, the number of
codes and the time to search it have to stay bounded.
"""

import re
from collections.abc import Iterator

# Real encoding CMaps are a few KB. A font has at most all 2-byte codes.
MAX_CMAP_BYTES = 256 * 1024
MAX_CMAP_CODES = 65_536
# More digits than any CID needs; keeps ``int()`` away from endless numbers.
_CID = r"(\d{1,10})"
# At most 2-byte codes, as in the codespaces of real fonts.
_CODE = r"<([0-9A-Fa-f]{2}|[0-9A-Fa-f]{4})>"
_RANGE_RE = re.compile(rf"{_CODE}\s*{_CODE}\s*{_CID}")
_CHAR_RE = re.compile(rf"{_CODE}\s*{_CID}")


class CMapTooLarge(ValueError):
    """Embedded CMap exceeds the size caps; pdfminer's empty CMap is used."""


def _sections(text: str, name: str) -> Iterator[str]:
    """Text between ``begin<name>`` and ``end<name>``.

    ``str.find`` with a moving start instead of a lazy regex: that one searches
    the rest of the text again for every ``begin`` without an ``end``.
    """
    begin, end = f"begin{name}", f"end{name}"
    position = 0
    while (start := text.find(begin, position)) != -1:
        start += len(begin)
        stop = text.find(end, start)
        if stop == -1:
            return
        yield text[start:stop]
        position = stop + len(end)


def parse_embedded_cmap(data: bytes):  # type: ignore[no-untyped-def]
    """Build a pdfminer CMap from an embedded encoding CMap stream.

    Only the ``cidrange``/``cidchar`` sections are needed to map character
    codes to CIDs; the text itself still comes from the font's ``ToUnicode``.
    Raises ``CMapTooLarge`` if the stream or the number of codes exceeds the
    caps, so a crafted range list cannot make us loop over millions of codes.
    """
    from pdfminer.cmapdb import FileCMap

    if len(data) > MAX_CMAP_BYTES:
        raise CMapTooLarge(f"CMap stream has {len(data)} bytes")
    text = data.decode("latin-1")
    cmap = FileCMap()
    codes = 0

    def count(n: int) -> None:
        nonlocal codes
        codes += n
        if codes > MAX_CMAP_CODES:
            raise CMapTooLarge(f"CMap maps more than {MAX_CMAP_CODES} codes")

    for section in _sections(text, "cidrange"):
        for match in _RANGE_RE.finditer(section):
            low, high, cid = match.groups()
            start, end = int(low, 16), int(high, 16)
            if len(high) != len(low) or end < start:
                continue
            count(end - start + 1)
            for offset in range(end - start + 1):
                code = (start + offset).to_bytes(len(low) // 2, "big")
                cmap.add_code2cid(code.decode("latin-1"), int(cid) + offset)
    for section in _sections(text, "cidchar"):
        for match in _CHAR_RE.finditer(section):
            code, cid = match.groups()
            count(1)
            cmap.add_code2cid(bytes.fromhex(code).decode("latin-1"), int(cid))
    return cmap
