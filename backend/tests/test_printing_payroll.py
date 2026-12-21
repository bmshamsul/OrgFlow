"""Payslips drawn with the company print design: the letterhead of the employee's branch, the
footer, page numbers, and no status watermark."""

from typing import Any

import pytest

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.organization.models import Branch, Organization
from orgflow.modules.payroll import payslips
from orgflow.modules.payroll.models import RunLine
from orgflow.modules.printing import services
from tests.pay_world import PayWorld
from tests.test_pdf import strings

pytestmark = pytest.mark.django_db
V = "/api/v1/"


def line_of(pw: PayWorld, run: Any, name: str = "dina") -> RunLine:
    return (
        RunLine.objects.select_related("run__period", "employee__department", "employee__branch")
        .prefetch_related("items")
        .get(run=run, employee=pw.emp(name))
    )


def test_a_payslip_has_the_letterhead_of_the_branch_the_person_worked_in(pw: PayWorld) -> None:
    Organization.objects.update(name="ZOJE Trading", address="Head Office Road", phone="+880 2 111")
    run = pw.new_run()
    line = line_of(pw, run)
    assert line.branch_id is not None
    Branch.objects.filter(pk=line.branch_id).update(address="12 Branch Street", phone="+880 31 222")
    text = strings(payslips.render_pdf(line))
    assert "ZOJE Trading" in text
    assert "12 Branch Street" in text and "+880 31 222" in text
    assert "Head Office Road" not in text
    assert "Payslip for February 2031" in text and "Net pay" in text


def test_a_payslip_follows_the_current_design_footer_numbers_and_has_no_watermark(
    pw: PayWorld,
) -> None:
    admin = pw.lw.client("dan")
    response = admin.put(
        V + "printing/design",
        {"settings": {"footer_text": "Payslips are confidential - {company}", "paper": "letter"}},
        format="json",
    )
    assert response.status_code == 200
    run = pw.new_run()
    data = payslips.render_pdf(line_of(pw, run))
    text = strings(data)
    assert any(t.startswith("Payslips are confidential - ") for t in text)
    assert "Page 1 of 1" in text
    assert b"[0 0 612.00 792.00]" in data
    assert b"/ExtGState" not in data  # no status mark on a payslip
    assert AuditEntry.objects.filter(action="print_design.update").count() == 1
    # Saving the design again changes the next payslip (payslips use the current design).
    services.update({"footer_text": "New wording"}, user=pw.lw.user("dan"))
    assert "New wording" in strings(payslips.render_pdf(line_of(pw, run)))


def test_the_payslip_is_in_the_preview_kinds_and_sample_only(pw: PayWorld) -> None:
    admin = pw.lw.client("dan")
    kinds = {k["key"] for k in admin.get(V + "printing/kinds").json()}
    assert "payroll.payslip_pdf" in kinds
    pw.new_run()
    response = admin.post(V + "printing/preview", {"kind": "payroll.payslip_pdf"}, format="json")
    assert response.status_code == 200
    text = strings(response.content)
    assert "Sample Employee" in text and "Payslip for January 2030" in text
    assert pw.lw.w.employees["dina"].first_name not in " ".join(text)


def test_a_long_payslip_repeats_the_running_header(pw: PayWorld) -> None:
    from orgflow.modules.payroll import runs

    run = pw.new_run(calculate=False)
    for i in range(70):
        runs.add_adjustment(
            run.pk,
            {
                "employee_id": str(pw.emp("dina").pk),
                "kind": "earning",
                "label": f"Extra item {i:02d}",
                "amount": "1",
            },
        )
    runs.calculate_now(run.pk)
    text = strings(payslips.render_pdf(line_of(pw, run)))
    assert text.count("Payslip February 2031") >= 2  # the running title on the later pages
    assert text.count("Net pay") == 1 and any(t.startswith("Page 2 of ") for t in text)
