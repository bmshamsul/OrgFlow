"""Payslips: the PDF, publishing and the lists employees and payroll staff read (PAY-09, NTF-07).

The PDF is written from the stored run line and its items, never from today's structure or salary,
so a payslip never changes after the run is finalized (BR-54, BR-55). It is stored through the
files service (purpose ``payroll.payslip``) and its access follows the payslip record (BR-91): the
employee sees their own; others need ``payroll.payslip.view`` reaching the employee.
"""

import calendar
from collections.abc import Callable
from decimal import Decimal
from typing import Any

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.common.pdf import Flow
from orgflow.modules.accounts.interface import active_users_for_employees
from orgflow.modules.files import interface as files
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.payroll.models import PayrollRun, Payslip, RunLine
from orgflow.modules.printing import interface as printing

MODULE = "payroll"
PURPOSE = "payroll.payslip"
OWNER_TYPE = "payroll.payslip"
LINK = "/payroll/payslips"
PRINT_KIND = "payroll.payslip_pdf"


def month_name(year: int, month: int) -> str:
    return f"{calendar.month_name[month]} {year}"


def _amount(value: Decimal, currency: str) -> str:
    return f"{currency} {value:,.2f}".strip()


ITEM_DEFS = (
    printing.ColumnDef("description", "Description", 215, can_hide=False),
    printing.ColumnDef("basis", "Basis", 190),
    printing.ColumnDef("amount", "Amount", 90, can_hide=False, align="right"),
)
ITEM_COLUMNS = tuple(printing.pdf_columns(ITEM_DEFS))
NOTICE = "This is a computer generated payslip and needs no signature."
SECTIONS = (
    printing.SectionDef("title_block", "", can_hide=False, movable=False, labelled=False),
    printing.SectionDef("details", "", movable=False, labelled=False),
    printing.SectionDef("earnings", "Earnings", can_hide=False, movable=False),
    printing.SectionDef("deductions", "Deductions", can_hide=False, movable=False),
    printing.SectionDef("contributions", "Employer contributions (not paid out)", movable=False),
    printing.SectionDef("totals", "", can_hide=False, movable=False, labelled=False),
    printing.SectionDef("notice", NOTICE, movable=False),
)


def draw(
    flow: Flow,
    *,
    month: str,
    details: list[tuple[str, str]],
    days: list[tuple[str, str]],
    earnings: list[tuple[str, str, str]],
    deductions: list[tuple[str, str, str]],
    totals: list[tuple[str, str, bool]],
    contributions: list[tuple[str, str, str]] | None = None,
) -> None:
    """The body of a payslip below the letterhead (shared by real payslips and the preview)."""
    blocks = printing.blocks
    flow.running_title = f"Payslip {month}"

    def title(f: Flow, _label: str) -> None:
        if f.layout == "classic":
            f.paragraph(f"Payslip for {month}", size=12, bold=True)
            f.space(6)
        else:
            blocks.title_band(f, f"Payslip for {month}")

    def employee(f: Flow, _label: str) -> None:
        paired: list[tuple[str, str]] = []
        for n in range(max(len(details), len(days))):
            paired.append(details[n] if n < len(details) else ("", ""))
            paired.append(days[n] if n < len(days) else ("", ""))
        f.key_values(paired, columns=2, label_width=95)
        f.gap(10)

    def items(rows: list[tuple[str, str, str]]) -> Callable[[Flow, str], None]:
        def draw_items(f: Flow, label: str) -> None:
            f.ensure(60)
            if label:
                blocks.heading(f, label)
            if rows:
                columns, cells = blocks.visible_columns(f, ITEM_COLUMNS, [list(r) for r in rows])
                f.table(columns, cells)
            else:
                f.paragraph("None", size=9)
            f.gap(8)

        return draw_items

    def contributions_part(f: Flow, label: str) -> None:
        if contributions:  # drawn only when the company adds something (the fund's company part)
            items(contributions)(f, label)

    def totals_part(f: Flow, _label: str) -> None:
        f.ensure(80)
        f.totals(totals, width=260, size=10)

    def notice(f: Flow, label: str) -> None:
        f.gap(14)
        f.paragraph(label, size=8)

    Part = blocks.Part
    blocks.run(
        flow,
        [
            Part("title_block", title),
            Part("details", employee),
            Part("earnings", items(earnings), "Earnings"),
            Part("deductions", items(deductions), "Deductions"),
            Part("contributions", contributions_part, "Employer contributions (not paid out)"),
            Part("totals", totals_part),
            Part("notice", notice, NOTICE),
        ],
    )


