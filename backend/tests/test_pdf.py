"""The in-house PDF writer: structure, escaping, widths, pages."""

import datetime as dt
import re

import pytest

from orgflow.common import pdf


def objects(data: bytes) -> dict[int, bytes]:
    found = {}
    for match in re.finditer(rb"(\d+) 0 obj\n(.*?)\nendobj\n", data, re.S):
        found[int(match.group(1))] = match.group(2)
    return found


def strings(data: bytes) -> list[str]:
    """The text of every ``(...) Tj`` in the file, with PDF escapes undone."""
    out = []
    for raw in re.findall(rb"\((?:[^\\()]|\\.)*\) Tj", data):
        body = raw[1:-4]
        text = re.sub(
            rb"\\([0-7]{3}|.)",
            lambda m: bytes([int(m.group(1), 8)]) if len(m.group(1)) == 3 else m.group(1),
            body,
        )
        out.append(text.decode("cp1252"))
    return out


def test_a_document_has_a_valid_structure() -> None:
    doc = pdf.Pdf("Payslip", created=dt.datetime(2031, 3, 1, 12, 30, 5, tzinfo=dt.UTC))
    page = doc.new_page()
    page.text(50, 780, "Hello", size=12, bold=True)
    page.line(50, 770, 500, 770)
    page.rect(50, 700, 100, 40, fill=0.9)
    data = doc.render()
    assert data.startswith(b"%PDF-1.4\n") and data.endswith(b"%%EOF\n")
    found = objects(data)
    assert b"/Type /Catalog" in found[1] and b"/Count 1" in found[2]
    assert b"/BaseFont /Helvetica " in found[3] and b"Helvetica-Bold" in found[4]
    assert b"/Title (Payslip)" in found[5] and b"D:20310301123005Z" in found[5]
    assert b"/MediaBox [0 0 595.28 841.89]" in found[6]
    # The cross-reference table points at every object, and startxref at the table.
    start = int(re.search(rb"startxref\n(\d+)\n", data).group(1))  # type: ignore[union-attr]
    assert data[start : start + 4] == b"xref"
    table = re.findall(rb"(\d{10}) 00000 n \n", data[start:])
    assert len(table) == max(found)
    for number, offset in enumerate(table, start=1):
        assert data[int(offset) :].startswith(b"%d 0 obj" % number)
    length = int(re.search(rb"/Length (\d+)", found[7]).group(1))  # type: ignore[union-attr]
    body = found[7].split(b"stream\n", 1)[1].rsplit(b"endstream", 1)[0]
    assert len(body) == length
    assert b"/F2 12.00 Tf" in body and b"(Hello) Tj" in body


def test_output_is_deterministic() -> None:
    def make() -> bytes:
        doc = pdf.Pdf("x", created=dt.datetime(2031, 1, 1, tzinfo=dt.UTC))
        doc.new_page().text(10, 10, "Same")
        return doc.render()

    assert make() == make()


@pytest.mark.parametrize(
    "text",
    ["a (b) c", "back\\slash", ")(", "line\nbreak", "tab\there", "\\) Tj ET (injected", "é ñ €"],
)
def test_special_characters_never_break_out_of_a_string(text: str) -> None:
    doc = pdf.Pdf("t")
    doc.new_page().text(10, 10, text)
    data = doc.render()
    shown = strings(data)
    assert len(shown) == 1
    assert shown[0] == text.replace("\n", " ")
    # With the string literals removed exactly one text operator is left: nothing was injected.
    stream = data.split(b"stream\n", 1)[1]
    outside = re.sub(rb"\((?:[^\\()]|\\.)*\)", b"()", stream)
    assert outside.count(b"Tj") == 1


def test_unrepresentable_characters_become_question_marks() -> None:
    assert pdf.encode("日本") == b"??"
    assert pdf.escape(b"(\\)\x00\xe9") == b"\\(\\\\\\)\\000\\351"


def test_title_and_author_are_escaped_too() -> None:
    doc = pdf.Pdf("Pay (March) \\ x", author="A)B")
    doc.new_page()
    info = objects(doc.render())[5]
    assert b"/Title (Pay \\(March\\) \\\\ x)" in info and b"/Author (A\\)B)" in info


def test_text_width_and_alignment() -> None:
    assert pdf.text_width("", 10) == 0
    assert pdf.text_width("0", 10) == pytest.approx(5.56)
    assert pdf.text_width("i", 10, bold=False) < pdf.text_width("W", 10)
    assert pdf.text_width("Net", 10, bold=True) != pdf.text_width("Net", 10)
    doc = pdf.Pdf("t")
    page = doc.new_page()
    page.text(200, 100, "12.00", align="right")
    page.text(200, 80, "mid", align="center")
    ops = page.content().decode("latin-1")
    expected_right = 200 - pdf.text_width("12.00", 10)
    assert f"{expected_right:.2f} 100.00 Td" in ops
    assert f"{200 - pdf.text_width('mid', 10) / 2:.2f} 80.00 Td" in ops


def test_several_pages_are_listed_in_order() -> None:
    doc = pdf.Pdf("t")
    for number in range(3):
        doc.new_page().text(10, 10, f"page {number}")
    data = doc.render()
    found = objects(data)
    assert b"/Count 3" in found[2] and found[2].count(b" 0 R") == 3
    assert strings(data) == ["page 0", "page 1", "page 2"]
    assert objects(pdf.Pdf("empty").render())[2].endswith(b"/Count 1 >>")  # a blank page exists
