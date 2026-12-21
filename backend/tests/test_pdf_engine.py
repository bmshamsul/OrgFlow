"""The PDF writer's extended features: fonts, colours, pictures, transparency and turned text,
paper sizes and footers. The output must stay a well-formed file (offsets of the cross-reference
table, stream lengths) and be the same for the same input."""

import re
import struct
import zlib

import pytest

from orgflow.common import pdf
from tests.test_pdf import objects, strings


def check_structure(data: bytes) -> dict[int, bytes]:
    """Every object is where the cross-reference table says, and every stream is as long as its
    /Length."""
    found = objects(data)
    start = int(re.search(rb"startxref\n(\d+)\n", data).group(1))  # type: ignore[union-attr]
    assert data[start : start + 4] == b"xref"
    table = re.findall(rb"(\d{10}) 00000 n \n", data[start:])
    assert len(table) == max(found)
    for number, offset in enumerate(table, start=1):
        assert data[int(offset) :].startswith(b"%d 0 obj" % number)
    for number, body in found.items():
        if b"stream\n" in body and b"/Length " in body:
            length = int(re.search(rb"/Length (\d+)", body).group(1))  # type: ignore[union-attr]
            inner = body.split(b"stream\n", 1)[1]
            assert inner[length:].lstrip(b"\n") == b"endstream", number
    return found


# --- fonts --------------------------------------------------------------------------------------


def test_courier_is_monospaced_at_600() -> None:
    assert pdf.text_width("iiii", 10, family="courier") == pytest.approx(24.0)
    assert pdf.text_width("WWWW", 10, family="courier") == pytest.approx(24.0)
    assert pdf.text_width("WWWW", 10, bold=True, family="courier") == pytest.approx(24.0)
    assert pdf.text_width("é", 10, family="courier") == pytest.approx(6.0)


def test_times_widths_follow_the_afm_tables() -> None:
    assert pdf.text_width("Hello", 10, family="times") == pytest.approx(
        22.22
    )  # 722+444+278+278+500
    assert pdf.text_width("A", 10, bold=True, family="times") == pytest.approx(7.22)
    assert pdf.text_width(" ", 1000, family="times") == pytest.approx(250)
    assert pdf.text_width("~", 1000, family="times") == pytest.approx(541)
    assert pdf.text_width("W", 1000, bold=True, family="times") == pytest.approx(1000)
    # Helvetica is unchanged.
    assert pdf.text_width("0", 10) == pytest.approx(5.56)
    # Times is narrower than Helvetica for the same words.
    assert pdf.text_width("International", 10, family="times") < pdf.text_width("International", 10)


def test_every_table_covers_ascii_32_to_126() -> None:
    for table in (pdf._REGULAR, pdf._BOLD, pdf._TIMES, pdf._TIMES_BOLD):
        assert len(table) == 95


def test_a_page_uses_the_family_of_the_document() -> None:
    doc = pdf.Pdf("t", family="times")
    page = doc.new_page()
    page.text(10, 10, "Plain")
    page.text(10, 30, "Strong", bold=True)
    page.text(10, 50, "Fixed", family="courier", bold=True)
    data = doc.render()
    found = check_structure(data)
    fonts = b" ".join(found.values())
    for base in (b"/BaseFont /Times-Roman", b"/BaseFont /Times-Bold", b"/BaseFont /Courier-Bold"):
        assert base in fonts
    assert b"/BaseFont /Courier " not in fonts  # an unused face is not embedded
    assert b"/F3 " in data and b"/F4 " in data and b"/F6 " in data
    assert strings(data) == ["Plain", "Strong", "Fixed"]


def test_helvetica_only_documents_keep_the_original_object_layout() -> None:
    doc = pdf.Pdf("t")
    doc.new_page().text(10, 10, "x")
    found = objects(doc.render())
    assert max(found) == 7 and b"Helvetica-Bold" in found[4]


def test_unknown_family_is_refused() -> None:
    with pytest.raises(ValueError):
        pdf.Pdf("t", family="comic")