def _body(line: RunLine, currency: str, month: str) -> Callable[[Flow], None]:
    items = list(line.items.all())

    def rows(kind: str) -> list[tuple[str, str, str]]:
        return [(i.name, i.basis, _amount(i.amount, currency)) for i in items if i.kind == kind]

    # A line made before the month's placement was kept shows today's details.
    legacy = not line.employee_code and not line.employee_name
    who = line.employee
    name = who.full_name if legacy else line.employee_name
    code = who.employee_code if legacy else line.employee_code
    department = (who.department.name if who.department else "") if legacy else line.department_name
    branch = (who.branch.name if who.branch else "") if legacy else line.branch_name
    title = who.job_title if legacy else line.job_title

    def build(flow: Flow) -> None:
        draw(
            flow,
            month=month,
            details=[
                ("Employee", name),
                ("Employee code", code),
                ("Department", department or "-"),
                ("Branch", branch or "-"),
                ("Job title", title or "-"),
            ],
            days=[
                ("Calendar days", f"{line.calendar_days}"),
                ("Days employed", f"{line.employed_days}"),
                ("Working days", f"{line.working_days.normalize():f}"),
                ("Unpaid leave days", f"{line.unpaid_days.normalize():f}"),
                ("Absent days", f"{line.absent_days.normalize():f}"),
            ],
            earnings=rows("earning"),
            deductions=rows("deduction"),
            contributions=[
                (i["name"], i["basis"], _amount(Decimal(i["amount"]), currency))
                for i in (line.statutory or {}).get("info", [])
            ],
            totals=[
                ("Gross pay", _amount(line.gross, currency), False),
                ("Total deductions", _amount(line.deductions, currency), False),
                ("Net pay", _amount(line.net, currency), True),
            ],
        )

    return build


def sample(flow: Flow) -> None:
    """A payslip with invented people and amounts, for the design preview."""
    draw(
        flow,
        month="January 2030",
        details=[
            ("Employee", "Sample Employee"),
            ("Employee code", "E00001"),
            ("Department", "Sales"),
            ("Branch", "Head Office"),
            ("Job title", "Sales Executive"),
        ],
        days=[
            ("Calendar days", "31"),
            ("Days employed", "31"),
            ("Working days", "22"),
            ("Unpaid leave days", "0"),
            ("Absent days", "0"),
        ],
        earnings=[
            ("Basic salary", "Monthly basic", "USD 1,000.00"),
            ("House rent", "40% of basic 1000.00", "USD 400.00"),
        ],
        deductions=[("Provident fund", "5% of basic 1000.00", "USD 50.00")],
        totals=[
            ("Gross pay", "USD 1,400.00", False),
            ("Total deductions", "USD 50.00", False),
            ("Net pay", "USD 1,350.00", True),
        ],
    )


def render_pdf(line: RunLine) -> bytes:
    """The payslip of one run line as PDF bytes, drawn with the company print design and the
    branch the person worked in."""
    run = line.run
    currency = run.currency or get_organization().base_currency
    period = run.period
    month = month_name(period.year, period.month)
    content, _ = printing.render(
        PRINT_KIND,
        _body(line, currency, month),
        branch_id=line.branch_id,
        title=f"Payslip {month} {line.employee_code}",
        created=run.finalized_at or clock.now(),
    )
    return content


def publish_pending(run: PayrollRun, user: Any) -> int:
    """Generate and store the payslips of lines that have none yet. Each line is its own
    transaction, so a retry after a failure continues where it stopped; a person is told once."""
    done = 0
    lines = RunLine.objects.filter(run=run).exclude(payslip__published_at__isnull=False)
    for line_id in list(lines.values_list("pk", flat=True)):
        with transaction.atomic():
            line = (
                RunLine.objects.select_for_update(of=("self",))
                .select_related("run", "run__period", "employee")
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
                filename=f"payslip-{period.label}-{line.employee_code}.pdf",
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
        .select_related("run_line__run__period", "run_line__employee")
        .defer("run_line__run__snapshot")  # megabytes of JSON the payslip list never shows
        .order_by("-run_line__run__period__year", "-run_line__run__period__month")
    )


def get_payslip(payslip_id: Any) -> Payslip | None:
    try:
        return (
            Payslip.objects.select_related("run_line__run__period", "run_line__employee")
            .defer("run_line__run__snapshot")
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
