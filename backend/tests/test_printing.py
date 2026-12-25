"""The company print design: settings and their validation, versions and audit, who may change
it, the sample preview (never real records), the logo, and quotations and invoices drawn with it
(letterhead, branch address, footer, page numbers, status watermarks, the version an issued invoice
keeps)."""

import re
import threading
from collections.abc import Callable
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common import pdf
from orgflow.common.errors import ModuleDisabled, ValidationFailed
from orgflow.modules.accounts.roles import assign_owner_as_system
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import override
from orgflow.modules.organization.models import Branch, Organization
from orgflow.modules.printing import design, services
from orgflow.modules.printing import interface as printing
from orgflow.modules.printing.models import PrintDesign, PrintDesignVersion
from orgflow.modules.sales import invoices, pdfdocs
from tests.sales_world import SalesWorld, V, fetch_invoice
from tests.test_pdf import strings
from tests.test_pdf_engine import jpeg, png

pytestmark = pytest.mark.django_db
DESIGN = V + "printing/design"


def settings_body(client: Any) -> dict[str, Any]:
    response = client.get(DESIGN)
    assert response.status_code == 200, response.content
    body: dict[str, Any] = response.json()
    return body


def save(client: Any, **changes: Any) -> Any:
    return client.put(DESIGN, {"settings": changes}, format="json")


# --- validation -----------------------------------------------------------------------------------


def problems(**data: Any) -> dict[str, str]:
    with pytest.raises(ValidationFailed) as caught:
        design.validate(data)
    return {d["field"]: d["code"] for d in caught.value.details}


def test_the_defaults_are_valid_and_complete() -> None:
    assert design.validate({}) == design.DEFAULTS
    assert design.DEFAULTS["font_family"] == "helvetica" and design.DEFAULTS["paper"] == "a4"


def test_valid_values_are_accepted_and_normalised() -> None:
    result = design.validate(
        {
            "accent_color": "#0f766e",
            "font_family": "times",
            "base_font_size": 12,
            "paper": "letter",
            "margin_mm": 30,
            "table_style": "shaded",
            "watermark_mode": "text",
            "watermark_text": "  Sample  ",
            "watermark_angle": -90,
            "watermark_opacity": 0.3,
            "footer_text": "{company} printed {date}\nPage {page} of {pages}",
            "show_website": True,
        }
    )
    assert result["accent_color"] == "#0F766E" and result["watermark_text"] == "Sample"
    assert result["paper"] == "letter" and result["watermark_opacity"] == 0.3


@pytest.mark.parametrize("color", ["red", "#12345", "#GGGGGG", "123456", "#1234567", "", 5, None])
def test_a_colour_must_be_six_hex_digits(color: Any) -> None:
    assert problems(accent_color=color) == {"accent_color": "INVALID"}
    assert problems(text_color=color) == {"text_color": "INVALID"}


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("base_font_size", 8),
        ("base_font_size", 13),
        ("base_font_size", 10.5),
        ("margin_mm", 9),
        ("margin_mm", 31),
        ("logo_height", 19),
        ("logo_height", 121),
        ("watermark_size", 19),
        ("watermark_angle", 91),
        ("watermark_angle", -91),
        ("watermark_opacity", 0.02),
        ("watermark_opacity", 0.31),
        ("watermark_opacity", "0.1"),
        ("margin_mm", True),
    ],
)
def test_numbers_have_ranges(field: str, bad: Any) -> None:
    assert problems(**{field: bad}) == {field: "OUT_OF_RANGE"}


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("font_family", "comic"),
        ("paper", "legal"),
        ("table_style", "grid"),
        ("logo_position", "top"),
        ("watermark_mode", "image"),
    ],
)
def test_choices_are_fixed_lists(field: str, bad: str) -> None:
    assert problems(**{field: bad}) == {field: "INVALID"}


def test_switches_must_be_booleans_and_unknown_settings_are_refused() -> None:
    assert problems(show_address="yes") == {"show_address": "INVALID"}
    assert problems(show_address=1) == {"show_address": "INVALID"}
    assert problems(nonsense=1) == {"nonsense": "UNKNOWN"}


