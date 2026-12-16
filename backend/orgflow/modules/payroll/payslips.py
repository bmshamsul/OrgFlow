"""Payslips: the PDF, publishing and the lists employees and payroll staff read (PAY-09, NTF-07).

The PDF is written from the stored run line and its items, never from today's structure or salary,
so a payslip never changes after the run is finalized (BR-54, BR-55). It is stored through the
files service (purpose ``payroll.payslip``) and its access follows the payslip record (BR-91): the
employee sees their own; others need ``payroll.payslip.view`` reaching the employee.
"""

import calendar
from collections.abc import Iterable
from decimal import Decimal
from typing import Any

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.common.pdf import Pdf, text_width
from orgflow.modules.accounts.interface import active_users_for_employees
from orgflow.modules.files import interface as files
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.payroll.models import PayrollRun, Payslip, RunLine

MODULE = "payroll"
PURPOSE = "payroll.payslip"
OWNER_TYPE = "payroll.payslip"
LINK = "/payroll/payslips"
LEFT, RIGHT, TOP, BOTTOM = 50.0, 545.0, 790.0, 60.0


def month_name(year: int, month: int) -> str:
    return f"{calendar.month_name[month]} {year}"


def _amount(value: Decimal, currency: str) -> str:
    return f"{currency} {value:,.2f}".strip()


def _fit(text: str, size: float, width: float, *, bold: bool = False) -> str:
    """``text`` shortened with an ellipsis when it would not fit in ``width`` points."""
    if text_width(text, size, bold=bold) <= width:
        return text
    while text and text_width(text + "...", size, bold=bold) > width:
        text = text[:-1]
    return text + "..."


def render_pdf(line: RunLine) -> bytes:
    """The payslip of one run line as PDF bytes."""
    run = line.run
    employee = line.employee
    organization = get_organization()
    currency = run.currency or organization.base_currency
    period = run.period
    pdf = Pdf(
        f"Payslip {month_name(period.year, period.month)} {employee.employee_code}",
        created=run.finalized_at or clock.now(),
    )
    page = pdf.new_page()
    page.text(LEFT, TOP, organization.name, size=16, bold=True)
    page.text(LEFT, TOP - 20, f"Payslip for {month_name(period.year, period.month)}", size=12)
    page.line(LEFT, TOP - 30, RIGHT, TOP - 30, width=1)
    y = TOP - 52
    details = (
        ("Employee", employee.full_name),
        ("Employee code", employee.employee_code),
        ("Department", employee.department.name if employee.department else "-"),
        ("Branch", employee.branch.name if employee.branch else "-"),
        ("Job title", employee.job_title or "-"),
    )
    for label, value in details:
        page.text(LEFT, y, label, size=9)
        page.text(LEFT + 100, y, _fit(value, 10, 330), size=10, bold=True)
        y -= 15
    right = (
        ("Calendar days", f"{line.calendar_days}"),
        ("Days employed", f"{line.employed_days}"),
        ("Working days", f"{line.working_days.normalize():f}"),
        ("Unpaid leave days", f"{line.unpaid_days.normalize():f}"),
        ("Absent days", f"{line.absent_days.normalize():f}"),
    )
    ry = TOP - 52
    for label, value in right:
        page.text(RIGHT - 70, ry, label, size=9, align="right")
        page.text(RIGHT, ry, value, size=9, align="right")
        ry -= 15
    y -= 12
    items = list(line.items.all())
    y = _table(pdf, page, y, "Earnings", [i for i in items if i.kind == "earning"], currency)
    page = pdf.pages[-1]
    y = _table(
        pdf, page, y - 8, "Deductions", [i for i in items if i.kind == "deduction"], currency
    )
    page = pdf.pages[-1]
    if y < BOTTOM + 90:
        page = pdf.new_page()
        y = TOP
    page.line(LEFT, y + 6, RIGHT, y + 6, width=0.5)
    for caption, total, strong in (
        ("Gross pay", line.gross, False),
        ("Total deductions", line.deductions, False),
        ("Net pay", line.net, True),
    ):
        y -= 16
        page.text(RIGHT - 130, y, caption, size=11 if strong else 10, bold=strong, align="right")
        page.text(
            RIGHT,
            y,
            _amount(total, currency),
            size=11 if strong else 10,
            bold=strong,
            align="right",
        )
    page.text(
        LEFT,
        BOTTOM - 20,
        "This is a computer generated payslip and needs no signature.",
        size=8,
    )
    return pdf.render()