# --- colours, paper ---------------------------------------------------------------------------


def test_rgb_colours_for_text_lines_and_rectangles() -> None:
    doc = pdf.Pdf("t")
    page = doc.new_page()
    page.text(10, 10, "Red", color=(1, 0, 0))
    page.line(0, 0, 10, 10, color=(0, 0, 1))
    page.rect(5, 5, 20, 20, fill=(0, 1, 0), stroke_color=(0.5, 0.5, 0.5))
    ops = page.content().decode("latin-1")
    assert "1.00 0.00 0.00 rg BT /F1 10.00 Tf" in ops and "ET Q" in ops
    assert "0.00 0.00 1.00 RG 0.50 w" in ops
    assert "0.00 1.00 0.00 rg 0.50 0.50 0.50 RG 5.00 5.00 20.00 20.00 re B" in ops
    check_structure(doc.render())


def test_gray_values_still_work() -> None:
    doc = pdf.Pdf("t")
    page = doc.new_page()
    page.line(0, 0, 1, 1, gray=0.75)
    page.rect(0, 0, 5, 5, fill=0.9, stroke=False)
    ops = page.content().decode("latin-1")
    assert "0.75 G" in ops and "0.90 g 0.00 0.00 5.00 5.00 re f" in ops


def test_hex_and_tint() -> None:
    assert pdf.hex_to_rgb("#FF8000") == pytest.approx((1.0, 128 / 255, 0.0))
    assert pdf.tint((0.0, 0.0, 0.0), 0.5) == (0.5, 0.5, 0.5)


def test_paper_sizes_and_margins() -> None:
    letter = pdf.Pdf("t", size=pdf.LETTER)
    flow = pdf.Flow(letter, margin=30 * pdf.MM, top=30 * pdf.MM)
    assert b"/MediaBox [0 0 612.00 792.00]" in letter.render()
    assert flow.margin == pytest.approx(85.04, abs=0.01)
    assert flow.width == pytest.approx(612 - 2 * 85.04, abs=0.01)
    assert flow.y == pytest.approx(792 - 85.04, abs=0.01)
    a4 = pdf.Pdf("t")
    pdf.Flow(a4)
    assert b"/MediaBox [0 0 595.28 841.89]" in a4.render()


# --- pictures ---------------------------------------------------------------------------------


def jpeg(width: int, height: int, comps: int = 3) -> bytes:
    sof = struct.pack(">BHHB", 8, height, width, comps) + b"\x01\x11\x00" * comps
    return (
        b"\xff\xd8\xff\xe0\x00\x04ab"
        + b"\xff\xc0"
        + struct.pack(">H", len(sof) + 2)
        + sof
        + b"\xff\xd9"
    )


def chunk(kind: bytes, body: bytes) -> bytes:
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))


def png(
    width: int,
    height: int,
    ctype: int,
    rows: list[bytes],
    *,
    depth: int = 8,
    interlace: int = 0,
    filters: list[int] | None = None,
    bpp: int = 1,
) -> bytes:
    """A PNG whose scanlines (raw, unfiltered) are ``rows``, written with the given filter type per
    row (the encoder side of what the writer undoes)."""
    raw = bytearray()
    previous = bytes(len(rows[0]))
    for number, row in enumerate(rows):
        kind = (filters or [0] * len(rows))[number]
        out = bytearray()
        for i, value in enumerate(row):
            a = row[i - bpp] if i >= bpp else 0
            b = previous[i]
            c = previous[i - bpp] if i >= bpp else 0
            if kind == 0:
                predicted = 0
            elif kind == 1:
                predicted = a
            elif kind == 2:
                predicted = b
            elif kind == 3:
                predicted = (a + b) >> 1
            else:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                predicted = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
            out.append((value - predicted) & 255)
        raw += bytes([kind]) + out
        previous = row
    header = struct.pack(">IIBBBBB", width, height, depth, ctype, 0, 0, interlace)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(bytes(raw)))
        + chunk(b"IEND", b"")
    )


