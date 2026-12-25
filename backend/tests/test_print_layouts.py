"""Per-document print choices (print designs D3): the schema every kind declares, the validation of
the choices, the three layout styles, hidden/renamed/reordered sections and columns, the company's
own text blocks, and the version an issued invoice keeps."""

import re
from collections.abc import Iterator
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization.models import Organization
from orgflow.modules.printing import design, documents, kinds, render, services
from orgflow.modules.printing import interface as printing
from orgflow.modules.sales import pdfdocs
from tests.sales_world import SalesWorld, V, fetch_invoice
from tests.test_pdf import strings

pytestmark = pytest.mark.django_db
KINDS = [
    "finance.advance_pdf",
    "finance.expense_claim_pdf",
    "finance.payment_voucher_pdf",
    "leave.application_pdf",
    "payroll.payslip_pdf",
    "payroll.settlement_pdf",
    "recruitment.offer_letter",
    "requisitions.requisition_pdf",
    "sales.invoice",
    "sales.quotation",
]
ACCENT = b"0.11 0.31 0.85 rg"  # #1D4ED8, the default accent, as a fill colour


@pytest.fixture
def ready() -> Iterator[None]:
    for module in ("sales", "finance", "leave", "payroll", "requisitions", "recruitment"):
        module_services.set_module(module, True, actor=SYSTEM_ACTOR)
    Organization.objects.get_or_create(
        defaults={
            "name": "ZOJE",
            "country": "BD",
            "base_currency": "BDT",
            "timezone": "Asia/Dhaka",
            "language": "en",
        }
    )
    yield


def sample(kind: str, **doc: Any) -> bytes:
    return render.preview(kind, {"documents": {kind: doc}} if doc else {})


def problems(kind: str, doc: Any) -> dict[str, str]:
    with pytest.raises(ValidationFailed) as caught:
        design.validate({"documents": {kind: doc}})
    return {d["field"]: d["code"] for d in caught.value.details}


# --- the schema -------------------------------------------------------------------------------


def test_every_kind_declares_its_sections_and_columns(ready: None) -> None:
    assert sorted(k.key for k in kinds.all_kinds()) == KINDS
    for kind in kinds.all_kinds():
        keys = [s.key for s in kind.sections]
        assert keys and len(keys) == len(set(keys)), kind.key
        assert keys[0] == "title_block" and not kind.sections[0].can_hide
        assert kind.details_key in keys or kind.key.startswith("sales")
        if kind.columns:
            assert any(not c.can_hide for c in kind.columns), kind.key
            assert "amount" in {c.key for c in kind.columns if not c.can_hide}, kind.key


@pytest.mark.parametrize("key", KINDS)
def test_what_a_sample_draws_is_declared(ready: None, key: str) -> None:
    """Every part a document draws has a key in its schema (so it can be hidden and renamed)."""
    from orgflow.common import pdf

    kind = kinds.get(key)
    assert kind is not None
    doc = pdf.Pdf("x")
    flow = pdf.Flow(doc)
    printing.blocks.apply_style(flow, documents.resolve(key, None))
    kind.sample(flow)
    declared = {s.key for s in kind.sections}
    assert flow.drawn and set(flow.drawn) <= declared, set(flow.drawn) - declared


def test_the_declared_order_is_the_drawn_order(ready: None) -> None:
    for key in KINDS:
        kind = kinds.get(key)
        assert kind is not None
        from orgflow.common import pdf

        flow = pdf.Flow(pdf.Pdf("x"))
        printing.blocks.apply_style(flow, documents.resolve(key, None))
        kind.sample(flow)
        declared = [s.key for s in kind.sections if s.key in flow.drawn]
        assert declared == flow.drawn, key


# --- validation -------------------------------------------------------------------------------


def test_the_defaults_are_unchanged_and_stored_as_nothing(ready: None) -> None:
    assert design.DEFAULTS["documents"] == {}
    assert design.validate({"documents": {"sales.invoice": {}}})["documents"] == {}
    full = documents.default_config(kinds.get("sales.invoice"))  # type: ignore[arg-type]
    assert design.validate({"documents": {"sales.invoice": full}})["documents"] == {}


