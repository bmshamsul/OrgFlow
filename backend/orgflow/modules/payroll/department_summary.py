"""Payroll's part of the department report. Asked only for a viewer who holds
``payroll.report.view``, and it covers only the people that permission reaches (BR-56)."""

from decimal import Decimal

from django.db.models import Count, Sum

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.payroll.models import PayrollRun, RunLine

ZERO = Decimal("0.00")


def provider(ctx: DepartmentContext) -> Section:
    run = (
        PayrollRun.objects.filter(
            period__year=ctx.start.year,
            period__month=ctx.start.month,
            status__in=[PayrollRun.Status.CALCULATED, PayrollRun.Status.FINALIZED],
        )
        .select_related("period")
        .defer("snapshot")
        .first()
    )
    if run is None:
        return Section(
            module="payroll",
            key="payroll",
            title="Payroll",
            figures=(),
            note="No calculated payroll run for this month.",
            path="/payroll/reports",
        )
    reach = resolve(ctx.viewer, "payroll.report.view")
    # Where the person worked in that month is stored on the line.
    totals = (
        RunLine.objects.filter(run=run, department_id__in=ctx.department_ids)
        .filter(reach.employee_q("employee__"))
        .aggregate(people=Count("pk"), gross=Sum("gross"), net=Sum("net"))
    )
    note = (
        "The run is calculated but not final." if run.status == PayrollRun.Status.CALCULATED else ""
    )
    return Section(
        module="payroll",
        key="payroll",
        title="Payroll",
        figures=(
            Figure("people", "People paid", totals["people"] or 0),
            Figure("gross", "Gross pay", totals["gross"] or ZERO, "money", run.currency),
            Figure("net", "Net pay", totals["net"] or ZERO, "money", run.currency),
        ),
        note=note,
        path="/payroll/reports",
    )
