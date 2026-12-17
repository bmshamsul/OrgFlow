"""A minimal PDF 1.4 writer for simple documents (payslips): A4 pages, the standard Helvetica fonts
(no embedded fonts), WinAnsi text, straight lines and rectangles. Standard library only (DR-17).

Text is encoded as Windows-1252; a character outside it is written as ``?``. Every string is
escaped (backslash, parentheses and non-printable bytes), so user text can never break out of a
string object. The output is plain, uncompressed and deterministic for the same input.
"""

import dataclasses
import datetime as dt
from collections.abc import Callable, Sequence

A4 = (595.28, 841.89)

# Advance widths (1/1000 em) of ASCII 32..126 for Helvetica and Helvetica-Bold (Adobe AFM).
_REGULAR = (
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
)  # fmt: skip
_BOLD = (
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
)  # fmt: skip
_OTHER = 556


def encode(text: str) -> bytes:
    """The WinAnsi bytes of ``text`` (unrepresentable characters become ``?``)."""
    return text.replace("\r", " ").replace("\n", " ").encode("cp1252", errors="replace")


def escape(data: bytes) -> bytes:
    """A PDF literal string body: ``\\``, ``(``, ``)`` and bytes outside printable ASCII escaped."""
    out = bytearray()
    for byte in data:
        if byte in (0x5C, 0x28, 0x29):
            out += b"\\" + bytes([byte])
        elif 0x20 <= byte <= 0x7E:
            out.append(byte)
        else:
            out += b"\\%03o" % byte
    return bytes(out)


def text_width(text: str, size: float, *, bold: bool = False) -> float:
    table = _BOLD if bold else _REGULAR
    total = 0
    for byte in encode(text):
        total += table[byte - 32] if 32 <= byte <= 126 else _OTHER
    return total * size / 1000


def _num(value: float) -> bytes:
    return f"{value:.2f}".encode("ascii")


def wrap_text(text: str, width: float, size: float, *, bold: bool = False) -> list[str]:
    """``text`` broken into lines no wider than ``width`` points. Paragraph breaks (newlines) are
    kept, words are never split unless one alone is wider than a line, and the result always has at
    least one line (empty for empty text)."""
    lines: list[str] = []
    for paragraph in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        current = ""
        for word in paragraph.split():
            while text_width(word, size, bold=bold) > width:
                # A word wider than the line: cut it where it stops fitting.
                if current:
                    lines.append(current)
                    current = ""
                cut = len(word)
                while cut > 1 and text_width(word[:cut], size, bold=bold) > width:
                    cut -= 1
                lines.append(word[:cut])
                word = word[cut:]
            candidate = f"{current} {word}" if current else word
            if current and text_width(candidate, size, bold=bold) > width:
                lines.append(current)
                current = word
            else:
                current = candidate
        lines.append(current)
    return lines or [""]


class Page:
    def __init__(self, width: float, height: float) -> None:
        self.width = width
        self.height = height
        self._ops: list[bytes] = []

    def text(
        self,
        x: float,
        y: float,
        text: str,
        *,
        size: float = 10,
        bold: bool = False,
        align: str = "left",
    ) -> None:
        """Write ``text`` with its baseline at ``y``; ``x`` is its left, right or centre point."""
        width = text_width(text, size, bold=bold)
        if align == "right":
            x -= width
        elif align == "center":
            x -= width / 2
        font = b"/F2" if bold else b"/F1"
        self._ops.append(
            b"BT "
            + font
            + b" "
            + _num(size)
            + b" Tf "
            + _num(x)
            + b" "
            + _num(y)
            + b" Td ("
            + escape(encode(text))
            + b") Tj ET"
        )

    def line(
        self, x1: float, y1: float, x2: float, y2: float, *, width: float = 0.5, gray: float = 0
    ) -> None:
        self._ops.append(
            _num(gray)
            + b" G "
            + _num(width)
            + b" w "
            + _num(x1)
            + b" "
            + _num(y1)
            + b" m "
            + _num(x2)
            + b" "
            + _num(y2)
            + b" l S"
        )

    def rect(
        self,
        x: float,
        y: float,
        width: float,
        height: float,
        *,
        fill: float | None = None,
        stroke: bool = True,
    ) -> None:
        paint = {(True, True): b"B", (True, False): b"f", (False, True): b"S"}.get(
            (fill is not None, stroke), b"n"
        )
        fill_op = _num(fill) + b" g " if fill is not None else b""
        self._ops.append(
            fill_op
            + _num(x)
            + b" "
            + _num(y)
            + b" "
            + _num(width)
            + b" "
            + _num(height)
            + b" re "
            + paint
        )

    def content(self) -> bytes:
        return b"\n".join(self._ops) + b"\n"