def test_unknown_keys_are_refused(ready: None) -> None:
    assert problems("sales.invoice", {"colour": "red"}) == {
        "documents.sales.invoice.colour": "UNKNOWN"
    }
    assert problems("sales.invoice", {"sections": {"nope": {"visible": False}}}) == {
        "documents.sales.invoice.sections.nope": "UNKNOWN"
    }
    assert problems("sales.invoice", {"columns": {"nope": {"visible": False}}}) == {
        "documents.sales.invoice.columns.nope": "UNKNOWN"
    }
    assert problems("sales.invoice", {"sections": {"notes": {"colour": 1}}}) == {
        "documents.sales.invoice.sections.notes.colour": "UNKNOWN"
    }
    with pytest.raises(ValidationFailed):
        design.validate({"documents": {"no.such.kind": {}}})


def test_required_parts_and_columns_cannot_be_hidden(ready: None) -> None:
    assert problems("sales.invoice", {"columns": {"amount": {"visible": False}}}) == {
        "documents.sales.invoice.columns.amount.visible": "REQUIRED_COLUMN"
    }
    assert problems("sales.invoice", {"sections": {"totals": {"visible": False}}}) == {
        "documents.sales.invoice.sections.totals.visible": "REQUIRED_SECTION"
    }
    ok = design.validate(
        {"documents": {"sales.invoice": {"columns": {"discount": {"visible": False}}}}}
    )
    assert ok["documents"]["sales.invoice"]["columns"]["discount"]["visible"] is False


def test_limits_and_plain_text(ready: None) -> None:
    long = "x" * 61
    assert "documents.sales.invoice.sections.notes.label" in problems(
        "sales.invoice", {"sections": {"notes": {"label": long}}}
    )
    assert "documents.sales.invoice.columns.unit.label" in problems(
        "sales.invoice", {"columns": {"unit": {"label": long}}}
    )
    # a part without a heading cannot be renamed
    assert "documents.sales.invoice.sections.totals.label" in problems(
        "sales.invoice", {"sections": {"totals": {"label": "Sum"}}}
    )
    block = {"title": "T", "body": "b", "position": "end"}
    assert problems("sales.invoice", {"texts": [block] * 6}) == {
        "documents.sales.invoice.texts": "TOO_MANY"
    }
    assert "documents.sales.invoice.texts.0.body" in problems(
        "sales.invoice", {"texts": [{**block, "body": "y" * 1001}]}
    )
    assert "documents.sales.invoice.texts.0.title" in problems(
        "sales.invoice", {"texts": [{**block, "title": long}]}
    )
    assert problems("sales.invoice", {"texts": [{**block, "body": "{secret}"}]}) == {
        "documents.sales.invoice.texts.0.body": "INVALID_PLACEHOLDER"
    }
    assert problems("sales.invoice", {"texts": [{**block, "position": "top"}]}) == {
        "documents.sales.invoice.texts.0.position": "INVALID"
    }
    assert problems("sales.invoice", {"layout": "fancy"}) == {
        "documents.sales.invoice.layout": "INVALID"
    }
    clean = design.validate(
        {"documents": {"sales.invoice": {"texts": [{**block, "body": "a\x00b {company} {date}"}]}}}
    )
    assert clean["documents"]["sales.invoice"]["texts"][0]["body"] == "ab {company} {date}"


def test_duplicate_positions_are_normalised(ready: None) -> None:
    kind = kinds.get("leave.application_pdf")
    assert kind is not None
    cfg = design.validate(
        {
            "documents": {
                "leave.application_pdf": {
                    "sections": {
                        "approval_trail": {"order": 1},
                        "details": {"order": 1},
                        "person": {"order": 1},
                    }
                }
            }
        }
    )["documents"]["leave.application_pdf"]["sections"]
    orders = [cfg[s.key]["order"] for s in kind.sections]
    assert sorted(orders) == list(range(len(kind.sections)))
    # parts that cannot move keep their place
    assert cfg["title_block"]["order"] == 0 and cfg["signatures"]["order"] == len(orders) - 1
    # ties keep the declared order: person before details before the trail
    assert cfg["person"]["order"] < cfg["details"]["order"]


