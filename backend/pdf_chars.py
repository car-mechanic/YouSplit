"""Faster character conversion for pdfplumber, used inside ``pdf_worker``.

pdfplumber turns every character of a page into a dict with about 25 values
(colours, font, matrix, …), each looked up in a generic way. That was more than
half of the time for a statement. Reading text needs only the values below.
"""

from typing import Any


def install_fast_chars() -> None:
    """Change pdfplumber for the whole process (like ``install_limits``)."""
    from pdfminer.layout import LTChar
    from pdfplumber.page import Page

    original = Page.process_object

    def process_object(self: Any, obj: Any) -> dict[str, Any]:
        if type(obj) is not LTChar:
            return original(self, obj)
        # Same formulas as in pdfplumber, including the page box offset
        left, offset = self.mediabox[:2]
        top = (self.height - obj.y1) + offset
        return {
            "object_type": "char",
            "text": obj.get_text(),
            "x0": obj.x0 + left,
            "x1": obj.x1 + left,
            "top": top,
            "bottom": (self.height - obj.y0) + offset,
            "doctop": self.initial_doctop + top,
            "height": obj.height,
            "size": obj.size,
            "upright": obj.upright,
        }

    Page.process_object = process_object