class Pdf:
    def __init__(
        self,
        title: str,
        *,
        author: str = "OrgFlow",
        created: dt.datetime | None = None,
        size: tuple[float, float] = A4,
    ) -> None:
        self.title = title
        self.author = author
        self.created = created
        self.size = size
        self.pages: list[Page] = []

    def new_page(self) -> Page:
        page = Page(*self.size)
        self.pages.append(page)
        return page

    def render(self) -> bytes:
        if not self.pages:
            self.new_page()
        # Objects: 1 catalog, 2 page tree, 3 and 4 fonts, 5 info; then a page and content pair each.
        objects: dict[int, bytes] = {}
        first_page = 6
        kids = b" ".join(b"%d 0 R" % (first_page + 2 * i) for i in range(len(self.pages)))
        objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
        objects[2] = b"<< /Type /Pages /Kids [" + kids + b"] /Count %d >>" % len(self.pages)
        for number, name in ((3, b"Helvetica"), (4, b"Helvetica-Bold")):
            objects[number] = (
                b"<< /Type /Font /Subtype /Type1 /BaseFont /"
                + name
                + b" /Encoding /WinAnsiEncoding >>"
            )
        info = (
            b"<< /Title ("
            + escape(encode(self.title))
            + b") /Author ("
            + escape(encode(self.author))
            + b") /Producer (OrgFlow)"
        )
        if self.created is not None:
            stamp = self.created.astimezone(dt.UTC).strftime("D:%Y%m%d%H%M%SZ")
            info += b" /CreationDate (" + stamp.encode("ascii") + b")"
        objects[5] = info + b" >>"
        for index, page in enumerate(self.pages):
            number = first_page + 2 * index
            body = page.content()
            objects[number] = (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "
                + _num(page.width)
                + b" "
                + _num(page.height)
                + b"] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents %d 0 R >>"
                % (number + 1)
            )
            objects[number + 1] = b"<< /Length %d >>\nstream\n" % len(body) + body + b"endstream"
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: dict[int, int] = {}
        for number in sorted(objects):
            offsets[number] = len(out)
            out += b"%d 0 obj\n" % number + objects[number] + b"\nendobj\n"
        xref = len(out)
        count = max(objects) + 1
        out += b"xref\n0 %d\n" % count + b"0000000000 65535 f \n"
        for number in range(1, count):
            out += b"%010d 00000 n \n" % offsets[number]
        out += b"trailer\n<< /Size %d /Root 1 0 R /Info 5 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
            count,
            xref,
        )
        return bytes(out)


@dataclasses.dataclass(frozen=True)
class Column:
    title: str
    width: float
    align: str = "left"  # left | right | center


class Flow:
    """Lays text and tables top to bottom over as many pages as needed. ``on_new_page`` draws what
    repeats on every page after the first (the first page is drawn by the caller). Table headers
    repeat after a page break and a row is never split across pages."""

    def __init__(
        self,
        pdf: Pdf,
        *,
        margin: float = 40,
        top: float = 40,
        bottom: float = 50,
        on_new_page: Callable[["Flow"], None] | None = None,
    ) -> None:
        self.pdf, self.margin, self.top, self.bottom = pdf, margin, top, bottom
        self.on_new_page = on_new_page
        self.page = pdf.new_page()
        self.y = self.page.height - top

    @property
    def width(self) -> float:
        return self.page.width - 2 * self.margin

    @property
    def right(self) -> float:
        return self.page.width - self.margin

    def ensure(self, height: float) -> bool:
        """Start a new page when ``height`` does not fit; returns whether it did."""
        if self.y - height >= self.bottom:
            return False
        self.page = self.pdf.new_page()
        self.y = self.page.height - self.top
        if self.on_new_page is not None:
            self.on_new_page(self)
        return True

    def space(self, points: float) -> None:
        self.y -= points

    def paragraph(
        self,
        text: str,
        *,
        size: float = 10,
        bold: bool = False,
        width: float | None = None,
        x: float | None = None,
        align: str = "left",
    ) -> None:
        left = self.margin if x is None else x
        box = self.width if width is None else width
        leading = size * 1.3
        for line in wrap_text(text, box, size, bold=bold):
            self.ensure(leading)
            self.y -= leading
            anchor = {"left": left, "right": left + box, "center": left + box / 2}[align]
            self.page.text(anchor, self.y + size * 0.25, line, size=size, bold=bold, align=align)

    def table(
        self, columns: Sequence[Column], rows: Sequence[Sequence[str]], *, size: float = 9
    ) -> None:
        pad = 3.0
        leading = size * 1.3

        def header() -> None:
            self.ensure(leading + 2 * pad)
            top = self.y
            self.page.rect(
                self.margin,
                top - leading - 2 * pad,
                self.width,
                leading + 2 * pad,
                fill=0.92,
                stroke=False,
            )
            x = self.margin
            for col in columns:
                self._cell(x, top - pad, col, col.title, size, bold=True, lines=None)
                x += col.width
            self.y = top - leading - 2 * pad

        header()
        for row in rows:
            wrapped = [
                wrap_text(str(cell), col.width - 2 * pad, size)
                for col, cell in zip(columns, row, strict=True)
            ]
            height = max(len(w) for w in wrapped) * leading + 2 * pad
            if self.ensure(height):
                header()
            top, x = self.y, self.margin
            for col, lines in zip(columns, wrapped, strict=True):
                self._cell(x, top - pad, col, "", size, bold=False, lines=lines)
                x += col.width
            self.y = top - height
            self.page.line(self.margin, self.y, self.right, self.y, width=0.3, gray=0.75)

    def _cell(
        self,
        x: float,
        top: float,
        col: Column,
        title: str,
        size: float,
        *,
        bold: bool,
        lines: list[str] | None,
    ) -> None:
        pad = 3.0
        leading = size * 1.3
        for n, line in enumerate(lines if lines is not None else [title]):
            baseline = top - (n + 1) * leading + size * 0.3
            anchor = {"left": x + pad, "right": x + col.width - pad, "center": x + col.width / 2}[
                col.align
            ]
            self.page.text(anchor, baseline, line, size=size, bold=bold, align=col.align)

    def finish(self, footer: str = "") -> None:
        """Write the footer and "Page n of m" on every page."""
        count = len(self.pdf.pages)
        for number, page in enumerate(self.pdf.pages, 1):
            if footer:
                page.text(self.margin, 28, footer, size=8)
            page.text(
                page.width - self.margin, 28, f"Page {number} of {count}", size=8, align="right"
            )