def test_a_jpeg_is_embedded_with_dctdecode() -> None:
    doc = pdf.Pdf("t")
    name = doc.add_image(jpeg(40, 20))
    doc.new_page().image(name, 10, 10, 80, 40)
    data = doc.render()
    found = check_structure(data)
    image = next(b for b in found.values() if b"/Subtype /Image" in b)
    assert b"/Width 40 /Height 20" in image and b"/Filter /DCTDecode" in image
    assert b"/ColorSpace /DeviceRGB" in image and b"/SMask" not in image
    assert b"/XObject << /Im1 " in data and b"/Im1 Do" in data


def test_a_grey_jpeg_uses_devicegray_and_cmyk_is_refused() -> None:
    assert pdf.parse_image(jpeg(4, 4, 1)).colorspace == "DeviceGray"
    with pytest.raises(pdf.ImageError):
        pdf.parse_image(jpeg(4, 4, 4))


def test_an_rgb_png_is_passed_through_with_its_predictor() -> None:
    rows = [bytes(range(i, i + 12)) for i in range(0, 8, 4)]  # 4 pixels wide, 2 high
    image = pdf.parse_image(png(4, 2, 2, rows, filters=[1, 2], bpp=3))
    assert (image.width, image.height, image.colorspace) == (4, 2, "DeviceRGB")
    assert image.filter == "FlateDecode" and image.mask is None
    assert "/Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns 4" in image.decode_parms
    doc = pdf.Pdf("t")
    name = doc.add_image(png(4, 2, 2, rows, filters=[1, 2], bpp=3))
    doc.new_page().image(name, 0, 0, 10, 5)
    found = check_structure(doc.render())
    body = next(b for b in found.values() if b"/Subtype /Image" in b)
    assert b"/DecodeParms << /Predictor 15" in body and b"/Filter /FlateDecode" in body


@pytest.mark.parametrize("filter_type", [0, 1, 2, 3, 4])
def test_an_rgba_png_gets_a_soft_mask_for_every_filter_type(filter_type: int) -> None:
    width, height = 5, 4
    rows, colors, alphas = [], bytearray(), bytearray()
    for y in range(height):
        row = bytearray()
        for x in range(width):
            r, g, b, a = (
                (x * 40 + y) & 255,
                (y * 50 + x) & 255,
                (x * y * 7) & 255,
                (x + y * 30) & 255,
            )
            row += bytes([r, g, b, a])
            colors += bytes([r, g, b])
            alphas.append(a)
        rows.append(bytes(row))
    image = pdf.parse_image(png(width, height, 6, rows, filters=[filter_type] * height, bpp=4))
    assert image.colorspace == "DeviceRGB" and image.mask is not None
    assert zlib.decompress(image.data) == bytes(colors)
    assert zlib.decompress(image.mask) == bytes(alphas)
    doc = pdf.Pdf("t")
    name = doc.add_image(png(width, height, 6, rows, filters=[filter_type] * height, bpp=4))
    doc.new_page().image(name, 0, 0, 10, 8)
    found = check_structure(doc.render())
    main = next(b for b in found.values() if b"/SMask" in b)
    assert b"/Filter /FlateDecode" in main and b"/ColorSpace /DeviceRGB" in main
    mask_number = int(re.search(rb"/SMask (\d+) 0 R", main).group(1))  # type: ignore[union-attr]
    assert b"/ColorSpace /DeviceGray" in found[mask_number]


def test_a_grey_png_and_a_grey_alpha_png() -> None:
    grey = pdf.parse_image(png(3, 1, 0, [bytes([10, 20, 30])]))
    assert grey.colorspace == "DeviceGray" and grey.mask is None
    pair = pdf.parse_image(png(3, 1, 4, [bytes([10, 255, 20, 128, 30, 0])], bpp=2))
    assert pair.colorspace == "DeviceGray" and pair.mask is not None
    assert zlib.decompress(pair.data) == bytes([10, 20, 30])
    assert zlib.decompress(pair.mask) == bytes([255, 128, 0])


