"""A PDF 1.4 writer for business documents. Standard library only (DR-17: no new dependency).

What it does: A4 or Letter pages with configurable margins, the Standard-14 fonts Helvetica,
Times-Roman and Courier with their bold variants (no embedded fonts, WinAnsi text), RGB colours,
straight lines and rectangles, JPEG and PNG pictures (alpha as a soft mask), rotated and
transparent text and pictures for watermarks, and "Page n of m" footers (two passes).

Text is encoded as Windows-1252; a character outside it is written as ``?``. Every string is
escaped (backslash, parentheses and non-printable bytes), so user text can never break out of a
string object. The output is uncompressed except for pictures and is deterministic for the same
input.
"""

import dataclasses
import datetime as dt
import struct
import zlib
from collections.abc import Callable, Sequence
from functools import lru_cache
from typing import Any

A4 = (595.28, 841.89)
LETTER = (612.0, 792.0)
MM = 72 / 25.4  # points per millimetre

Color = float | tuple[float, float, float]

FAMILIES = ("helvetica", "times", "courier")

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

# Times-Roman and Times-Bold (Adobe AFM), ASCII 32..126.
_TIMES = (
    250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
    921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
    556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
    333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
)  # fmt: skip
_TIMES_BOLD = (
    250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
    930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
    611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
    333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
    556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
)  # fmt: skip
# Widths of the two Courier faces: monospaced, 600 for every character.
_COURIER_WIDTH = 600

# family -> (regular table or None for monospaced, bold table, width of a character outside ASCII)
_WIDTHS: dict[str, tuple[Any, Any, int]] = {
    "helvetica": (_REGULAR, _BOLD, 556),
    "times": (_TIMES, _TIMES_BOLD, 500),
    "courier": (None, None, _COURIER_WIDTH),
}
_BASE_FONTS = {
    ("helvetica", False): "Helvetica",
    ("helvetica", True): "Helvetica-Bold",
    ("times", False): "Times-Roman",
    ("times", True): "Times-Bold",
    ("courier", False): "Courier",
    ("courier", True): "Courier-Bold",
}
# Resource names. F1 and F2 (Helvetica) are always present, as in the first version of the writer.
_FONT_NAMES = {
    ("helvetica", False): "F1",
    ("helvetica", True): "F2",
    ("times", False): "F3",
    ("times", True): "F4",
    ("courier", False): "F5",
    ("courier", True): "F6",
}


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


def text_width(text: str, size: float, *, bold: bool = False, family: str = "helvetica") -> float:
    regular, strong, other = _WIDTHS.get(family, _WIDTHS["helvetica"])
    table = strong if bold else regular
    total = 0
    for byte in encode(text):
        if table is None:
            total += _COURIER_WIDTH
        else:
            total += table[byte - 32] if 32 <= byte <= 126 else other
    return total * size / 1000


def _num(value: float) -> bytes:
    return f"{value:.2f}".encode("ascii")


def _fill_op(color: Color) -> bytes:
    if isinstance(color, tuple):
        return b" ".join(_num(c) for c in color) + b" rg"
    return _num(color) + b" g"


def _stroke_op(color: Color) -> bytes:
    if isinstance(color, tuple):
        return b" ".join(_num(c) for c in color) + b" RG"
    return _num(color) + b" G"


def hex_to_rgb(value: str) -> tuple[float, float, float]:
    """``#RRGGBB`` as three floats between 0 and 1."""
    text = value.lstrip("#")
    return (int(text[0:2], 16) / 255, int(text[2:4], 16) / 255, int(text[4:6], 16) / 255)


def tint(color: tuple[float, float, float], amount: float) -> tuple[float, float, float]:
    """``color`` mixed with white: ``amount`` 0 is the colour, 1 is white."""
    return (
        color[0] + (1 - color[0]) * amount,
        color[1] + (1 - color[1]) * amount,
        color[2] + (1 - color[2]) * amount,
    )


