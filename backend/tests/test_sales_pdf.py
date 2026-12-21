"""PDFs: the table writer in common/pdf.py (wrapping, page breaks, repeated headers) and the
quotation and invoice documents (SAL-04, SAL-08)."""

import re
from decimal import Decimal as D

import pytest

from orgflow.common import pdf
from orgflow.modules.sales import invoices, pdfdocs
from tests.sales_world import SalesWorld, V, fetch_invoice

pytestmark = pytest.mark.django_db


def page_count(data: bytes) -> int:
    return len(re.findall(rb"/Type /Page /Parent", data))


# --- the writer -------------------------------------------------------------------------------


def test_wrap_text_keeps_words_and_paragraphs() -> None:
    lines = pdf.wrap_text("alpha beta gamma delta", pdf.text_width("gamma delta", 10) + 1, 10)
    assert lines == ["alpha beta", "gamma delta"]
    assert pdf.wrap_text("one\ntwo", 500, 10) == ["one", "two"]
    assert pdf.wrap_text("", 100, 10) == [""]


def test_a_word_wider_than_the_column_is_cut() -> None:
    lines = pdf.wrap_text("W" * 60, 100, 10)
    assert len(lines) > 1 and "".join(lines) == "W" * 60
    assert all(pdf.text_width(line, 10) <= 100 for line in lines)


def test_a_table_breaks_pages_and_repeats_its_header() -> None:
    document = pdf.Pdf("Test")
    flow = pdf.Flow(document)
    columns = [pdf.Column("Name", 300), pdf.Column("Amount", 100, "right")]
    flow.table(columns, [[f"Row {n}", f"{n * 1000:,.2f}"] for n in range(1, 121)])
    flow.finish("footer")
    data = document.render()
    assert page_count(data) >= 3
    assert data.count(b"(Name)") == page_count(data)  # the header on every page
    assert b"(Page 1 of %d)" % page_count(data) in data
    assert data.count(b"(footer)") == page_count(data)


def test_numbers_are_right_aligned_in_their_column() -> None:
    document = pdf.Pdf("Test")
    flow = pdf.Flow(document)
    flow.table(
        [pdf.Column("Name", 200), pdf.Column("Amount", 100, "right")],
        [["a", "5.00"], ["b", "1,234.00"]],
    )
    ops = document.pages[0].content().decode("latin-1")
    right_edge = flow.right - 3  # the columns fill the printable width; minus the padding
    for text in ("5.00", "1,234.00"):
        match = re.search(rf"BT /F1 9.00 Tf ([\d.]+) [\d.]+ Td \({re.escape(text)}\)", ops)
        assert match is not None
        assert float(match.group(1)) + pdf.text_width(text, 9) == pytest.approx(
            right_edge, abs=0.05
        )


def test_long_cell_text_wraps_inside_its_column_and_a_row_is_not_split() -> None:
    document = pdf.Pdf("Test")
    flow = pdf.Flow(document)
    flow.y = flow.bottom + 25  # room for the header but not for a three-line row
    flow.table([pdf.Column("Text", 60)], [["alpha beta gamma delta epsilon zeta eta"]])
    assert len(document.pages) == 2


# --- the documents ----------------------------------------------------------------------------


def test_sixty_lines_make_several_pages_with_totals_on_the_last(sw: SalesWorld) -> None:
    sw.exec()
    lines = [
        {
            "description": f"Line {n}: consulting",
            "quantity": "1",
            "unit_price": f"{n}.50",
            "tax_rate_id": str(sw.vat15.pk),
        }
        for n in range(1, 61)
    ]
    q = sw.quote(lines=lines)
    data = pdfdocs.render(q)
    pages = page_count(data)
    assert data.startswith(b"%PDF-1.4") and pages >= 2
    assert data.count(b"(Description)") == pages
    assert b"Line 60: consulting" in data and b"(Line 1: consulting)" in data
    last = data.split(b"/Type /Page /Parent")[-1]
    assert rb"(Total \(BDT\))" in last and f"{q.total:,.2f}".encode() in last
    assert rb"VAT 15% \(15%\)" in last
    assert b"(Page %d of %d)" % (pages, pages) in data


def test_text_with_special_characters_cannot_break_the_file(sw: SalesWorld) -> None:
    sw.exec()
    nasty = r"Evil ) Tj ET 1 0 0 rg (\ and ক বাংলা © “quotes” (nested)"
    q = sw.quote(lines=[{"description": nasty, "quantity": "1", "unit_price": "10"}], notes=nasty)
    data = pdfdocs.render(q)
    # Parentheses and the backslash are escaped, so the text stays one string object.
    assert rb"Evil \) Tj ET 1 0 0 rg \(\\ and" in data
    assert b"Evil ) Tj" not in data
    assert b"?" in data  # script outside WinAnsi prints as a question mark (DR-17)
    assert data.rstrip().endswith(b"%%EOF") and b"startxref" in data


def test_an_invoice_pdf_shows_status_payments_and_the_company(sw: SalesWorld) -> None:
    from orgflow.modules.sales import config

    config.update_settings(
        {"company_name": "ZOJE Traders", "company_tax_id": "BIN 123", "footer": "Thank you"}
    )
    sw.exec()
    sw.grant(
        "dina",
        ("sales.invoice.issue", "own"),
        ("sales.payment.record", "own"),
        ("sales.invoice.void", "own"),
    )
    draft = sw.draft()
    assert b"(DRAFT)" in pdfdocs.render(draft)
    inv = sw.issued()
    invoices.record_payment(inv.pk, {"amount": "300", "method": "cash"}, user=sw.user("dina"))
    data = pdfdocs.render(fetch_invoice(inv.pk))
    for needle in (
        b"(INVOICE)",
        b"(INV-2031-00001)",
        b"(ZOJE Traders)",
        b"(Tax ID: BIN 123)",
        b"(Thank you)",
        b"(Balance due)",
        b"(2,000.00)",
        b"(Due date: 2031-04-02)",
    ):
        assert needle in data, needle
    invoices.record_payment(inv.pk, {"amount": "2000", "method": "cash"}, user=sw.user("dina"))
    other = sw.issued()
    voided = invoices.void(other.pk, {"reason": "Wrong customer"}, user=sw.user("dina"))
    assert b"(VOID)" in pdfdocs.render(voided)
    assert b"Void: Wrong customer" in pdfdocs.render(voided)


def test_the_pdf_endpoints_return_attachments_for_those_who_may_read(sw: SalesWorld) -> None:
    sw.exec()
    q = sw.quote()
    response = sw.client("dina").get(f"{V}sales/quotations/{q.pk}/pdf")
    assert response.status_code == 200 and response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"] == 'attachment; filename="quotation-QUO-2031-00001.pdf"'
    assert response["X-Content-Type-Options"] == "nosniff" and response.content.startswith(b"%PDF")
    sw.exec("carol")
    assert sw.client("carol").get(f"{V}sales/quotations/{q.pk}/pdf").status_code == 404
    draft = sw.draft()
    got = sw.client("dina").get(f"{V}sales/invoices/{draft.pk}/pdf")
    assert got.status_code == 200 and "draft-" in got["Content-Disposition"]
    assert D("1") == 1