def test_footer_placeholders_are_limited() -> None:
    assert problems(footer_text="Hello {name}") == {"footer_text": "INVALID_PLACEHOLDER"}
    assert problems(footer_text="Open { brace") == {"footer_text": "INVALID_PLACEHOLDER"}
    assert problems(footer_text="Close }") == {"footer_text": "INVALID_PLACEHOLDER"}
    for good in ("{company}", "{date}", "{page}", "{pages}", "No placeholders", ""):
        assert design.validate({"footer_text": good})["footer_text"] == good


def test_text_is_cleaned_and_limited() -> None:
    assert design.validate({"company_name": "A\nB\x00C"})["company_name"] == "A BC"
    assert design.validate({"header_text": "a\r\nb"})["header_text"] == "a\nb"
    assert problems(company_name="x" * 201) == {"company_name": "INVALID"}
    assert problems(footer_text="x" * 501) == {"footer_text": "INVALID"}
    assert problems(watermark_text="x" * 41) == {"watermark_text": "INVALID"}
    assert problems(tax_id=5) == {"tax_id": "INVALID"}


def test_every_problem_is_listed_and_the_logo_cannot_be_set_by_a_draft() -> None:
    assert problems(accent_color="x", margin_mm=1, paper="x") == {
        "accent_color": "INVALID",
        "margin_mm": "OUT_OF_RANGE",
        "paper": "INVALID",
    }
    assert design.validate({"logo_file_id": "anything"})["logo_file_id"] is None


# --- who may change the design ------------------------------------------------------------------