@pytest.mark.parametrize(
    "data",
    [
        b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        b"GIF89a....",
        b"RIFF\x00\x00\x00\x00WEBPVP8 ",
        b"",
        b"\x89PNG\r\n\x1a\n",
        b"\xff\xd8\xff\xd9",
    ],
)
def test_other_pictures_are_refused(data: bytes) -> None:
    with pytest.raises(pdf.ImageError):
        pdf.parse_image(data)


def test_unsupported_png_variants_are_refused() -> None:
    row = bytes(6)
    with pytest.raises(pdf.ImageError, match="Interlaced"):
        pdf.parse_image(png(2, 1, 2, [row], interlace=1))
    with pytest.raises(pdf.ImageError, match="8-bit"):
        pdf.parse_image(png(1, 1, 2, [bytes(6)], depth=16))
    with pytest.raises(pdf.ImageError, match="8-bit"):
        pdf.parse_image(png(2, 1, 3, [bytes(2)]))  # palette


def test_a_picture_is_embedded_once_and_a_huge_one_is_refused() -> None:
    doc = pdf.Pdf("t")
    one = doc.add_image(jpeg(10, 10))
    assert doc.add_image(jpeg(10, 10)) == one
    assert doc.add_image(jpeg(11, 10)) != one
    with pytest.raises(pdf.ImageError, match="too large"):
        pdf.parse_image(jpeg(5000, 5000))


# --- transparency and turned text -------------------------------------------------------------


def test_transparent_turned_text_has_a_graphics_state() -> None:
    doc = pdf.Pdf("t")
    page = doc.new_page()
    page.text(300, 400, "VOID", size=100, bold=True, angle=30, opacity=0.1, color=(0.7, 0.1, 0.1))
    data = doc.render()
    found = check_structure(data)
    state = next(b for b in found.values() if b"/Type /ExtGState" in b)
    assert b"/ca 0.100 /CA 0.100" in state
    ops = page.content().decode("latin-1")
    assert "/GS1 gs" in ops and "0.8660 0.5000 -0.5000 0.8660 300.00 400.00 cm" in ops
    assert "/ExtGState << /GS1 " in data.decode("latin-1")
    assert strings(data) == ["VOID"]


def test_a_watermark_is_drawn_first_so_it_sits_behind_the_content() -> None:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc)
    flow.paragraph("Body text")
    flow.finish("", page_numbers=False, watermark=pdf.Watermark(text="DRAFT", opacity=0.12))
    ops = doc.pages[0].content().decode("latin-1")
    assert ops.index("(DRAFT)") < ops.index("(Body text)")
    assert "/ca 0.120" in doc.render().decode("latin-1")


def test_a_picture_watermark_is_turned_and_transparent() -> None:
    doc = pdf.Pdf("t")
    name = doc.add_image(jpeg(100, 50))
    flow = pdf.Flow(doc)
    flow.finish(
        "", page_numbers=False, watermark=pdf.Watermark(image=name, image_width=200, angle=-20)
    )
    ops = doc.pages[0].content().decode("latin-1")
    assert f"/{name} Do" in ops and "gs" in ops
    check_structure(doc.render())


def test_an_overlong_watermark_is_scaled_to_fit() -> None:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc)
    flow.finish("", watermark=pdf.Watermark(text="X" * 60, size=200))
    size = float(re.search(r"/F2 ([\d.]+) Tf", doc.pages[0].content().decode("latin-1")).group(1))  # type: ignore[union-attr]
    assert size < 200


# --- footers and page numbers -------------------------------------------------------------------


def test_page_numbers_are_two_pass_and_the_footer_has_placeholders() -> None:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc)
    for n in range(120):
        flow.paragraph(f"line {n}")
    flow.finish("Ref {page}/{pages}\nSecond line")
    count = len(doc.pages)
    assert count >= 3
    text = strings(doc.render())
    assert f"Page 1 of {count}" in text and f"Page {count} of {count}" in text
    assert f"Ref 2/{count}" in text and text.count("Second line") == count