def test_a_kind_can_be_reset_with_null(ready: None) -> None:
    saved = design.validate({"documents": {"sales.invoice": {"layout": "modern"}}})
    again = design.validate({"documents": {"sales.invoice": None}}, base=saved)
    assert again["documents"] == {}
    other = design.validate({"documents": {"sales.quotation": {"layout": "compact"}}}, base=saved)
    assert set(other["documents"]) == {"sales.invoice", "sales.quotation"}


# --- the three layout styles --------------------------------------------------------------------


@pytest.mark.parametrize("key", KINDS)
def test_the_complete_default_choices_print_exactly_the_default(ready: None, key: str) -> None:
    """Spelling out every default changes nothing: the choices are data over the old drawing."""
    kind = kinds.get(key)
    assert kind is not None
    assert sample(key, **documents.default_config(kind)) == sample(key)


@pytest.mark.parametrize("key", KINDS)
def test_each_style_renders_each_kind_and_they_differ(ready: None, key: str) -> None:
    classic, modern, compact = (sample(key, layout=s) for s in ("classic", "modern", "compact"))
    assert classic == sample(key)  # the default is classic, exactly
    assert len({classic, modern, compact}) == 3
    for data in (classic, modern, compact):
        assert data.startswith(b"%PDF-1.4") and b"/Count 1" in data
    # modern: a filled band in the accent colour across the page (a rectangle, filled, not stroked)
    assert re.search(rb"0\.11 0\.31 0\.85 rg [\d.]+ [\d.]+ 5\d\d\.\d\d [\d.]+ re f", modern)
    assert not re.search(rb"0\.11 0\.31 0\.85 rg [\d.]+ [\d.]+ 5\d\d\.\d\d [\d.]+ re f", classic)


@pytest.mark.parametrize("key", KINDS)
def test_compact_never_prints_below_eight_points(ready: None, key: str) -> None:
    data = sample(key, layout="compact")
    sizes = {float(m) for m in re.findall(rb"/F\d+ ([\d.]+) Tf", data)}
    assert sizes and min(sizes) >= 8.0, sorted(sizes)


def test_compact_fits_more_on_a_page(ready: None) -> None:
    classic = [t for t in strings(sample("finance.expense_claim_pdf"))]
    compact = [t for t in strings(sample("finance.expense_claim_pdf", layout="compact"))]
    assert classic == compact  # the same words, drawn closer together

    def lowest(data: bytes) -> float:
        ys = [float(m) for m in re.findall(rb"Tf [\d.]+ ([\d.]+) Td", data)]
        return min(y for y in ys if y > 60)  # above the footer

    assert lowest(sample("finance.expense_claim_pdf", layout="compact")) > lowest(
        sample("finance.expense_claim_pdf")
    )


# --- hiding, renaming, reordering --------------------------------------------------------------


def test_a_hidden_section_is_not_drawn(ready: None) -> None:
    base = strings(sample("finance.expense_claim_pdf"))
    assert "Approval trail" in base and "Attachments" in base and any("In words" in t for t in base)
    hidden = strings(
        sample(
            "finance.expense_claim_pdf",
            sections={
                "approval_trail": {"visible": False},
                "attachments": {"visible": False},
                "amount_in_words": {"visible": False},
                "signatures": {"visible": False},
            },
        )
    )
    for text in ("Approval trail", "Attachments", "Prepared by", "Checked by"):
        assert text not in hidden
    assert not any("In words" in t for t in hidden)
    assert "Claim" in hidden and "Total (BDT)" in hidden


