"""JSON bodies of Finance records. Lists load what they need for the whole page first, so a body
runs no query of its own."""

from collections.abc import Mapping
from typing import Any

from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.finance import advances, base, claims, payments
from orgflow.modules.finance.models import (
    Advance,
    Budget,
    BudgetRevision,
    ExpenseCategory,
    ExpenseClaim,
    History,
    Reimbursement,
)


def employee_summary(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


def category_body(c: ExpenseCategory, *, used: bool | None = None) -> dict[str, Any]:
    data = {
        "id": c.pk,
        "name": c.name,
        "code": c.code,
        "is_active": c.is_active,
        "requires_receipt_above": c.requires_receipt_above,
        "daily_limit": c.daily_limit,
        "monthly_limit": c.monthly_limit,
    }
    if used is None:
        used = getattr(c, "in_use_flag", None)
    data["in_use"] = used if used is not None else c.items.exists()
    return data


def history_rows(subject_type: str, subject_id: Any) -> list[dict[str, Any]]:
    rows = list(History.objects.filter(subject_type=subject_type, subject_id=subject_id))
    names = user_labels({h.by_id for h in rows if h.by_id})
    return [
        {
            "from_status": h.from_status,
            "to_status": h.to_status,
            "note": h.note,
            "by": h.by_id,
            "by_name": names.get(h.by_id, "") if h.by_id else "",
            "at": h.created_at,
        }
        for h in rows
    ]


# --- claims -----------------------------------------------------------------------------------


def prepare_claims(rows: list[ExpenseClaim]) -> dict[str, Any]:
    """Receipts of every item on the page (one query) and the claims already applied for again."""
    from orgflow.modules.files.interface import links_of_many

    item_ids = [i.pk for c in rows for i in c.items.all()]
    again = frozenset(
        ExpenseClaim.objects.filter(resubmission_of_id__in=[c.pk for c in rows]).values_list(
            "resubmission_of_id", flat=True
        )
    )
    return {"receipts": links_of_many(base.ITEM, item_ids), "again": again}


def claim_body(
    c: ExpenseClaim,
    shown: Mapping[str, Any],
    *,
    viewer_employee_id: Any = None,
    as_owner: bool = False,
    pay_scope: Any = None,
    detail: bool = False,
) -> dict[str, Any]:
    receipts = shown["receipts"]
    items = [
        {
            "id": i.pk,
            "date": i.date,
            "category": {"id": i.category_id, "name": i.category.name, "code": i.category.code},
            "description": i.description,
            "amount": i.amount,
            "budget_id": i.budget_id,
            "receipt_required": claims._needs_receipt(i.category, i.amount),
            "receipts": [
                {"id": f.pk, "name": f.original_name, "size": f.size}
                for f in receipts.get(str(i.pk), [])
            ],
        }
        for i in c.items.all()
    ]
    data: dict[str, Any] = {
        "id": c.pk,
        "number": c.number,
        "employee": employee_summary(c.employee),
        "title": c.title,
        "notes": c.notes,
        "status": c.status,
        "total": c.total,
        "netted_amount": c.netted_amount,
        "due": payments.due(c),
        "currency": c.currency,
        "department": {"id": c.department_id, "name": c.department.name} if c.department else None,
        "branch": {"id": c.branch_id, "name": c.branch.name} if c.branch else None,
        "items": items,
        "over_budget": c.over_budget,
        "submitted_at": c.submitted_at,
        "approved_at": c.approved_at,
        "reimbursed_at": c.reimbursed_at,
        "approval_request_id": c.approval_request_id,
        "resubmission_of": c.resubmission_of_id,
        "created_at": c.created_at,
        "can_edit": as_owner and c.status == ExpenseClaim.Status.DRAFT,
        "can_cancel": as_owner and c.status in ("draft", "submitted"),
        "can_resubmit": as_owner and c.status == "rejected" and c.pk not in shown["again"],
        "can_pay": pay_scope is not None
        and c.status == ExpenseClaim.Status.APPROVED
        and pay_scope.contains_employee(c.employee)
        and c.employee_id != viewer_employee_id,
    }
    if detail:
        stored = c.status != ExpenseClaim.Status.DRAFT
        data["budget_warnings"] = (
            c.over_budget_detail if stored else claims.budget_flags(c, list(c.items.all()))
        )
        data["limit_warnings"] = claims.limit_warnings(c, list(c.items.all()))
        data["history"] = history_rows(base.CLAIM, c.pk)
        line = c.reimbursement_lines.select_related("reimbursement").first()
        data["payment"] = payment_summary(line.reimbursement) if line else None
    return data


def payment_summary(p: Reimbursement, names: Mapping[Any, str] | None = None) -> dict[str, Any]:
    names = names if names is not None else user_labels([p.paid_by_id])
    return {
        "id": p.pk,
        "paid_on": p.paid_on,
        "method": p.method,
        "reference": p.reference,
        "note": p.note,
        "total": p.total,
        "currency": p.currency,
        "paid_by": {"id": p.paid_by_id, "name": names.get(p.paid_by_id, "")},
    }


def payment_body(p: Reimbursement, names: Mapping[Any, str] | None = None) -> dict[str, Any]:
    data = payment_summary(p, names)
    data["lines"] = [
        {
            "claim_id": line.claim_id,
            "number": line.claim.number,
            "title": line.claim.title,
            "employee_name": line.claim.employee.full_name,
            "amount": line.amount,
        }
        for line in p.lines.all()
    ]
    return data


# --- budgets ----------------------------------------------------------------------------------


def budget_body(
    b: Budget, use: Mapping[Any, Mapping[str, Any]], *, detail: bool = False
) -> dict[str, Any]:
    u = use[b.pk]
    data: dict[str, Any] = {
        "id": b.pk,
        "name": b.name,
        "department": {"id": b.department_id, "name": b.department.name},
        "owner": (
            {
                "id": b.owner_id,
                "full_name": b.owner.full_name,
                "employee_code": b.owner.employee_code,
            }
            if b.owner
            else None
        ),
        "currency": b.currency,
        "start_date": b.start_date,
        "end_date": b.end_date,
        "status": b.status,
        "allocated": u["allocated"],
        "spent": u["spent"],
        "committed": u["committed"],
        "remaining": u["remaining"],
        "percent": u["percent"],
        "state": u["state"],
        "lines": u["lines"],
        "created_at": b.created_at,
    }
    if detail:
        revisions = list(BudgetRevision.objects.filter(budget=b).select_related("category"))
        names = user_labels({r.by_id for r in revisions if r.by_id})
        data["revisions"] = [
            {
                "id": r.pk,
                "category_id": r.category_id,
                "category_name": r.category.name if r.category else None,
                "previous_amount": r.previous_amount,
                "new_amount": r.new_amount,
                "reason": r.reason,
                "by_name": names.get(r.by_id, "") if r.by_id else "",
                "at": r.created_at,
            }
            for r in revisions
        ]
    return data


# --- advances ---------------------------------------------------------------------------------


def advance_body(
    a: Advance,
    *,
    viewer_employee_id: Any = None,
    as_owner: bool = False,
    manage_scope: Any = None,
    resubmitted: frozenset[Any] = frozenset(),
    today: Any = None,
    detail: bool = False,
) -> dict[str, Any]:
    left = advances.outstanding_of(a)
    day = today or base.today()
    mine = manage_scope is not None and manage_scope.contains_employee(a.employee)
    not_own = a.employee_id != viewer_employee_id
    data: dict[str, Any] = {
        "id": a.pk,
        "number": a.number,
        "employee": employee_summary(a.employee),
        "purpose": a.purpose,
        "amount": a.amount,
        "currency": a.currency,
        "requested_on": a.requested_on,
        "expected_settlement_on": a.expected_settlement_on,
        "status": a.status,
        "repaid": advances.repaid_of(a),
        "outstanding": left,
        "overdue": left > 0 and a.expected_settlement_on < day,
        "paid_on": a.paid_on,
        "method": a.method,
        "reference": a.reference,
        "approval_request_id": a.approval_request_id,
        "resubmission_of": a.resubmission_of_id,
        "created_at": a.created_at,
        "can_cancel": as_owner and a.status in ("requested", "approved"),
        "can_resubmit": as_owner and a.status == "rejected" and a.pk not in resubmitted,
        "can_pay": mine and not_own and a.status == "approved",
        "can_repay": mine and not_own and a.status in ("paid", "partly_repaid"),
    }
    if detail:
        rows = list(a.repayments.select_related("claim"))
        names = user_labels(
            {r.recorded_by_id for r in rows} | ({a.paid_by_id} if a.paid_by_id else set())
        )
        data["paid_by"] = (
            {"id": a.paid_by_id, "name": names.get(a.paid_by_id, "")} if a.paid_by_id else None
        )
        data["repayments"] = [
            {
                "id": r.pk,
                "date": r.date,
                "amount": r.amount,
                "method": r.method,
                "note": r.note,
                "claim_id": r.claim_id,
                "claim_number": r.claim.number if r.claim else "",
                "recorded_by_name": names.get(r.recorded_by_id, ""),
            }
            for r in rows
        ]
        data["history"] = history_rows(base.ADVANCE, a.pk)
    return data