def test_page_numbers_can_be_turned_off() -> None:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc)
    flow.finish("only footer", page_numbers=False)
    assert strings(doc.render()) == ["only footer"]


def test_the_output_is_deterministic_with_pictures_and_states() -> None:
    def make() -> bytes:
        doc = pdf.Pdf("t", family="courier")
        name = doc.add_image(jpeg(10, 10))
        flow = pdf.Flow(doc, accent=(0.1, 0.2, 0.9), table_style="shaded")
        flow.heading("Title")
        flow.table([pdf.Column("A", 100)], [["1"], ["2"], ["3"]])
        flow.page.image(name, 10, 10, 20, 20)
        flow.finish("f", watermark=pdf.Watermark(text="COPY"))
        return doc.render()

    assert make() == make()


def test_strings_stay_escaped_in_every_font() -> None:
    doc = pdf.Pdf("t")
    page = doc.new_page()
    for family in pdf.FAMILIES:
        page.text(10, 10, ") Tj ET (evil \\", family=family, angle=10, color=(0, 0, 0))
    data = doc.render()
    outside = re.sub(rb"\((?:[^\\()]|\\.)*\)", b"()", data.split(b"stream\n", 2)[1])
    assert b"evil" not in outside
    check_structure(data)


# --- table styles ---------------------------------------------------------------------------------


def _table_ops(style: str) -> str:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc, accent=(0.0, 0.0, 1.0), table_style=style)
    flow.table([pdf.Column("Name", 200)], [["a"], ["b"], ["c"]])
    return doc.pages[0].content().decode("latin-1")


def test_the_three_table_styles_look_different() -> None:
    lines, shaded, plain = (_table_ops(s) for s in ("lines", "shaded", "plain"))
    assert "0.92 g" in lines and " 0.30 w" in lines  # grey header, a line under every row
    assert "0.96 g" in shaded and " 0.30 w" not in shaded  # tinted header, every other row shaded
    assert "g " not in plain.replace("rg", "") and " 0.30 w" not in plain  # only a rule
    assert "0.00 0.00 1.00 RG 0.80 w" in plain


def test_heading_key_values_totals_and_notes_draw_text() -> None:
    doc = pdf.Pdf("t")
    flow = pdf.Flow(doc, accent=(0.2, 0.2, 0.8), scale=1.2)
    flow.heading("Section")
    flow.key_values([("Name", "Dina"), ("Code", "E4"), ("Branch", "HQ")], columns=2)
    flow.totals([("Total", "10.00", True)])
    flow.notes("Notes", "Pay on time")
    flow.notes("Terms", "")
    assert strings(doc.render()) == [
        "Section",
        "Name",
        "Dina",
        "Code",
        "E4",
        "Branch",
        "HQ",
        "Total",
        "10.00",
        "Notes",
        "Pay on time",
    ]
    assert flow.width_of("abc", 10) == pytest.approx(pdf.text_width("abc", 12))


def test_a_table_fits_the_printable_width_whatever_the_margins() -> None:
    """Fixed column widths wider than the page are scaled to the space between the margins."""
    import re

    from orgflow.common import pdf

    columns = [pdf.Column("Name", 300), pdf.Column("Amount", 300, "right")]
    for margin in (28.0, 56.7, 85.0):
        doc = pdf.Pdf("t")
        flow = pdf.Flow(doc, margin=margin)
        flow.table(columns, [["Widget", "1,940,000.00"]])
        flow.finish()
        content = doc.pages[0].content().decode("latin-1")
        right_edge = doc.pages[0].width - margin
        found = [
            float(x)
            for x, text in re.findall(r"([\d.]+) [\d.]+ Td \((.*?)\) Tj", content)
            if text == "1,940,000.00"
        ]
        assert found, content[:400]
        assert found[0] + pdf.text_width("1,940,000.00", 9) <= right_edge + 0.5, (margin, found)
