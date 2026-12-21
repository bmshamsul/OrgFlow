"""Finance reports (RPT-05): expenses by category, department, branch, employee or month; approved
claims not yet paid; budget against actual per department; advances outstanding. Each can be
exported as CSV (cells that a spreadsheet could run as formulas are neutralized)."""

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any

from django.db.models import Count, Q, QuerySet, Sum
from django.db.models.functions import TruncMonth

from orgflow.common.tabular import csv_cell
from orgflow.modules.finance import advances as advance_rules
from orgflow.modules.finance import base, payments
from orgflow.modules.finance import budgets as budget_rules
from orgflow.modules.finance.models import Advance, Budget, ExpenseClaim, ExpenseItem

GROUPS = ("category", "department", "branch", "employee", "month")
BASES = ("approved", "all")
Status = ExpenseClaim.Status
ZERO = Decimal("0.00")
EXPORT_LIMIT = 5000


def _fmt(value: Any) -> str:
    return str(value if value is not None else "")


def expenses(
    queryset: QuerySet[ExpenseItem], start: dt.date, end: dt.date, group: str, basis: str
) -> dict[str, Any]:
    """Items dated between ``start`` and ``end`` of claims that are approved or reimbursed
    (``basis`` approved) or also waiting for approval (``all``), grouped."""
    statuses = (
        [Status.APPROVED, Status.REIMBURSED]
        if basis == "approved"
        else [Status.SUBMITTED, Status.APPROVED, Status.REIMBURSED]
    )
    rows = queryset.filter(claim__status__in=statuses, date__gte=start, date__lte=end)
    keyed = {
        "category": ("category_id", "category__name", None),
        "department": ("claim__department_id", "claim__department__name", "No department"),
        "branch": ("claim__branch_id", "claim__branch__name", "No branch"),
        "employee": ("claim__employee_id", "claim__employee__first_name", None),
    }
    aggregates = {
        "items": Count("id"),
        "claims": Count("claim", distinct=True),
        "amount": Sum("amount"),
        "over_budget_claims": Count("claim", distinct=True, filter=Q(claim__over_budget=True)),
    }
    result: list[dict[str, Any]] = []
    grouped: Any
    if group == "month":
        grouped = (
            rows.annotate(period=TruncMonth("date"))
            .values("period")
            .annotate(**aggregates)
            .order_by("period")
        )
        for r in grouped:
            label = f"{r['period']:%Y-%m}"
            result.append({"key": label, "label": label, **_numbers(r)})
    elif group == "employee":
        grouped = (
            rows.values(
                "claim__employee_id",
                "claim__employee__first_name",
                "claim__employee__last_name",
                "claim__employee__employee_code",
            )
            .annotate(**aggregates)
            .order_by("claim__employee__first_name", "claim__employee__last_name")
        )
        for r in grouped:
            name = f"{r['claim__employee__first_name']} {r['claim__employee__last_name']}".strip()
            result.append(
                {
                    "key": str(r["claim__employee_id"]),
                    "label": f"{name} ({r['claim__employee__employee_code']})",
                    **_numbers(r),
                }
            )
    else:
        key_field, label_field, none_label = keyed[group]
        grouped = rows.values(key_field, label_field).annotate(**aggregates).order_by(label_field)
        for r in grouped:
            result.append(
                {
                    "key": _fmt(r[key_field]),
                    "label": r[label_field] or none_label or "",
                    **_numbers(r),
                }
            )
    distinct = rows.values("claim").distinct().count()
    return {
        "from": start,
        "to": end,
        "group": group,
        "basis": basis,
        "rows": result,
        "total_items": sum(r["items"] for r in result),
        "total_claims": distinct,
        "total_amount": sum((r["amount"] for r in result), ZERO),
    }


def _numbers(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "items": r["items"],
        "claims": r["claims"],
        "amount": r["amount"] or ZERO,
        "over_budget_claims": r["over_budget_claims"],
    }


def unpaid_row(claim: ExpenseClaim, today: dt.date, tz: Any = None) -> dict[str, Any]:
    """One unpaid claim. ``tz`` is the organization's zone, looked up once by the caller."""
    waiting = (today - base.local_date(claim.approved_at, tz)).days if claim.approved_at else 0
    return {
        "id": claim.pk,
        "number": claim.number,
        "employee_id": claim.employee_id,
        "employee_code": claim.employee.employee_code,
        "employee_name": claim.employee.full_name,
        "title": claim.title,
        "total": claim.total,
        "netted_amount": claim.netted_amount,
        "due": payments.due(claim),
        "currency": claim.currency,
        "approved_at": claim.approved_at,
        "days_waiting": max(waiting, 0),
        "over_budget": claim.over_budget,
    }


