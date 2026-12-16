"""How Finance plugs into the platform services: who may see a claim or an advance, the approval
subject handlers and the receipt file policy."""

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary, is_participant
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.finance import advances, base, claims
from orgflow.modules.finance.models import Advance, ExpenseClaim, ExpenseItem

CREATE = "finance.expense.create"
VIEW = "finance.expense.view"
PAY = "finance.reimbursement.manage"
ADVANCE_CREATE = "finance.advance.create"
ADVANCE_VIEW = "finance.advance.view"
ADVANCE_MANAGE = "finance.advance.manage"


def may_view_claim(user: Any, claim: ExpenseClaim) -> bool:
    """The claimant (with the create permission), holders of view or pay whose scope reaches the
    claimant, and the people asked to decide it. A draft is the claimant's alone."""
    mine = getattr(user, "employee_id", None) == claim.employee_id
    if claim.status == ExpenseClaim.Status.DRAFT:
        return mine and not resolve(user, CREATE).empty
    if mine and not resolve(user, CREATE).empty:
        return True
    if any(resolve(user, code).contains_employee(claim.employee) for code in (VIEW, PAY)):
        return True
    return is_participant(user, base.CLAIM, claim.pk)


def may_view_advance(user: Any, advance: Advance) -> bool:
    mine = getattr(user, "employee_id", None) == advance.employee_id
    if mine and not resolve(user, ADVANCE_CREATE).empty:
        return True
    if any(
        resolve(user, code).contains_employee(advance.employee)
        for code in (ADVANCE_VIEW, ADVANCE_MANAGE)
    ):
        return True
    return is_participant(user, base.ADVANCE, advance.pk)


def _line(item: ExpenseItem, currency: str) -> str:
    what = f"{item.category.name}: {item.description}"
    return f"{item.date.isoformat()}, {what} ({item.amount:,.2f} {currency})".strip()


class ClaimApprovalHandler:
    module = "finance"
    feature = base.EXPENSES
    workflow_name = "Expense claim approval"
    approve_permission = "finance.expense.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [
            LevelSpec("line_manager", "", "Line manager"),
            # Left out of a claim unless it is above the amount in Finance settings (adjust_levels).
            LevelSpec("department_head", "", claims.LARGE_CLAIM_LEVEL),
        ]

    def adjust_levels(self, subject_id: str, levels: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return claims.adjust_levels(subject_id, levels)

    def summary(self, subject_id: str) -> SubjectSummary:
        found = claims.get_claim(subject_id)
        if found is None:
            return SubjectSummary("Expense claim")
        return SubjectSummary(
            f"Expense claim from {found.employee.full_name}",
            f"{found.title}, {claims.money_text(found)}",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        found = claims.get_claim(subject_id)
        if found is None:
            return {"fields": [], "attachments": []}
        items = list(found.items.all())
        fields = [
            ("number", "Number", found.number),
            ("claimant", "Claimed by", found.employee.full_name),
            ("title", "Title", found.title),
            ("total", "Total", claims.money_text(found)),
        ]
        if found.notes:
            fields.append(("notes", "Notes", found.notes))
        fields.extend(
            (f"item_{n}", f"Expense {n}", _line(i, found.currency)) for n, i in enumerate(items, 1)
        )
        for n, warning in enumerate(found.over_budget_detail or [], 1):
            where = warning.get("category_name") or "all expenses"
            fields.append(
                (
                    f"budget_{n}",
                    "Over budget",
                    f"{warning['budget_name']} ({where}): {warning['over_by']} over",
                )
            )
        receipts = links_of_many(base.ITEM, [i.pk for i in items])
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": [
                {"id": f.pk, "name": f.original_name, "size": f.size}
                for i in items
                for f in receipts[str(i.pk)]
            ],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        found = claims.get_claim(subject_id)
        return found is not None and may_view_claim(user, found)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        claims.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        claims.mark_rejected(subject_id, request_id, comment, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        claims.mark_cancelled(subject_id, request_id, by=user)


class AdvanceApprovalHandler:
    module = "finance"
    feature = base.ADVANCES
    workflow_name = "Advance approval"
    approve_permission = "finance.expense.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        found = advances.get_advance(subject_id)
        if found is None:
            return SubjectSummary("Advance")
        return SubjectSummary(
            f"Advance for {found.employee.full_name}",
            f"{found.purpose}, {found.amount:,.2f} {found.currency}",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        found = advances.get_advance(subject_id)
        if found is None:
            return {"fields": [], "attachments": []}
        fields = [
            ("number", "Number", found.number),
            ("employee", "Requested by", found.employee.full_name),
            ("purpose", "Purpose", found.purpose),
            ("amount", "Amount", f"{found.amount:,.2f} {found.currency}".strip()),
            ("settle_by", "To be settled by", found.expected_settlement_on.isoformat()),
        ]
        others = [
            a
            for a in Advance.objects.filter(
                employee_id=found.employee_id,
                status__in=[s.value for s in advances.OUTSTANDING],
            ).exclude(pk=found.pk)
        ]
        if others:
            total = sum((advances.outstanding_of(a) for a in others), Decimal("0.00"))
            fields.append(
                (
                    "other",
                    "Other advances outstanding",
                    f"{len(others)} ({total:,.2f} {found.currency})".strip(),
                )
            )
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": [],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        found = advances.get_advance(subject_id)
        return found is not None and may_view_advance(user, found)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        advances.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        advances.mark_rejected(subject_id, request_id, comment, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        advances.mark_cancelled(subject_id, request_id, by=user)


def _claim_of_item(owner_id: str) -> ExpenseClaim | None:
    try:
        item = ExpenseItem.objects.select_related("claim").filter(pk=owner_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None
    return claims.get_claim(item.claim_id) if item else None


def can_read_receipt(user: Any, owner_type: str, owner_id: str) -> bool:
    found = _claim_of_item(owner_id) if owner_type == base.ITEM else None
    return found is not None and may_view_claim(user, found)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    found = _claim_of_item(owner_id) if owner_type == base.ITEM else None
    return (
        found is not None
        and getattr(user, "employee_id", None) == found.employee_id
        and found.status == ExpenseClaim.Status.DRAFT
    )