def wrap_text(
    text: str, width: float, size: float, *, bold: bool = False, family: str = "helvetica"
) -> list[str]:
    """``text`` broken into lines no wider than ``width`` points. Paragraph breaks (newlines) are
    kept, words are never split unless one alone is wider than a line, and the result always has at
    least one line (empty for empty text)."""

    def wide(value: str) -> float:
        return text_width(value, size, bold=bold, family=family)

    lines: list[str] = []
    for paragraph in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        current = ""
        for word in paragraph.split():
            while wide(word) > width:
                # A word wider than the line: cut it where it stops fitting.
                if current:
                    lines.append(current)
                    current = ""
                cut = len(word)
                while cut > 1 and wide(word[:cut]) > width:
                    cut -= 1
                lines.append(word[:cut])
                word = word[cut:]
            candidate = f"{current} {word}" if current else word
            if current and wide(candidate) > width:
                lines.append(current)
                current = word
            else:
                current = candidate
        lines.append(current)
    return lines or [""]


# --- pictures -------------------------------------------------------------------------------------


class ImageError(ValueError):
    """The picture cannot be embedded (unsupported type or variant, or damaged)."""


@dataclasses.dataclass(frozen=True)
class Image:
    """A picture ready to embed: the stream bytes and dictionary entries of its XObject, plus an
    optional soft mask (the alpha channel) with the same shape."""

    width: int
    height: int
    colorspace: str  # DeviceGray | DeviceRGB
    filter: str  # DCTDecode | FlateDecode
    data: bytes
    decode_parms: str = ""
    mask: bytes | None = None  # Flate-compressed 8-bit alpha, same width and height

    @property
    def key(self) -> tuple[Any, ...]:
        return (self.width, self.height, self.colorspace, self.filter, self.data, self.mask)


MAX_PIXELS = 4_000_000


def _jpeg(data: bytes) -> Image:
    if not data.startswith(b"\xff\xd8"):
        raise ImageError("Not a JPEG picture.")
    pos = 2
    while pos + 4 <= len(data):
        if data[pos] != 0xFF:
            pos += 1
            continue
        marker = data[pos + 1]
        if marker == 0xFF:
            pos += 1
            continue
        if marker in (0x01, *range(0xD0, 0xD9)):
            pos += 2
            continue
        (length,) = struct.unpack(">H", data[pos + 2 : pos + 4])
        if marker in (0xC0, 0xC1, 0xC2):
            if length < 8:
                break
            _precision, height, width, comps = struct.unpack(">BHHB", data[pos + 4 : pos + 10])
            if _precision != 8:
                raise ImageError("Only 8-bit JPEG pictures are supported.")
            if comps not in (1, 3):
                raise ImageError("Only grey and RGB JPEG pictures are supported.")
            if not width or not height or width * height > MAX_PIXELS:
                raise ImageError("The picture is too large.")
            return Image(
                width, height, "DeviceGray" if comps == 1 else "DeviceRGB", "DCTDecode", data
            )
        pos += 2 + length
    raise ImageError("The JPEG picture is damaged.")