def test_a_renamed_label_appears(ready: None) -> None:
    data = strings(
        sample(
            "sales.invoice",
            sections={"party": {"label": "Customer"}, "notes": {"label": "Remarks"}},
            columns={"unit_price": {"label": "Rate"}},
        )
    )
    assert "Customer" in data and "Remarks" in data and "Rate" in data
    assert "Bill to" not in data and "Notes" not in data and "Unit price" not in data
    words = strings(
        sample(
            "finance.expense_claim_pdf", sections={"amount_in_words": {"label": "Total in words"}}
        )
    )
    assert any(t.startswith("Total in words:") for t in words)


def test_a_hidden_column_drops_its_cells(ready: None) -> None:
    base = strings(sample("sales.invoice"))
    data = strings(
        sample("sales.invoice", columns={"discount": {"visible": False}, "tax": {"visible": False}})
    )
    assert "Discount" in base and "30.00 (10%)" in base
    assert "30.00 (10%)" not in data and "15%" not in data
    assert data.count("Discount") == 1  # only the totals line is left
    assert "Amount" in data and "2,500.00" in data


def test_reordering_changes_the_order_in_the_content(ready: None) -> None:
    def order(data: bytes) -> list[str]:
        words = strings(data)
        wanted = (
            "Employee",
            "Claim",
            "In words: Taka Two Thousand Fifty Only",
            "Approval trail",
            "Attachments",
        )
        return sorted((w for w in wanted if w in words), key=words.index)

    assert order(sample("finance.expense_claim_pdf")) == [
        "Employee",
        "Claim",
        "In words: Taka Two Thousand Fifty Only",
        "Approval trail",
        "Attachments",
    ]
    moved = order(
        sample(
            "finance.expense_claim_pdf",
            sections={"attachments": {"order": 2}, "approval_trail": {"order": 8}},
        )
    )
    assert moved.index("Attachments") < moved.index("Approval trail")
    swapped = order(
        sample(
            "finance.expense_claim_pdf", sections={"details": {"order": 1}, "person": {"order": 2}}
        )
    )
    assert swapped.index("Claim") < swapped.index("Employee")


# --- the company's own text blocks -------------------------------------------------------------


def test_text_blocks_appear_at_their_position_with_placeholders_filled(ready: None) -> None:
    Organization.objects.update(name="ZOJE", legal_name="")
    data = strings(
        sample(
            "finance.expense_claim_pdf",
            texts=[
                {
                    "title": "After",
                    "body": "From {company} on {date}.",
                    "position": "after_details",
                },
                {"title": "Before", "body": "Sign here", "position": "before_signatures"},
                {"title": "End", "body": "The very end", "position": "end"},
            ],
        )
    )
    assert data.index("After") == data.index("Claim") + 1 + data[data.index("Claim") + 1 :].index(
        "After"
    )
    first = next(t for t in data if t.startswith("From "))
    assert re.fullmatch(r"From .+ on \d{4}-\d{2}-\d{2}\.", first) and "{" not in first
    assert data.index("After") < data.index("Total (BDT)")
    assert data.index("Attachments") < data.index("Before") < data.index("Prepared by")
    assert data.index("Prepared by") < data.index("End") and data[-1] != "End"
    assert "The very end" in data


def test_text_blocks_follow_the_layout(ready: None) -> None:
    for style in ("modern", "compact"):
        data = strings(
            sample(
                "payroll.payslip_pdf",
                layout=style,
                texts=[{"title": "Bank details", "body": "Account 123", "position": "end"}],
            )
        )
        assert "Bank details" in data and "Account 123" in data


def test_a_hidden_details_section_still_places_the_text_block(ready: None) -> None:
    data = strings(
        sample(
            "leave.application_pdf",
            sections={"details": {"visible": False}},
            texts=[{"title": "Note", "body": "Hello", "position": "after_details"}],
        )
    )
    assert "Hello" in data and "Leave type" not in data


# --- the API ------------------------------------------------------------------------------------