def budget_rows(budgets: list[Budget]) -> dict[str, Any]:
    """Budget against actual for each budget, with totals per department."""
    use = budget_rules.utilization_many(budgets)
    rows = []
    departments: dict[Any, dict[str, Any]] = {}
    for budget in budgets:
        u = use[budget.pk]
        rows.append(
            {
                "id": budget.pk,
                "name": budget.name,
                "department_id": budget.department_id,
                "department_name": budget.department.name,
                "status": budget.status,
                "start_date": budget.start_date,
                "end_date": budget.end_date,
                "currency": budget.currency,
                **{k: u[k] for k in ("allocated", "spent", "committed", "remaining", "percent")},
                "state": u["state"],
                "lines": u["lines"],
            }
        )
        total = departments.setdefault(
            budget.department_id,
            {
                "department_id": budget.department_id,
                "department_name": budget.department.name,
                "allocated": ZERO,
                "spent": ZERO,
                "committed": ZERO,
            },
        )
        for k in ("allocated", "spent", "committed"):
            total[k] += u[k]
    summary = sorted(departments.values(), key=lambda d: d["department_name"])
    for d in summary:
        d["remaining"] = d["allocated"] - d["spent"]
        d["percent"] = budget_rules.percent(d["spent"], d["allocated"])
        d["state"] = budget_rules.state_of(d["spent"], d["allocated"])
    return {"budgets": rows, "departments": summary}


def advance_row(a: Advance, today: dt.date) -> dict[str, Any]:
    left = advance_rules.outstanding_of(a)
    late = (today - a.expected_settlement_on).days if a.expected_settlement_on < today else 0
    return {
        "id": a.pk,
        "number": a.number,
        "employee_id": a.employee_id,
        "employee_code": a.employee.employee_code,
        "employee_name": a.employee.full_name,
        "purpose": a.purpose,
        "amount": a.amount,
        "repaid": a.amount - left,
        "outstanding": left,
        "currency": a.currency,
        "paid_on": a.paid_on,
        "expected_settlement_on": a.expected_settlement_on,
        "days_overdue": late,
        "status": a.status,
    }


# --- CSV --------------------------------------------------------------------------------------


def _csv(header: list[str], rows: list[list[Any]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    for row in rows:
        writer.writerow([csv_cell(c) for c in row])
    return buffer.getvalue()


def expenses_csv(report: dict[str, Any]) -> str:
    rows = [
        [r["label"], r["items"], r["claims"], r["amount"], r["over_budget_claims"]]
        for r in report["rows"]
    ]
    rows.append(
        ["Total", report["total_items"], report["total_claims"], report["total_amount"], ""]
    )
    return _csv([report["group"].capitalize(), "Items", "Claims", "Amount", "Over budget"], rows)


def unpaid_csv(rows: list[dict[str, Any]]) -> str:
    tz = base.zone()
    return _csv(
        [
            "Number",
            "Code",
            "Employee",
            "Title",
            "Total",
            "Covered by advances",
            "To pay",
            "Approved",
            "Days waiting",
            "Over budget",
        ],
        [
            [
                r["number"],
                r["employee_code"],
                r["employee_name"],
                r["title"],
                r["total"],
                r["netted_amount"],
                r["due"],
                base.local_date(r["approved_at"], tz).isoformat() if r["approved_at"] else "",
                r["days_waiting"],
                "yes" if r["over_budget"] else "",
            ]
            for r in rows
        ],
    )


def budgets_csv(report: dict[str, Any]) -> str:
    lines: list[list[Any]] = []
    for b in report["budgets"]:
        for line in b["lines"]:
            lines.append(
                [
                    b["department_name"],
                    b["name"],
                    b["status"],
                    b["start_date"].isoformat(),
                    b["end_date"].isoformat(),
                    line["category_name"] or "Overall",
                    line["allocated"],
                    line["spent"],
                    line["committed"],
                    line["remaining"],
                    _fmt(line["percent"]),
                ]
            )
    return _csv(
        [
            "Department",
            "Budget",
            "Status",
            "From",
            "To",
            "Allocation",
            "Allocated",
            "Spent",
            "Waiting for approval",
            "Remaining",
            "Percent spent",
        ],
        lines,
    )


def advances_csv(rows: list[dict[str, Any]]) -> str:
    return _csv(
        [
            "Number",
            "Code",
            "Employee",
            "Purpose",
            "Amount",
            "Repaid",
            "Outstanding",
            "Paid on",
            "Settle by",
            "Days overdue",
            "Status",
        ],
        [
            [
                r["number"],
                r["employee_code"],
                r["employee_name"],
                r["purpose"],
                r["amount"],
                r["repaid"],
                r["outstanding"],
                _fmt(r["paid_on"]),
                r["expected_settlement_on"].isoformat(),
                r["days_overdue"],
                r["status"],
            ]
            for r in rows
        ],
    )
