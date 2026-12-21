"""Payroll reports (PAY-10): run summary per department or branch, component totals, month over
month, and a formula-safe CSV export. Every figure covers only the employees the caller's
``payroll.report.view`` scope reaches (BR-56)."""

import csv
import io
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db.models import Count, Q, Sum

from orgflow.common.errors import StateInvalid
from orgflow.common.tabular import csv_cell
from orgflow.modules.payroll.models import PayrollRun, RunLine, RunLineItem

GROUPS = ("department", "branch")
ZERO = Decimal("0.00")


def _reportable(run: PayrollRun) -> None:
    if run.status not in (PayrollRun.Status.CALCULATED, PayrollRun.Status.FINALIZED):
        raise StateInvalid("Calculate the payroll run before reading its reports.")


def _totals(rows: Any) -> dict[str, Any]:
    totals: dict[str, Any] = rows.aggregate(
        employees=Count("pk"),
        gross=Sum("gross"),
        deductions=Sum("deductions"),
        net=Sum("net"),
    )
    return totals


def _clean(value: dict[str, Any]) -> dict[str, Any]:
    return {
        k: (v if v is not None else (0 if k == "employees" else ZERO)) for k, v in value.items()
    }


def run_summary(run: PayrollRun, scope_q: Q, group: str) -> dict[str, Any]:
    _reportable(run)
    lines = RunLine.objects.filter(run=run).filter(scope_q)
    # Where the person worked in that month (stored on the line), not where they work today.
    ident, label = f"{group}_id", f"{group}_name"
    grouped = (
        lines.values(ident, label)
        .annotate(
            employees=Count("pk"), gross=Sum("gross"), deductions=Sum("deductions"), net=Sum("net")
        )
        .order_by(label, ident)
    )
    rows = [
        {
            group: {"id": g[ident], "name": g[label]} if g[ident] else None,
            "employees": g["employees"],
            "gross": g["gross"],
            "deductions": g["deductions"],
            "net": g["net"],
        }
        for g in grouped
    ]
    return {
        "report": "run-summary",
        "month": run.period.label,
        "status": run.status,
        "currency": run.currency,
        "group": group,
        "rows": rows,
        "totals": _clean(_totals(lines)),
    }


def component_totals(run: PayrollRun, scope_q: Q) -> dict[str, Any]:
    _reportable(run)
    items = RunLineItem.objects.filter(line__run=run).filter(
        Q(**{}) if not scope_q.children else _prefixed(scope_q)
    )
    grouped = (
        items.values("code", "name", "kind")
        .annotate(employees=Count("line_id", distinct=True), total=Sum("amount"))
        .order_by("kind", "name")
    )
    rows = [
        {
            "code": g["code"],
            "name": g["name"],
            "kind": g["kind"],
            "employees": g["employees"],
            "total": g["total"] or ZERO,
        }
        for g in grouped
    ]
    return {
        "report": "components",
        "month": run.period.label,
        "status": run.status,
        "currency": run.currency,
        "rows": rows,
    }


def _prefixed(scope_q: Q) -> Q:
    """The same scope predicate for items: it reaches the employee through the line."""
    return Q(line__in=RunLine.objects.filter(scope_q))


def change_percent(net: Decimal, previous: Decimal) -> Decimal | None:
    """The change from ``previous`` to ``net`` in percent, rounded half up (never half even)."""
    if previous == 0:
        return None
    return ((net - previous) * 100 / previous).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def month_over_month(start: tuple[int, int], end: tuple[int, int], scope_q: Q) -> dict[str, Any]:
    runs = (
        PayrollRun.objects.filter(
            status__in=[PayrollRun.Status.CALCULATED, PayrollRun.Status.FINALIZED]
        )
        .select_related("period")
        .defer("snapshot")
        .order_by("period__year", "period__month")
    )
    rows: list[dict[str, Any]] = []
    previous: Decimal | None = None
    for run in runs:
        key = (run.period.year, run.period.month)
        if not start <= key <= end:
            continue
        totals = _clean(_totals(RunLine.objects.filter(run=run).filter(scope_q)))
        change = None if previous is None else totals["net"] - previous
        percent = None if previous is None else change_percent(totals["net"], previous)
        rows.append(
            {
                "month": run.period.label,
                "status": run.status,
                **totals,
                "net_change": change,
                "net_change_percent": percent,
            }
        )
        previous = totals["net"]
    return {"report": "month-over-month", "rows": rows}


def lines_report(run: PayrollRun, scope_q: Q) -> dict[str, Any]:
    _reportable(run)
    lines = RunLine.objects.filter(run=run).filter(scope_q).order_by("employee_code")
    rows = [
        {
            "code": line.employee_code,
            "name": line.employee_name,
            "department": line.department_name,
            "branch": line.branch_name,
            "gross": line.gross,
            "deductions": line.deductions,
            "net": line.net,
        }
        for line in lines
    ]
    return {"report": "lines", "month": run.period.label, "currency": run.currency, "rows": rows}


def to_csv(report: dict[str, Any]) -> str:
    """CSV text. Names and labels go through ``csv_cell``; amounts are numbers we produced."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    kind = report["report"]
    rows = report["rows"]
    if kind == "run-summary":
        group = report["group"]
        writer.writerow([group.title(), "Employees", "Gross", "Deductions", "Net"])
        for r in rows:
            place = r[group]
            writer.writerow(
                [
                    csv_cell(place["name"] if place else "None"),
                    r["employees"],
                    r["gross"],
                    r["deductions"],
                    r["net"],
                ]
            )
        t = report["totals"]
        writer.writerow(["Total", t["employees"], t["gross"], t["deductions"], t["net"]])
    elif kind == "components":
        writer.writerow(["Code", "Component", "Kind", "Employees", "Total"])
        for r in rows:
            writer.writerow(
                [csv_cell(r["code"]), csv_cell(r["name"]), r["kind"], r["employees"], r["total"]]
            )
    elif kind == "month-over-month":
        writer.writerow(
            [
                "Month",
                "Status",
                "Employees",
                "Gross",
                "Deductions",
                "Net",
                "Net change",
                "Net change %",
            ]
        )
        for r in rows:
            writer.writerow(
                [
                    r["month"],
                    r["status"],
                    r["employees"],
                    r["gross"],
                    r["deductions"],
                    r["net"],
                    "" if r["net_change"] is None else r["net_change"],
                    "" if r["net_change_percent"] is None else r["net_change_percent"],
                ]
            )
    else:
        writer.writerow(["Code", "Employee", "Department", "Branch", "Gross", "Deductions", "Net"])
        for r in rows:
            writer.writerow(
                [
                    csv_cell(r["code"]),
                    csv_cell(r["name"]),
                    csv_cell(r["department"]),
                    csv_cell(r["branch"]),
                    r["gross"],
                    r["deductions"],
                    r["net"],
                ]
            )
    return buffer.getvalue()