def _unfilter(raw: bytes, width: int, height: int, bpp: int) -> bytes:
    stride = width * bpp
    if len(raw) < height * (stride + 1):
        raise ImageError("The PNG picture is damaged.")
    out = bytearray(height * stride)
    previous = bytearray(stride)
    pos = 0
    for row in range(height):
        kind = raw[pos]
        line = bytearray(raw[pos + 1 : pos + 1 + stride])
        pos += 1 + stride
        if kind == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif kind == 2:
            line = bytearray((a + b) & 255 for a, b in zip(line, previous, strict=True))
        elif kind == 3:
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((left + previous[i]) >> 1)) & 255
        elif kind == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = previous[i]
                c = previous[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[i] = (line[i] + pred) & 255
        elif kind != 0:
            raise ImageError("The PNG picture is damaged.")
        out[row * stride : (row + 1) * stride] = line
        previous = line
    return bytes(out)


def _png(data: bytes) -> Image:
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ImageError("Not a PNG picture.")
    pos = 8
    header: tuple[int, ...] | None = None
    idat = bytearray()
    while pos + 8 <= len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        kind = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        if len(body) != length:
            raise ImageError("The PNG picture is damaged.")
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat += body
        elif kind == b"IEND":
            break
        pos += 12 + length
    if header is None or not idat:
        raise ImageError("The PNG picture is damaged.")
    width, height, depth, ctype, _comp, _filter, interlace = header
    if depth != 8 or ctype not in (0, 2, 4, 6):
        raise ImageError("Only 8-bit grey, RGB and RGBA PNG pictures are supported.")
    if interlace:
        raise ImageError("Interlaced PNG pictures are not supported.")
    if not width or not height or width * height > MAX_PIXELS:
        raise ImageError("The picture is too large.")
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[ctype]
    space = "DeviceGray" if ctype in (0, 4) else "DeviceRGB"
    if ctype in (0, 2):
        # No alpha: the compressed data goes in as it is and the reader undoes the PNG filters.
        parms = f"/Predictor 15 /Colors {channels} /BitsPerComponent 8 /Columns {width}"
        zlib.decompress(bytes(idat))  # must be valid
        return Image(width, height, space, "FlateDecode", bytes(idat), parms)
    try:
        raw = zlib.decompress(bytes(idat))
    except zlib.error:
        raise ImageError("The PNG picture is damaged.") from None
    pixels = _unfilter(raw, width, height, channels)
    color_channels = channels - 1
    rows = [pixels[r * width * channels : (r + 1) * width * channels] for r in range(height)]
    color = bytearray()
    alpha = bytearray()
    for row in rows:
        alpha += row[color_channels::channels]
        if color_channels == 1:
            color += row[0::channels]
        else:
            triple = bytearray(width * 3)
            triple[0::3] = row[0::4]
            triple[1::3] = row[1::4]
            triple[2::3] = row[2::4]
            color += triple
    return Image(
        width,
        height,
        space,
        "FlateDecode",
        zlib.compress(bytes(color), 6),
        mask=zlib.compress(bytes(alpha), 6),
    )


@lru_cache(maxsize=16)
def parse_image(data: bytes) -> Image:
    """The picture in ``data`` (JPEG or PNG) prepared for embedding; ``ImageError`` when it cannot
    be used. Results are cached by content because decoding a large PNG is slow."""
    if data.startswith(b"\xff\xd8"):
        return _jpeg(data)
    if data.startswith(b"\x89PNG"):
        return _png(data)
    raise ImageError("Only PNG and JPEG pictures can be used.")


# --- pages ----------------------------------------------------------------------------------------


class Page:
    def __init__(self, width: float, height: float, pdf: "Pdf | None" = None) -> None:
        self.width = width
        self.height = height
        self._pdf = pdf
        self._ops: list[bytes] = []
        self._behind: list[bytes] = []
        self.fonts: set[str] = set()
        self.states: set[str] = set()
        self.images: set[str] = set()

    @property
    def family(self) -> str:
        return self._pdf.family if self._pdf is not None else "helvetica"

    def _font(self, bold: bool, family: str | None) -> tuple[str, str]:
        used = family or self.family
        name = _FONT_NAMES[(used, bold)]
        self.fonts.add(name)
        return used, name

    def _emit(self, op: bytes, behind: bool) -> None:
        (self._behind if behind else self._ops).append(op)

    def text(
        self,
        x: float,
        y: float,
        text: str,
        *,
        size: float = 10,
        bold: bool = False,
        align: str = "left",
        family: str | None = None,
        color: Color | None = None,
        angle: float = 0,
        opacity: float | None = None,
        behind: bool = False,
    ) -> None:
        """Write ``text`` with its baseline at ``y``; ``x`` is its left, right or centre point.
        With ``angle`` (degrees, counter-clockwise) the text turns about ``(x, y)``; with
        ``opacity`` it is drawn transparent. ``behind`` puts it under everything drawn so far."""
        used, font = self._font(bold, family)
        width = text_width(text, size, bold=bold, family=used)
        if align == "right":
            x -= width
        elif align == "center":
            x -= width / 2
        body = (
            b"BT /"
            + font.encode()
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
        if color is not None or angle or opacity is not None:
            prefix = b"q "
            if opacity is not None and self._pdf is not None:
                state = self._pdf.state(opacity)
                self.states.add(state)
                prefix += b"/" + state.encode() + b" gs "
            if color is not None:
                prefix += _fill_op(color) + b" "
            if angle:
                import math

                rad = math.radians(angle)
                cos, sin = math.cos(rad), math.sin(rad)
                # Turn about (x, y): the text then starts at the origin of the turned system.
                body = (
                    b"BT /"
                    + font.encode()
                    + b" "
                    + _num(size)
                    + b" Tf 0.00 0.00 Td ("
                    + escape(encode(text))
                    + b") Tj ET"
                )
                prefix += (
                    f"{cos:.4f} {sin:.4f} {-sin:.4f} {cos:.4f} ".encode()
                    + _num(x)
                    + b" "
                    + _num(y)
                    + b" cm "
                )
            body = prefix + body + b" Q"
        self._emit(body, behind)

    def line(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        *,
        width: float = 0.5,
        gray: float = 0,
        color: Color | None = None,
    ) -> None:
        stroke = _stroke_op(color if color is not None else gray)
        self._ops.append(
            stroke
            + b" "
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
        fill: Color | None = None,
        stroke: bool = True,
        stroke_color: Color | None = None,
    ) -> None:
        paint = {(True, True): b"B", (True, False): b"f", (False, True): b"S"}.get(
            (fill is not None, stroke), b"n"
        )
        prefix = b""
        if fill is not None:
            prefix += _fill_op(fill) + b" "
        if stroke_color is not None:
            prefix += _stroke_op(stroke_color) + b" "
        self._ops.append(
            prefix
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

    def image(
        self,
        name: str,
        x: float,
        y: float,
        width: float,
        height: float,
        *,
        angle: float = 0,
        opacity: float | None = None,
        behind: bool = False,
    ) -> None:
        """Draw the picture ``name`` (from ``Pdf.add_image``) in the box at ``(x, y)`` (lower left)
        of ``width`` by ``height`` points, turned about the middle of the box by ``angle``."""
        import math

        self.images.add(name)
        rad = math.radians(angle)
        cos, sin = math.cos(rad), math.sin(rad)
        cx, cy = x + width / 2, y + height / 2
        e = cx - (width / 2) * cos + (height / 2) * sin
        f = cy - (width / 2) * sin - (height / 2) * cos
        prefix = b"q "
        if opacity is not None and self._pdf is not None:
            state = self._pdf.state(opacity)
            self.states.add(state)
            prefix += b"/" + state.encode() + b" gs "
        matrix = (
            f"{width * cos:.4f} {width * sin:.4f} {-height * sin:.4f} {height * cos:.4f} ".encode()
            + _num(e)
            + b" "
            + _num(f)
        )
        self._emit(prefix + matrix + b" cm /" + name.encode() + b" Do Q", behind)

    def content(self) -> bytes:
        return b"\n".join([*self._behind, *self._ops]) + b"\n"


class Pdf:
    def __init__(
        self,
        title: str,
        *,
        author: str = "OrgFlow",
        created: dt.datetime | None = None,
        size: tuple[float, float] = A4,
        family: str = "helvetica",
    ) -> None:
        if family not in FAMILIES:
            raise ValueError(f"unknown font family {family!r}")
        self.title = title
        self.author = author
        self.created = created
        self.size = size
        self.family = family
        self.pages: list[Page] = []
        self._states: dict[str, str] = {}
        self._images: dict[tuple[Any, ...], tuple[str, Image]] = {}

    def new_page(self) -> Page:
        page = Page(*self.size, pdf=self)
        self.pages.append(page)
        return page

    def state(self, opacity: float) -> str:
        """The name of a graphics state with this fill and stroke opacity."""
        key = f"{min(max(opacity, 0.0), 1.0):.3f}"
        return self._states.setdefault(key, f"GS{len(self._states) + 1}")

    def add_image(self, data: bytes) -> str:
        """Embed a PNG or JPEG picture (once per distinct picture) and return its name; raises
        ``ImageError`` when it cannot be used."""
        image = parse_image(data)
        found = self._images.get(image.key)
        if found is not None:
            return found[0]
        name = f"Im{len(self._images) + 1}"
        self._images[image.key] = (name, image)
        return name

    def image_size(self, name: str) -> tuple[int, int]:
        for known, image in self._images.values():
            if known == name:
                return image.width, image.height
        raise KeyError(name)

    def render(self) -> bytes:
        if not self.pages:
            self.new_page()
        # Objects: 1 catalog, 2 page tree, 3 and 4 Helvetica, 5 info; then a page and content pair
        # each; then the extras (other fonts, graphics states, pictures) in name order.
        objects: dict[int, bytes] = {}
        first_page = 6
        extra = first_page + 2 * len(self.pages)
        kids = b" ".join(b"%d 0 R" % (first_page + 2 * i) for i in range(len(self.pages)))
        objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
        objects[2] = b"<< /Type /Pages /Kids [" + kids + b"] /Count %d >>" % len(self.pages)
        for number, face in ((3, b"Helvetica"), (4, b"Helvetica-Bold")):
            objects[number] = (
                b"<< /Type /Font /Subtype /Type1 /BaseFont /"
                + face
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

        refs: dict[str, int] = {"F1": 3, "F2": 4}
        used_fonts = sorted({f for page in self.pages for f in page.fonts} - {"F1", "F2"})
        for name in used_fonts:
            base = next(
                b
                for (fam, bold), n in _FONT_NAMES.items()
                if n == name
                for b in [_BASE_FONTS[(fam, bold)]]
            )
            objects[extra] = (
                b"<< /Type /Font /Subtype /Type1 /BaseFont /"
                + base.encode()
                + b" /Encoding /WinAnsiEncoding >>"
            )
            refs[name] = extra
            extra += 1
        for opacity, name in self._states.items():
            if not any(name in page.states for page in self.pages):
                continue
            objects[extra] = b"<< /Type /ExtGState /ca %s /CA %s >>" % (
                opacity.encode(),
                opacity.encode(),
            )
            refs[name] = extra
            extra += 1
        for name, image in sorted(self._images.values(), key=lambda pair: pair[0]):
            if not any(name in page.images for page in self.pages):
                continue
            mask_ref = b""
            if image.mask is not None:
                objects[extra] = (
                    b"<< /Type /XObject /Subtype /Image /Width %d /Height %d"
                    b" /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"
                    b" /Length %d >>\nstream\n"
                    % (image.width, image.height, len(image.mask))
                    + image.mask
                    + b"\nendstream"
                )
                mask_ref = b" /SMask %d 0 R" % extra
                extra += 1
            parms = (
                b" /DecodeParms << " + image.decode_parms.encode() + b" >>"
                if image.decode_parms
                else b""
            )
            objects[extra] = (
                b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /%s"
                b" /BitsPerComponent 8 /Filter /%s%s%s /Length %d >>\nstream\n"
                % (
                    image.width,
                    image.height,
                    image.colorspace.encode(),
                    image.filter.encode(),
                    parms,
                    mask_ref,
                    len(image.data),
                )
                + image.data
                + b"\nendstream"
            )
            refs[name] = extra
            extra += 1

        for index, page in enumerate(self.pages):
            number = first_page + 2 * index
            body = page.content()
            fonts = b" ".join(
                b"/%s %d 0 R" % (n.encode(), refs[n]) for n in sorted({"F1", "F2"} | page.fonts)
            )
            resources = b"<< /Font << " + fonts + b" >>"
            if page.states:
                resources += (
                    b" /ExtGState << "
                    + b" ".join(b"/%s %d 0 R" % (n.encode(), refs[n]) for n in sorted(page.states))
                    + b" >>"
                )
            if page.images:
                resources += (
                    b" /XObject << "
                    + b" ".join(b"/%s %d 0 R" % (n.encode(), refs[n]) for n in sorted(page.images))
                    + b" >>"
                )
            resources += b" >>"
            objects[number] = (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "
                + _num(page.width)
                + b" "
                + _num(page.height)
                + b"] /Resources "
                + resources
                + b" /Contents %d 0 R >>" % (number + 1)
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
    key: str = ""  # a stable name the print design refers to (empty: not configurable)


@dataclasses.dataclass(frozen=True)
class Watermark:
    """A watermark drawn behind the content of every page: ``text`` (sized in points, turned by
    ``angle`` degrees) or a picture (``image`` is a name from ``Pdf.add_image``, drawn
    ``image_width`` points wide)."""

    text: str = ""
    size: float = 90
    angle: float = 30
    opacity: float = 0.1
    color: tuple[float, float, float] = (0.4, 0.4, 0.4)
    image: str = ""
    image_width: float = 300


class Flow:
    """Lays text and tables top to bottom over as many pages as needed. ``on_new_page`` draws what
    repeats on every page after the first (the first page is drawn by the caller). Table headers
    repeat after a page break and a row is never split across pages.

    ``scale`` multiplies every font size given to its methods (the document's base size over 10);
    ``family`` is the font family, ``color`` the text colour (``None``: black), ``accent`` the
    colour of headings and rules, ``table_style`` one of ``lines``, ``shaded`` and ``plain``."""

    def __init__(
        self,
        pdf: Pdf,
        *,
        margin: float = 40,
        top: float = 40,
        bottom: float = 50,
        on_new_page: Callable[["Flow"], None] | None = None,
        color: tuple[float, float, float] | None = None,
        accent: tuple[float, float, float] | None = None,
        table_style: str = "lines",
        scale: float = 1.0,
        footer_y: float = 28,
    ) -> None:
        self.pdf, self.margin, self.top, self.bottom = pdf, margin, top, bottom
        self.on_new_page = on_new_page
        self.family = pdf.family
        self.color = color
        self.accent = accent
        self.table_style = table_style
        self.scale = scale
        self.footer_y = footer_y
        self.running_title = ""
        self.running_right = ""
        # The layout style (print designs D3). The defaults are the classic look; a style changes
        # these numbers, never the drawing code. ``doc`` is the per-document choice (what is
        # hidden, renamed, reordered); it is opaque to this module.
        self.layout = "classic"
        self.spacing = 1.0  # multiplies the gaps drawn through ``gap``
        self.min_size = 0.0  # the smallest font size in points (0: no floor)
        self.rule = 0.8  # the width of heading rules
        self.pad = 3.0  # the padding inside table cells
        self.head_tint: float | None = None  # a tint of the accent for table headers
        self.doc: Any = None
        self.drawn: list[str] = []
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

    def gap(self, points: float) -> None:
        """A gap that grows or shrinks with the layout style."""
        self.y -= points * self.spacing

    def fs(self, size: float) -> float:
        """A font size in points: ``size`` scaled to the document, never below the style's floor."""
        return max(self.min_size, size * self.scale)

    def width_of(self, text: str, size: float, *, bold: bool = False) -> float:
        return text_width(text, size * self.scale, bold=bold, family=self.family)

    def paragraph(
        self,
        text: str,
        *,
        size: float = 10,
        bold: bool = False,
        width: float | None = None,
        x: float | None = None,
        align: str = "left",
        color: tuple[float, float, float] | None = None,
    ) -> None:
        left = self.margin if x is None else x
        box = self.width if width is None else width
        size = self.fs(size)
        leading = size * 1.3
        paint = color if color is not None else self.color
        for line in wrap_text(text, box, size, bold=bold, family=self.family):
            self.ensure(leading)
            self.y -= leading
            anchor = {"left": left, "right": left + box, "center": left + box / 2}[align]
            self.page.text(
                anchor, self.y + size * 0.25, line, size=size, bold=bold, align=align, color=paint
            )

    def heading(self, text: str, *, size: float = 13, rule: bool = True) -> None:
        """A bold heading in the accent colour with an optional rule under it."""
        self.ensure(self.fs(size) * 2.2)
        self.paragraph(text, size=size, bold=True, color=self.accent)
        if rule:
            self.y -= 2
            self.page.line(
                self.margin,
                self.y,
                self.right,
                self.y,
                width=self.rule,
                color=self.accent if self.accent is not None else 0.6,
            )
            self.y -= 3

    def key_values(
        self,
        pairs: Sequence[tuple[str, str]],
        *,
        columns: int = 1,
        label_width: float = 100,
        size: float = 9,
    ) -> None:
        """Labels with their values, in one or two columns."""
        columns = max(1, min(2, columns))
        per_column = self.width / columns
        value_width = per_column - label_width - 8
        rows = [pairs[i : i + columns] for i in range(0, len(pairs), columns)]
        s = self.fs(size)
        leading = s * 1.3
        for row in rows:
            wrapped = [wrap_text(v, value_width, s, bold=True, family=self.family) for _, v in row]
            height = max(len(w) for w in wrapped) * leading
            self.ensure(height)
            top = self.y
            for n, ((label, _), lines) in enumerate(zip(row, wrapped, strict=True)):
                x = self.margin + n * per_column
                self.page.text(x, top - leading + s * 0.25, label, size=s, color=(0.35, 0.35, 0.4))
                for k, line in enumerate(lines):
                    self.page.text(
                        x + label_width,
                        top - (k + 1) * leading + s * 0.25,
                        line,
                        size=s,
                        bold=True,
                        color=self.color,
                    )
            self.y = top - height

    def totals(
        self, rows: Sequence[tuple[str, str, bool]], *, width: float = 230, size: float = 10
    ) -> None:
        """A block of ``(label, value, strong)`` lines against the right margin."""
        s = self.fs(size)
        self.ensure(1.5 * s * len(rows) + 6)
        left = self.right - width
        for label, value, strong in rows:
            self.space(s * 1.5)
            self.page.text(left, self.y, label, size=s, bold=strong, color=self.color)
            self.page.text(
                self.right, self.y, value, size=s, bold=strong, align="right", color=self.color
            )
        self.space(4)

    def notes(self, title: str, body: str, *, size: float = 9) -> None:
        if not body:
            return
        self.gap(10)
        self.ensure(40)
        self.paragraph(title, size=size, bold=True)
        self.paragraph(body, size=size)

    def table(
        self,
        columns: Sequence[Column],
        rows: Sequence[Sequence[str]],
        *,
        size: float = 9,
        style: str | None = None,
    ) -> None:
        style = style or self.table_style
        # The columns fill the printable width whatever paper and margins the design chooses:
        # their widths are proportions of it.
        total = sum(col.width for col in columns)
        if total > 0 and abs(total - self.width) > 0.01:
            factor = self.width / total
            columns = [dataclasses.replace(col, width=col.width * factor) for col in columns]
        size = self.fs(size)
        pad = self.pad
        leading = size * 1.3
        accent = self.accent
        if self.head_tint is not None and accent is not None and style != "plain":
            head_fill: Color = tint(accent, self.head_tint)
        elif style == "shaded" and accent is not None:
            head_fill = tint(accent, 0.85)
        else:
            head_fill = 0.92 if style != "plain" else 1.0

        def header() -> None:
            self.ensure(leading + 2 * pad)
            top = self.y
            if style != "plain":
                self.page.rect(
                    self.margin,
                    top - leading - 2 * pad,
                    self.width,
                    leading + 2 * pad,
                    fill=head_fill,
                    stroke=False,
                )
            x = self.margin
            for col in columns:
                self._cell(x, top - pad, col, col.title, size, bold=True, lines=None)
                x += col.width
            self.y = top - leading - 2 * pad
            if style == "plain":
                self.page.line(
                    self.margin,
                    self.y,
                    self.right,
                    self.y,
                    width=0.8,
                    color=accent if accent is not None else 0.4,
                )

        header()
        for number, row in enumerate(rows):
            wrapped = [
                wrap_text(str(cell), col.width - 2 * pad, size, family=self.family)
                for col, cell in zip(columns, row, strict=True)
            ]
            height = max(len(w) for w in wrapped) * leading + 2 * pad
            if self.ensure(height):
                header()
            top, x = self.y, self.margin
            if style == "shaded" and number % 2 == 1:
                self.page.rect(
                    self.margin, top - height, self.width, height, fill=0.965, stroke=False
                )
            for col, lines in zip(columns, wrapped, strict=True):
                self._cell(x, top - pad, col, "", size, bold=False, lines=lines)
                x += col.width
            self.y = top - height
            if style == "lines":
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
        pad = self.pad
        leading = size * 1.3
        for n, line in enumerate(lines if lines is not None else [title]):
            baseline = top - (n + 1) * leading + size * 0.3
            anchor = {"left": x + pad, "right": x + col.width - pad, "center": x + col.width / 2}[
                col.align
            ]
            self.page.text(
                anchor, baseline, line, size=size, bold=bold, align=col.align, color=self.color
            )

    def finish(
        self,
        footer: str = "",
        *,
        page_numbers: bool = True,
        watermark: Watermark | None = None,
        footer_size: float = 8,
    ) -> None:
        """Write the footer (several lines allowed; ``{page}`` and ``{pages}`` are replaced) and
        "Page n of m" on every page, and the watermark behind the content."""
        count = len(self.pdf.pages)
        size = footer_size
        lines = [line for line in footer.replace("\r\n", "\n").split("\n")] if footer else []
        for number, page in enumerate(self.pdf.pages, 1):
            if watermark is not None:
                self._watermark(page, watermark)
            for n, line in enumerate(lines):
                shown = line.replace("{page}", str(number)).replace("{pages}", str(count))
                y = self.footer_y + (len(lines) - 1 - n) * size * 1.25
                page.text(self.margin, y, shown, size=size, color=self.color)
            if page_numbers:
                page.text(
                    page.width - self.margin,
                    self.footer_y,
                    f"Page {number} of {count}",
                    size=size,
                    align="right",
                    color=self.color,
                )

    def _watermark(self, page: Page, mark: Watermark) -> None:
        import math

        cx, cy = page.width / 2, page.height / 2
        if mark.image:
            iw, ih = self.pdf.image_size(mark.image)
            width = mark.image_width
            height = width * ih / iw
            page.image(
                mark.image,
                cx - width / 2,
                cy - height / 2,
                width,
                height,
                angle=mark.angle,
                opacity=mark.opacity,
                behind=True,
            )
        if mark.text:
            size = mark.size
            width = text_width(mark.text, size, bold=True, family=self.family)
            limit = math.hypot(page.width, page.height) * 0.85
            if width > limit:
                size *= limit / width
                width = limit
            rad = math.radians(mark.angle)
            half_w, half_h = width / 2, size * 0.35
            x = cx - half_w * math.cos(rad) + half_h * math.sin(rad)
            y = cy - half_w * math.sin(rad) - half_h * math.cos(rad)
            page.text(
                x,
                y,
                mark.text,
                size=size,
                bold=True,
                color=mark.color,
                angle=mark.angle,
                opacity=mark.opacity,
                behind=True,
            )