def test_kinds_carry_their_schema_and_the_design_carries_documents(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    listing = admin.get(V + "printing/kinds").json()
    invoice = next(k for k in listing if k["key"] == "sales.invoice")
    assert [s["key"] for s in invoice["sections"]][:2] == ["title_block", "party"]
    assert {c["key"]: c["can_hide"] for c in invoice["columns"]}["amount"] is False
    assert invoice["defaults"]["layout"] == "classic"
    assert invoice["limits"]["text_blocks"] == 5 and "modern" in invoice["layouts"]
    assert admin.get(V + "printing/design").json()["settings"]["documents"] == {}
    put = admin.put(
        V + "printing/design",
        {"settings": {"documents": {"sales.invoice": {"layout": "modern"}}}},
        format="json",
    )
    assert put.status_code == 200, put.content
    assert put.json()["settings"]["documents"]["sales.invoice"]["layout"] == "modern"
    bad = admin.put(
        V + "printing/design",
        {"settings": {"documents": {"sales.invoice": {"columns": {"amount": {"visible": False}}}}}},
        format="json",
    )
    assert bad.status_code == 400
    assert bad.json()["error"]["details"][0]["code"] == "REQUIRED_COLUMN"


def test_the_preview_takes_the_draft_documents(sw: SalesWorld) -> None:
    import json
    from urllib.parse import quote

    admin = sw.client("dan")
    doc = json.dumps({"sections": {"party": {"label": "Customer"}}, "layout": "modern"})
    response = admin.get(V + f"printing/preview?kind=sales.invoice&doc={quote(doc)}")
    assert response.status_code == 200, response.content
    assert "Customer" in strings(response.content) and "Bill to" not in strings(response.content)
    posted = admin.post(
        V + "printing/preview",
        {"kind": "sales.invoice", "settings": {"documents": {"sales.invoice": json.loads(doc)}}},
        format="json",
    )
    assert posted.content == response.content
    assert admin.get(V + "printing/preview?kind=sales.invoice&doc=%7B").status_code == 400
    # the draft is not saved
    assert admin.get(V + "printing/design").json()["settings"]["documents"] == {}


def test_the_pdf_can_be_shown_in_the_applications_own_frame(sw: SalesWorld) -> None:
    response = sw.client("dan").get(V + "printing/preview?kind=sales.invoice")
    policy = response["Content-Security-Policy"]
    assert "object-src 'self'" in policy and "frame-ancestors 'self'" in policy
    assert "sandbox" not in policy and "script" not in policy
    assert response["X-Frame-Options"] == "SAMEORIGIN"


def test_the_audit_log_keeps_the_choices_but_not_the_words(sw: SalesWorld) -> None:
    secret = "Account 4455-9988-1234 at Example Bank"
    response = sw.client("dan").put(
        V + "printing/design",
        {
            "settings": {
                "documents": {
                    "sales.invoice": {
                        "texts": [{"title": "Bank details", "body": secret, "position": "end"}]
                    }
                }
            }
        },
        format="json",
    )
    assert response.status_code == 200
    entry = AuditEntry.objects.filter(action="print_design.update").latest("at")
    text = str(entry.changes)
    assert secret not in text and "4455" not in text
    assert "Bank details" in text and f"'length': {len(secret)}" in text


# --- versions -----------------------------------------------------------------------------------


def test_an_issued_invoice_keeps_its_version_after_a_per_kind_change(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    sw.exec("dina")
    issued = sw.issued()
    version = fetch_invoice(issued.pk).print_design_version
    before = services.current().pk
    assert version == before
    admin.put(
        V + "printing/design",
        {
            "settings": {
                "documents": {
                    "sales.invoice": {
                        "layout": "modern",
                        "sections": {"party": {"label": "Customer"}},
                        "columns": {"discount": {"visible": False}},
                    }
                }
            }
        },
        format="json",
    )
    assert services.current().pk != before
    again = strings(pdfdocs.render(fetch_invoice(issued.pk)))
    assert "Bill to" in again and "Customer" not in again and "Discount" in again
    newer = sw.issued()
    new_text = strings(pdfdocs.render(fetch_invoice(newer.pk)))
    assert "Customer" in new_text and "Bill to" not in new_text
    # quotations are another kind: untouched
    assert "Prepared for" in strings(pdfdocs.render(sw.quote()))