def test_the_administrator_and_the_owner_may_and_nobody_else(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    assert settings_body(admin)["number"] == 1
    owner_user = sw.user("alice")
    assign_owner_as_system(owner_user.email)
    owner = sw.client("alice")
    assert save(owner, accent_color="#0F766E").status_code == 200
    assert save(admin, footer_text="Thanks").status_code == 200
    # An employee, someone with sales rights and a finance person with a role that has none.
    sw.exec("dina")
    sw.grant("bob", ("sales.invoice.view", "organization"), ("payroll.run.view", "organization"))
    for name in ("dina", "bob", "carol"):
        client = sw.client(name)
        calls: list[Callable[[Any], Any]] = [
            lambda c: c.get(DESIGN),
            lambda c: c.put(DESIGN, {"settings": {}}, format="json"),
            lambda c: c.post(DESIGN + "/reset"),
            lambda c: c.delete(DESIGN + "/logo"),
            lambda c: c.get(DESIGN + "/versions"),
            lambda c: c.get(V + "printing/kinds"),
            lambda c: c.get(V + "printing/preview?kind=sales.invoice"),
            lambda c: c.post(V + "printing/preview", {"kind": "sales.invoice"}, format="json"),
        ]
        for call in calls:
            response = call(client)
            assert response.status_code == 403, (name, response.content)
            assert response.json()["error"]["code"] == "PERMISSION_DENIED"


# --- versions and audit -------------------------------------------------------------------------


def test_every_save_is_a_new_immutable_version_with_an_audit_entry(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    first = settings_body(admin)
    assert first["number"] == 1 and first["settings"]["accent_color"] == "#1D4ED8"
    before = AuditEntry.objects.filter(action="print_design.update").count()
    second = save(admin, accent_color="#0f766e", footer_text="Thank you").json()
    assert second["number"] == 2 and second["version"] != first["version"]
    assert second["settings"]["accent_color"] == "#0F766E"
    entry = AuditEntry.objects.filter(action="print_design.update").latest("at")
    assert AuditEntry.objects.filter(action="print_design.update").count() == before + 1
    assert entry.actor_user_id == sw.user("dan").pk and entry.module == "printing"
    assert entry.changes == {
        "accent_color": {"old": "#1D4ED8", "new": "#0F766E"},
        "footer_text": {"old": "", "new": "Thank you"},
    }
    assert entry.context == {"version": 2}
    # Saving what is already there makes no new version and no entry.
    again = save(admin, accent_color="#0F766E").json()
    assert again["version"] == second["version"]
    assert AuditEntry.objects.filter(action="print_design.update").count() == before + 1
    # The old version is intact.
    assert PrintDesignVersion.objects.get(number=1).settings["accent_color"] == "#1D4ED8"
    rows = admin.get(DESIGN + "/versions").json()
    assert [r["number"] for r in rows] == [2, 1]
    assert rows[0]["created_by"] and rows[1]["created_by"] is None


def test_a_refused_save_changes_nothing(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    response = save(admin, accent_color="blue", margin_mm=99)
    assert response.status_code == 400
    codes = {d["field"]: d["code"] for d in response.json()["error"]["details"]}
    assert codes == {"accent_color": "INVALID", "margin_mm": "OUT_OF_RANGE"}
    assert settings_body(admin)["number"] == 1


def test_reset_makes_the_defaults_a_new_version(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    save(admin, font_family="courier", paper="letter")
    body = admin.post(DESIGN + "/reset").json()
    assert body["number"] == 3 and body["settings"] == design.DEFAULTS
    assert body["note"] == "Reset to default"
    assert AuditEntry.objects.filter(action="print_design.reset").exists()


def test_the_design_exists_even_when_the_tables_were_emptied(sw: SalesWorld) -> None:
    PrintDesign.objects.all().delete()
    PrintDesignVersion.objects.all().delete()
    assert settings_body(sw.client("dan"))["number"] == 1


@pytest.mark.django_db(transaction=True)
def test_saving_works_for_the_runtime_role_that_cannot_update_versions(
    sw: SalesWorld, settings: Any
) -> None:
    """Versions are append-only for the application's database role (migration printing.0001); the
    save locks only the design row and inserts a new version."""
    user = sw.user("dan")
    state: list[Any] = []

    def work() -> None:
        from django.db import connections

        wrapper = connections["default"]
        wrapper.settings_dict = {**wrapper.settings_dict, "USER": settings.ORGFLOW_DB_APP_ROLE}
        try:
            state.append(services.update({"footer_text": "As the app"}, user=user).number)
            version = PrintDesignVersion.objects.get(number=1)
            version.note = "edited"
            try:
                version.save()
            except Exception as exc:  # noqa: BLE001
                state.append(type(exc).__name__)
        except Exception as exc:  # noqa: BLE001
            state.append(exc)
        finally:
            connection.close()

    thread = threading.Thread(target=work)
    thread.start()
    thread.join()
    assert state[0] == 2 and state[1] == "ProgrammingError", state


# --- the preview ---------------------------------------------------------------------------------


def enable_payroll() -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)


def test_kinds_list_the_documents_of_enabled_modules(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    keys = [k["key"] for k in admin.get(V + "printing/kinds").json()]
    assert keys == ["leave.application_pdf", "sales.invoice", "sales.quotation"]
    enable_payroll()
    labels = {k["key"]: k["label"] for k in admin.get(V + "printing/kinds").json()}
    assert labels == {
        "leave.application_pdf": "Leave application",
        "payroll.payslip_pdf": "Payslip",
        "payroll.settlement_pdf": "Final settlement statement",
        "sales.invoice": "Invoice",
        "sales.quotation": "Quotation",
    }


def test_the_preview_works_for_every_registered_kind_and_reads_no_real_record(
    sw: SalesWorld,
) -> None:
    enable_payroll()
    sw.exec("dina")
    sw.issued()  # real documents exist: the preview must not touch them
    admin = sw.client("dan")
    kinds = [k["key"] for k in admin.get(V + "printing/kinds").json()]
    assert len(kinds) == 5  # Leave is on in this world too
    forbidden = re.compile(
        r"\b(sales_(invoice|quotation|party|invoiceline|quotationline|invoicepayment)"
        r"|payroll_(runline|runlineitem|payslip|payrollrun)|leave_(leaveapplication|leaveledgerentry)"
        r"|people_employee)\b"
    )
    for kind in kinds:
        with CaptureQueriesContext(connection) as queries:
            response = admin.post(V + "printing/preview", {"kind": kind}, format="json")
        assert response.status_code == 200, (kind, response.content)
        assert response["Content-Type"] == "application/pdf"
        assert response["Content-Disposition"].startswith("inline")
        assert response.content.startswith(b"%PDF-1.4")
        touched = [q["sql"] for q in queries if forbidden.search(q["sql"])]
        assert not touched, (kind, touched)
        text = strings(response.content)
        assert "Example Garments Ltd" in text or "Sample Employee" in text


def test_the_preview_shows_unsaved_settings_and_saves_nothing(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    response = admin.post(
        V + "printing/preview",
        {
            "kind": "sales.invoice",
            "settings": {
                "footer_text": "Draft footer {company}",
                "accent_color": "#0F766E",
                "font_family": "courier",
                "paper": "letter",
            },
            "status_label": "PAID",
        },
        format="json",
    )
    assert response.status_code == 200
    data = response.content
    assert "Draft footer Example" in strings(data)
    assert b"/BaseFont /Courier" in data and b"[0 0 612.00 792.00]" in data
    assert b"0.06 0.46 0.43 rg" in data  # the accent colour
    assert "PAID" in strings(data)
    assert settings_body(admin)["number"] == 1  # nothing was saved


def test_the_preview_refuses_bad_drafts_and_unknown_kinds(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    bad = admin.post(
        V + "printing/preview",
        {"kind": "sales.invoice", "settings": {"accent_color": "nope"}},
        format="json",
    )
    assert bad.status_code == 400
    assert admin.post(V + "printing/preview", {"kind": "no.such"}, format="json").status_code == 404
    assert admin.post(V + "printing/preview", {}, format="json").status_code == 400
    assert admin.get(V + "printing/preview").status_code == 400
    assert admin.get(V + "printing/preview?kind=sales.invoice&bogus=1").status_code == 400
    # Payroll is off in this world, so its sample is not available.
    gone = admin.post(V + "printing/preview", {"kind": "payroll.payslip_pdf"}, format="json")
    assert gone.status_code == 403 and gone.json()["error"]["code"] == "MODULE_DISABLED"


def test_the_preview_can_also_be_asked_with_query_parameters(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    response = admin.get(
        V + "printing/preview?kind=sales.quotation&accent_color=%230F766E&show_page_numbers=false"
        "&margin_mm=20&watermark_mode=text&watermark_text=SAMPLE&watermark_opacity=0.2"
        "&footer_text=Query%20footer"
    )
    assert response.status_code == 200
    text = strings(response.content)
    assert "Query footer" in text and "SAMPLE" in text
    assert not any(t.startswith("Page ") for t in text)
    assert response["X-Frame-Options"] == "SAMEORIGIN"
    assert response["Cache-Control"] == "private, no-store"


# --- the logo -------------------------------------------------------------------------------------


def upload(client: Any, name: str, content: bytes) -> Any:
    return client.post(
        DESIGN + "/logo", {"file": SimpleUploadedFile(name, content)}, format="multipart"
    )


RGB_ROWS = [bytes([200, 30, 30] * 4) for _ in range(4)]


def test_a_png_and_a_jpeg_logo_are_stored_and_drawn(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    sw.exec("dina")
    quote = sw.quote()
    for name, content, kind in (
        ("logo.png", png(4, 4, 2, RGB_ROWS, bpp=3), "png"),
        ("logo.jpg", jpeg(60, 30), "jpeg"),
    ):
        response = upload(admin, name, content)
        assert response.status_code == 200, response.content
        body = response.json()
        file_id = body["settings"]["logo_file_id"]
        assert file_id and "Logo" in body["note"]
        data = pdfdocs.render(quote)
        assert b"/Subtype /Image" in data and b"/Im1 Do" in data
        if kind == "jpeg":
            assert b"/Filter /DCTDecode" in data
        # The logo file is not readable by anybody else.
        assert sw.client("dina").get(f"{V}files/{file_id}").status_code == 404


def test_an_rgba_logo_gets_a_soft_mask(sw: SalesWorld) -> None:
    rows = [bytes([10, 20, 30, 200] * 4) for _ in range(4)]
    assert upload(sw.client("dan"), "logo.png", png(4, 4, 6, rows, bpp=4)).status_code == 200
    sw.exec("dina")
    assert b"/SMask" in pdfdocs.render(sw.quote())


@pytest.mark.parametrize(
    ("name", "content", "code"),
    [
        (
            "logo.svg",
            b"<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>",
            "TYPE_NOT_ALLOWED",
        ),
        ("logo.webp", b"RIFF\x00\x00\x00\x00WEBPVP8 ", "TYPE_NOT_ALLOWED"),
        ("logo.gif", b"GIF89a\x01\x00\x01\x00", "TYPE_NOT_ALLOWED"),
        ("logo.png", b"not a picture", "TYPE_NOT_ALLOWED"),
        ("logo.png", b"", "EMPTY"),
        ("logo.jpg", b"\xff\xd8\xff" + bytes(2 * 1024 * 1024), "FILE_TOO_LARGE"),
    ],
)
def test_other_files_are_refused_as_a_logo(
    sw: SalesWorld, name: str, content: bytes, code: str
) -> None:
    admin = sw.client("dan")
    response = upload(admin, name, content)
    assert response.status_code == 400, response.content
    assert response.json()["error"]["details"][0]["code"] == code
    assert settings_body(admin)["settings"]["logo_file_id"] is None


def test_a_logo_needs_the_right_and_can_be_removed(sw: SalesWorld) -> None:
    assert upload(sw.client("carol"), "logo.jpg", jpeg(10, 10)).status_code == 403
    admin = sw.client("dan")
    assert admin.post(DESIGN + "/logo", {}, format="multipart").status_code == 400
    upload(admin, "logo.jpg", jpeg(10, 10))
    removed = admin.delete(DESIGN + "/logo").json()
    assert removed["settings"]["logo_file_id"] is None and removed["note"] == "Logo removed"
    sw.exec("dina")
    assert b"/Subtype /Image" not in pdfdocs.render(sw.quote())


def test_the_logo_can_be_the_watermark(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    upload(admin, "logo.jpg", jpeg(40, 40))
    save(
        admin,
        watermark_mode="logo",
        watermark_opacity=0.08,
        logo_height=20,
        status_watermarks=False,
    )
    sw.exec("dina")
    data = pdfdocs.render(sw.quote())
    assert data.count(b"/Subtype /Image") == 1  # one picture, drawn twice
    assert data.count(b"Do Q") >= 2 and b"/ca 0.080" in data


def test_an_unreadable_logo_does_not_stop_a_document(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    upload(admin, "logo.jpg", jpeg(10, 10))
    from orgflow.modules.files.models import FileObject

    FileObject.objects.filter(purpose="printing.logo").update(status="purged")
    sw.exec("dina")
    assert pdfdocs.render(sw.quote()).startswith(b"%PDF-1.4")


# --- quotations and invoices ----------------------------------------------------------------------


def test_the_header_names_the_company_and_the_branch_of_the_document(sw: SalesWorld) -> None:
    Organization.objects.update(
        name="ZOJE Trading",
        address="Head Office Road, Dhaka",
        phone="+880 2 111",
        email="info@zoje.test",
    )
    sw.exec("dina")
    quote = sw.quote()
    assert quote.branch_id is not None
    Branch.objects.filter(pk=quote.branch_id).update(
        address="12 Branch Street, Chattogram", phone="+880 31 222"
    )
    text = strings(pdfdocs.render(quote))
    assert "ZOJE Trading" in text
    assert "12 Branch Street, Chattogram" in text and "+880 31 222" in text
    assert "Head Office Road, Dhaka" not in text and "+880 2 111" not in text
    assert "info@zoje.test" in text
    # A branch without an address falls back to the head office.
    Branch.objects.filter(pk=quote.branch_id).update(address="", phone="")
    again = strings(pdfdocs.render(quote))
    assert "Head Office Road, Dhaka" in again and "+880 2 111" in again


def test_the_design_controls_what_the_header_shows(sw: SalesWorld) -> None:
    Organization.objects.update(
        name="ZOJE Trading",
        address="Head Office Road",
        phone="+880 2 111",
        website="https://zoje.test",
    )
    admin = sw.client("dan")
    save(
        admin,
        company_name="ZOJE Sewing Machinery",
        tax_id="BIN 77",
        show_address=False,
        show_phone=False,
        show_email=False,
        show_website=True,
        header_text="Authorised dealer\nSince 1999",
        logo_position="center",
    )
    sw.exec("dina")
    text = strings(pdfdocs.render(sw.quote()))
    assert "ZOJE Sewing Machinery" in text and "ZOJE Trading" not in text
    assert "Authorised dealer" in text and "Since 1999" in text
    assert "https://zoje.test" in text and "Tax ID: BIN 77" in text
    assert "Head Office Road" not in text and "+880 2 111" not in text


def test_footer_text_placeholders_and_page_numbers(sw: SalesWorld) -> None:
    Organization.objects.update(name="ZOJE Trading")
    admin = sw.client("dan")
    save(
        admin,
        footer_text="{company} | printed {date}\nSecond footer line {page}/{pages}",
        show_printed_date=True,
    )
    sw.exec("dina")
    lines = [{"description": f"Item {n}", "quantity": "1", "unit_price": "1"} for n in range(1, 61)]
    data = pdfdocs.render(sw.quote(lines=lines))
    pages = len(re.findall(rb"/Type /Page /Parent", data))
    text = strings(data)
    assert pages >= 2
    assert "ZOJE Trading | printed 2031-03-03" in text
    assert f"Second footer line 1/{pages}" in text and f"Second footer line {pages}/{pages}" in text
    assert "Printed 2031-03-03" in text
    assert f"Page 1 of {pages}" in text
    save(admin, show_page_numbers=False)
    assert not any(t.startswith("Page ") for t in strings(pdfdocs.render(sw.quote(lines=lines))))


def test_look_settings_reach_the_document(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    save(
        admin,
        font_family="times",
        paper="letter",
        margin_mm=25,
        base_font_size=12,
        table_style="shaded",
    )
    sw.exec("dina")
    data = pdfdocs.render(sw.quote())
    assert b"/BaseFont /Times-Roman" in data and b"[0 0 612.00 792.00]" in data
    ops = data.decode("latin-1")
    assert "/F3 " in ops and "0.85 0.85 1.00 rg" not in ops  # accent tint differs from default blue
    assert re.search(r"/F[34] [\d.]+ Tf 70\.87 ", ops)  # text starts at the 25 mm margin


def test_automatic_status_watermarks(sw: SalesWorld) -> None:
    sw.exec("dina")
    sw.grant(
        "dina",
        ("sales.invoice.issue", "own"),
        ("sales.payment.record", "own"),
        ("sales.invoice.void", "own"),
    )

    def watermark(data: bytes, label: str) -> bool:
        return label in strings(data) and b"/ca 0.160" in data

    draft_quote = sw.quote()
    assert watermark(pdfdocs.render(draft_quote), "DRAFT")
    draft_invoice = sw.draft()
    assert watermark(pdfdocs.render(draft_invoice), "DRAFT")
    issued = sw.issued()
    assert b"/ca 0.160" not in pdfdocs.render(fetch_invoice(issued.pk))
    assert watermark(pdfdocs.render(fetch_invoice(issued.pk), copy=True), "COPY")
    total = str(fetch_invoice(issued.pk).total)
    invoices.record_payment(issued.pk, {"amount": total, "method": "cash"}, user=sw.user("dina"))
    assert watermark(pdfdocs.render(fetch_invoice(issued.pk)), "PAID")
    other = sw.issued()
    invoices.void(other.pk, {"reason": "Wrong customer"}, user=sw.user("dina"))
    assert watermark(pdfdocs.render(fetch_invoice(other.pk)), "VOID")
    # Switched off, no automatic mark is drawn.
    save(sw.client("dan"), status_watermarks=False)
    assert b"/ca 0.160" not in pdfdocs.render(draft_quote)


def test_a_configured_watermark_is_drawn_on_every_page(sw: SalesWorld) -> None:
    save(
        sw.client("dan"),
        watermark_mode="text",
        watermark_text="CONFIDENTIAL",
        watermark_angle=-45,
        watermark_opacity=0.05,
    )
    sw.exec("dina")
    lines = [{"description": f"Item {n}", "quantity": "1", "unit_price": "1"} for n in range(1, 61)]
    data = pdfdocs.render(fetch_invoice(sw.issued(lines=lines).pk))
    pages = len(re.findall(rb"/Type /Page /Parent", data))
    assert pages >= 2 and strings(data).count("CONFIDENTIAL") == pages
    assert b"/ca 0.050" in data and b"0.7071 -0.7071 0.7071 0.7071" in data


# --- the version an issued invoice keeps --------------------------------------------------------


def test_an_issued_invoice_keeps_the_design_it_was_issued_with(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    save(admin, footer_text="Footer ONE")
    sw.exec("dina")
    draft = sw.draft()
    quote = sw.quote()
    assert draft.print_design_version is None
    issued = sw.issued()
    version_one = fetch_invoice(issued.pk).print_design_version
    assert version_one == PrintDesignVersion.objects.get(number=2).pk == printing.current_version()
    save(admin, footer_text="Footer TWO", accent_color="#B91C1C", font_family="courier")
    again = pdfdocs.render(fetch_invoice(issued.pk))
    assert "Footer ONE" in strings(again) and "Footer TWO" not in strings(again)
    assert b"/Courier" not in again
    # Quotations and drafts follow the current design.
    assert "Footer TWO" in strings(pdfdocs.render(quote))
    assert "Footer TWO" in strings(pdfdocs.render(fetch_invoice(draft.pk)))
    # And a new invoice is issued with the new version.
    newer = sw.issued()
    assert fetch_invoice(newer.pk).print_design_version == printing.current_version() != version_one
    assert "Footer TWO" in strings(pdfdocs.render(fetch_invoice(newer.pk)))


def test_the_version_of_an_issued_invoice_cannot_be_changed(sw: SalesWorld) -> None:
    from django.db import DatabaseError, transaction

    sw.exec("dina")
    issued = sw.issued()
    other = PrintDesignVersion.objects.create(number=9, settings=dict(design.DEFAULTS))
    with pytest.raises(DatabaseError), transaction.atomic():
        type(fetch_invoice(issued.pk)).objects.filter(pk=issued.pk).update(
            print_design_version=other.pk
        )


def test_an_invoice_issued_before_designs_existed_uses_the_first_design(sw: SalesWorld) -> None:
    admin = sw.client("dan")
    sw.exec("dina")
    issued = sw.issued()
    with connection.cursor() as cursor:  # the guard would (rightly) refuse this change
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        cursor.execute("ALTER TABLE sales_invoice DISABLE TRIGGER USER")
        cursor.execute("UPDATE sales_invoice SET print_design_version = NULL")
        cursor.execute("ALTER TABLE sales_invoice ENABLE TRIGGER USER")
    save(admin, footer_text="Later footer")
    assert "Later footer" not in strings(pdfdocs.render(fetch_invoice(issued.pk)))


def test_the_pdf_route_downloads_with_the_design_and_copy_mark(sw: SalesWorld) -> None:
    save(sw.client("dan"), footer_text="Route footer")
    sw.exec("dina")
    sw.grant("dina", ("sales.invoice.issue", "own"))
    issued = sw.issued()
    client = sw.client("dina")
    plain = client.get(f"{V}sales/invoices/{issued.pk}/pdf")
    assert plain.status_code == 200 and "Route footer" in strings(plain.content)
    assert b"/ca 0.160" not in plain.content
    copy = client.get(f"{V}sales/invoices/{issued.pk}/pdf?copy=true")
    assert "COPY" in strings(copy.content)
    assert client.get(f"{V}sales/invoices/{issued.pk}/pdf?other=1").status_code == 400


# --- the module gate and the boundaries ---------------------------------------------------------


def test_rendering_is_gated_by_the_consuming_module(sw: SalesWorld) -> None:
    class Off:
        def is_module_enabled(self, key: str) -> bool:
            return key != "sales"

        def is_feature_enabled(self, key: str) -> bool:
            return not key.startswith("sales.")

    with override(state=Off()), pytest.raises(ModuleDisabled):
        printing.render("sales.invoice", lambda flow: None)


def test_a_kind_must_be_declared_by_its_module(sw: SalesWorld) -> None:
    from orgflow.modules.modules.gates import ConsumerNotDeclared

    with pytest.raises(ConsumerNotDeclared):
        printing.render("sales.unknown", lambda flow: None)
    with pytest.raises(ConsumerNotDeclared):
        printing.render("hr.letter", lambda flow: None)


def test_the_status_labels_have_colours() -> None:
    assert set(printing.STATUS_LABELS) == {"DRAFT", "COPY", "PAID", "VOID", "CANCELLED", "DECLINED"}
    assert all(0 <= c <= 1 for rgb in printing.STATUS_LABELS.values() for c in rgb)


def test_a_cancelled_quotation_says_so(sw: SalesWorld) -> None:
    from orgflow.modules.sales import quotations

    sw.exec("dina")
    quote = sw.quote()
    quotations.send(quote.pk, user=sw.user("dina"))
    quotations.cancel(quote.pk, user=sw.user("dina"))
    found = quotations.get_quotation(quote.pk)
    assert found is not None
    assert pdfdocs.status_label(found) == "CANCELLED"
    assert "CANCELLED" in strings(pdfdocs.render(found))


def test_pdf_module_has_no_trace_of_business_modules() -> None:
    import ast
    import pathlib

    root = pathlib.Path(pdf.__file__).parent.parent / "modules" / "printing"
    business = ("sales", "payroll", "finance", "hr", "leave", "attendance", "people")
    for path in root.rglob("*.py"):
        if "migrations" in path.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text())):
            names = []
            if isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            elif isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            for name in names:
                assert not any(name.startswith(f"orgflow.modules.{b}") for b in business), (
                    path,
                    name,
                )


def test_the_letterhead_carries_the_legal_name_and_the_branch_address() -> None:
    """Without a name in the design the letterhead uses the organization's legal name, and the
    document's office address and phone before the organization's."""
    from orgflow.modules.organization.models import Branch, Organization
    from orgflow.modules.printing import render as printing_render

    org = Organization.objects.first() or Organization.objects.create(
        name="ZOJE", country="BD", base_currency="BDT", timezone="Asia/Dhaka", language="en"
    )
    Organization.objects.filter(pk=org.pk).update(
        name="ZOJE", legal_name="ZOJE Sewing Machine Co., Ltd.", address="Head office road"
    )
    branch = Branch.objects.create(
        name="Chittagong Sales Office",
        code="CTGX",
        country="BD",
        address="Agrabad C/A, Chattogram",
        phone="+880 31 250 0200",
    )
    settings = printing_render.defaults() if hasattr(printing_render, "defaults") else None
    s = settings or {
        "company_name": "",
        "tax_id": "",
        "footer_text": "",
        "show_printed_date": False,
    }
    who = printing_render._identity(s, branch.pk, None)
    assert who["name"] == "ZOJE Sewing Machine Co., Ltd."
    assert who["address"] == "Agrabad C/A, Chattogram"
    assert who["phone"] == "+880 31 250 0200"
    assert printing_render._identity(s, None, None)["address"] == "Head office road"