def _table(pdf: Pdf, page: Any, y: float, title: str, items: Iterable[Any], currency: str) -> float:
    rows = list(items)
    if y < BOTTOM + 60:
        page = pdf.new_page()
        y = TOP
    page.text(LEFT, y, title, size=11, bold=True)
    page.line(LEFT, y - 4, RIGHT, y - 4, width=0.5)
    y -= 18
    if not rows:
        page.text(LEFT + 4, y, "None", size=9)
        return y - 14
    for item in rows:
        if y < BOTTOM + 40:
            page = pdf.new_page()
            y = TOP
        page.text(LEFT + 4, y, _fit(item.name, 10, 250), size=10)
        page.text(LEFT + 260, y, _fit(item.basis, 7, 170), size=7)
        page.text(RIGHT, y, _amount(item.amount, currency), size=10, align="right")
        y -= 14
    return y


def publish_pending(run: PayrollRun, user: Any) -> int:
    """Generate and store the payslips of lines that have none yet. Each line is its own
    transaction, so a retry after a failure continues where it stopped; a person is told once."""
    done = 0
    lines = RunLine.objects.filter(run=run).exclude(payslip__published_at__isnull=False)
    for line_id in list(lines.values_list("pk", flat=True)):
        with transaction.atomic():
            line = (
                RunLine.objects.select_for_update(of=("self",))
                .select_related(
                    "run", "run__period", "employee", "employee__department", "employee__branch"
                )
                .prefetch_related("items")
                .get(pk=line_id)
            )
            payslip, _ = Payslip.objects.get_or_create(run_line=line)
            if payslip.published_at is not None:
                continue
            period = line.run.period
            content = render_pdf(line)
            stored = files.upload(
                user=user,
                purpose=PURPOSE,
                filename=f"payslip-{period.label}-{line.employee.employee_code}.pdf",
                content=content,
            )
            files.link(
                stored.pk,
                user=user,
                owner_module=MODULE,
                owner_type=OWNER_TYPE,
                owner_id=payslip.pk,
                purpose=PURPOSE,
            )
            payslip.file_id = stored.pk
            payslip.published_at = clock.now()
            recipients = active_users_for_employees([line.employee_id])
            if recipients:
                try:
                    notify(
                        recipients,
                        source_module=MODULE,
                        kind="payroll.payslip_published",
                        title=f"Your payslip for {month_name(period.year, period.month)} is ready",
                        link=f"{LINK}/{payslip.pk}",
                        subject_type="payroll.payslip",
                        subject_id=payslip.pk,
                    )
                    payslip.notified_at = clock.now()
                except (ModuleDisabled, FeatureDisabled):
                    pass  # in-app notifications are switched off (BR-98): the payslip still exists
            payslip.save()
            done += 1
    return done


def payslips_of(employee_id: Any) -> Any:
    """Published payslips of one employee, newest month first."""
    return (
        Payslip.objects.filter(run_line__employee_id=employee_id, published_at__isnull=False)
        .select_related(
            "run_line__run__period",
            "run_line__employee__department",
            "run_line__employee__branch",
        )
        .order_by("-run_line__run__period__year", "-run_line__run__period__month")
    )


def get_payslip(payslip_id: Any) -> Payslip | None:
    try:
        return (
            Payslip.objects.select_related(
                "run_line__run__period",
                "run_line__employee__department",
                "run_line__employee__branch",
            )
            .prefetch_related("run_line__items")
            .filter(pk=payslip_id, published_at__isnull=False)
            .first()
        )
    except Exception:  # not a UUID
        return None


def publish_status(run: PayrollRun) -> dict[str, int]:
    total = RunLine.objects.filter(run=run).count()
    published = Payslip.objects.filter(run_line__run=run, published_at__isnull=False).count()
    return {"total": total, "published": published, "pending": total - published}
