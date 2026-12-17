"""Advances (FIN-10): money given to an employee in advance, repaid or settled against an expense
claim. Working assumptions are in phase-5-implementation-plan.md section 4.

* The employee asks for an advance (purpose, amount, the date by which it is settled). It goes
  through the approval engine (subject ``finance.advance``) and is numbered ``ADV-YYYY-NNNNN``.
* Finance pays an approved advance (nobody pays their own), then records repayments as they
  arrive, or settles the advance against an approved expense claim of the same person: the amount
  moves from the claim's payout to the advance (netting). The balance of an advance is its amount
  less its repayments. No pay deduction is made; Payroll does not know advances exist (DR-31).
* Repayments are never edited or deleted; a repayment recorded by mistake is corrected by Finance
  outside the system for now (open item).
"""

import datetime as dt
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum

from orgflow.common import clock
from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid
from orgflow.modules.audit.interface import record
from orgflow.modules.finance import base, payments
from orgflow.modules.finance.models import Advance, AdvanceRepayment, ExpenseClaim
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import employee as find_employee

Status = Advance.Status
OUTSTANDING = (Status.PAID, Status.PARTLY_REPAID)
MAX_REMINDERS = 4
REMINDER_GAP = dt.timedelta(days=7)
REPAYMENT_METHODS = (*base.METHODS,)


def get_advance(advance_id: Any) -> Advance | None:
    try:
        return (
            Advance.objects.select_related(
                "employee", "employee__department", "employee__branch", "department", "branch"
            )
            .annotate(repaid=Sum("repayments__amount"))
            .filter(pk=advance_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def repaid_of(advance: Advance) -> Decimal:
    if hasattr(advance, "repaid"):  # annotated by the selector: no query
        return advance.repaid or Decimal("0.00")
    return advance.repayments.aggregate(t=Sum("amount"))["t"] or Decimal("0.00")


def outstanding_of(advance: Advance) -> Decimal:
    if advance.status not in OUTSTANDING:
        return Decimal("0.00")
    return advance.amount - repaid_of(advance)


def _locked(advance_id: Any, *, owner: Any = None) -> Advance:
    try:
        found = Advance.objects.select_for_update().get(pk=advance_id)
    except (Advance.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Advance not found.") from None
    if owner is not None and found.employee_id != getattr(owner, "employee_id", None):
        raise NotFound("Advance not found.")
    return found


def _snapshot(a: Advance) -> dict[str, Any]:
    return {
        "number": a.number,
        "purpose": a.purpose,
        "amount": a.amount,
        "status": a.status,
        "expected_settlement_on": a.expected_settlement_on,
    }


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def request_advance(
    data: Mapping[str, Any], *, user: Any, resubmission_of: Advance | None = None
) -> Advance:
    from orgflow.modules.approvals.interface import submit

    employee = base.own_employee(user)
    purpose = base.text(data, "purpose", limit=300, required=True, label="The purpose")
    amount = base.money(data.get("amount"), "amount")
    settle_by = base.date_of(data.get("expected_settlement_on"), "expected_settlement_on")
    day = base.today()
    if settle_by < day:
        raise base.fail("expected_settlement_on", "INVALID", "The date has passed.")
    cur = base.currency()
    if not cur:
        raise base.fail("", "NO_CURRENCY", "Set the organization's currency before asking.")
    made = Advance.objects.create(
        number=base.next_number("ADV", day.year),
        employee=employee,
        purpose=purpose,
        amount=amount,
        currency=cur,
        requested_on=day,
        expected_settlement_on=settle_by,
        department_id=employee.department_id,
        branch_id=employee.branch_id,
        resubmission_of=resubmission_of,
        created_by_id=user.pk,
    )
    request = submit(
        base.ADVANCE,
        made.pk,
        requested_by=user,
        requester_employee_id=employee.pk,
        resubmission_of=resubmission_of.approval_request_id if resubmission_of else None,
    )
    made.approval_request_id = request.pk
    made.save(update_fields=["approval_request_id"])
    base.record_history(base.ADVANCE, made.pk, "requested", by=user)
    record(
        module=base.MODULE,
        action="advance.request",
        entity_type="advance",
        entity_id=made.pk,
        actor=base.actor_of(user),
        after=_snapshot(made),
    )
    return made


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def cancel_advance(advance_id: Any, *, user: Any) -> Advance:
    """The employee withdraws an advance that waits for approval or was approved but not paid."""
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(base.ADVANCE, advance_id)
    found = _locked(advance_id, owner=user)
    if found.status not in (Status.REQUESTED, Status.APPROVED):
        raise StateInvalid("This advance can no longer be cancelled.")
    was = found.status
    found.status = Status.CANCELLED
    found.save(update_fields=["status"])
    if was == Status.REQUESTED:
        cancel_open_request(base.ADVANCE, found.pk, actor=base.actor_of(user))
    base.record_history(base.ADVANCE, found.pk, "cancelled", by=user, was=was)
    record(
        module=base.MODULE,
        action="advance.cancel",
        entity_type="advance",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before={"status": was},
        after={"status": "cancelled"},
    )
    return found


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def resubmit_advance(advance_id: Any, data: Mapping[str, Any], *, user: Any) -> Advance:
    """Apply again after a rejection (BR-65): a new advance linked to the rejected one."""
    old = _locked(advance_id, owner=user)
    if old.status != Status.REJECTED:
        raise StateInvalid("Only a rejected advance can be applied for again.")
    if old.resubmissions.exists():
        raise StateInvalid("This advance was already applied for again.")
    merged = {
        "purpose": old.purpose,
        "amount": str(old.amount),
        "expected_settlement_on": old.expected_settlement_on.isoformat(),
        **{k: v for k, v in data.items() if k in ("purpose", "amount", "expected_settlement_on")},
    }
    return request_advance(merged, user=user, resubmission_of=old)


# --- approval outcomes ------------------------------------------------------------------------


def _employee_users(advance: Advance) -> list[Any]:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(advance.employee_id)
    return [user.pk] if user else []


def _money(advance: Advance) -> str:
    return f"{advance.amount:,.2f} {advance.currency}".strip()


def _tell_payers(advance: Advance) -> None:
    from orgflow.modules.accounts.interface import active_users_holding, resolve

    employee = find_employee(advance.employee_id, include_inactive=True)
    if employee is None:
        return
    # The link opens the advance, which needs the view permission too.
    holders = [
        u.pk
        for u in active_users_holding("finance.advance.manage")
        if resolve(u, "finance.advance.manage").contains_employee(employee)
        and resolve(u, "finance.advance.view").contains_employee(employee)
        and u.employee_id != advance.employee_id
    ]
    notify(
        holders,
        source_module=base.MODULE,
        kind="finance.advance_to_pay",
        title="An advance is approved and waits to be paid",
        body=f"{advance.number}: {advance.purpose} ({_money(advance)})"[:500],
        link=f"/finance/advances/{advance.pk}",
        subject_type=base.ADVANCE,
        subject_id=advance.pk,
    )


def mark_approved(advance_id: str, request_id: str, *, by: Any = None) -> None:
    found = Advance.objects.select_for_update().get(pk=advance_id)
    if found.status != Status.REQUESTED:
        return
    found.status = Status.APPROVED
    found.approved_at = clock.now()
    found.save()
    base.record_history(base.ADVANCE, found.pk, "approved", by=by, was="requested")
    record(
        module=base.MODULE,
        action="advance.approve",
        entity_type="advance",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "requested"},
        after={"status": "approved"},
        context={"approval_request": request_id},
    )
    _tell_payers(found)


def mark_rejected(advance_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    found = Advance.objects.select_for_update().get(pk=advance_id)
    if found.status != Status.REQUESTED:
        return
    found.status = Status.REJECTED
    found.save(update_fields=["status"])
    base.record_history(base.ADVANCE, found.pk, "rejected", by=by, was="requested", note=comment)
    record(
        module=base.MODULE,
        action="advance.reject",
        entity_type="advance",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "requested"},
        after={"status": "rejected"},
        context={"approval_request": request_id},
    )


def mark_cancelled(advance_id: str, request_id: str, *, by: Any = None) -> None:
    found = Advance.objects.select_for_update().get(pk=advance_id)
    if found.status != Status.REQUESTED:
        return
    found.status = Status.CANCELLED
    found.save(update_fields=["status"])
    base.record_history(base.ADVANCE, found.pk, "cancelled", by=by, was="requested")
    record(
        module=base.MODULE,
        action="advance.cancel",
        entity_type="advance",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "requested"},
        after={"status": "cancelled"},
        context={"approval_request": request_id},
    )


# --- paying and repaying ----------------------------------------------------------------------


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def pay_advance(advance_id: Any, data: Mapping[str, Any], *, user: Any) -> Advance:
    found = _locked(advance_id)
    if found.employee_id == getattr(user, "employee_id", None):
        raise PermissionDenied("You cannot pay your own advance.")
    if found.status != Status.APPROVED:
        raise StateInvalid("Only an approved advance can be paid.")
    paid_on = base.date_of(data.get("paid_on") or base.today().isoformat(), "paid_on")
    if paid_on > base.today():
        raise base.fail("paid_on", "INVALID", "The payment date is in the future.")
    method = data.get("method")
    if method not in base.METHODS:
        raise base.fail("method", "INVALID", "Choose cash, bank or mobile.")
    found.status = Status.PAID
    found.paid_on = paid_on
    found.paid_by_id = user.pk
    found.method = method
    found.reference = base.text(data, "reference", limit=100)
    found.save()
    base.record_history(base.ADVANCE, found.pk, "paid", by=user, was="approved")
    record(
        module=base.MODULE,
        action="advance.pay",
        entity_type="advance",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before={"status": "approved"},
        after={
            "status": "paid",
            "amount": found.amount,
            "method": method,
            "paid_on": paid_on,
            "reference": found.reference,
        },
    )
    notify(
        _employee_users(found),
        source_module=base.MODULE,
        kind="finance.advance_paid",
        title="Your advance was paid",
        body=f"{found.number}: {_money(found)}"[:500],
        link=f"/finance/advances/{found.pk}",
        subject_type=base.ADVANCE,
        subject_id=found.pk,
    )
    return found


def _book(
    advance: Advance,
    amount: Decimal,
    *,
    day: dt.date,
    method: str,
    note: str,
    claim: ExpenseClaim | None,
    user: Any,
) -> AdvanceRepayment:
    left = advance.amount - (repaid_of(advance) + amount)
    made = AdvanceRepayment.objects.create(
        advance=advance,
        date=day,
        amount=amount,
        method=method,
        note=note,
        claim=claim,
        recorded_by_id=user.pk,
    )
    was = advance.status
    if left == 0:
        advance.status = Status.SETTLED
        advance.settled_at = clock.now()
    else:
        advance.status = Status.PARTLY_REPAID
    advance.save(update_fields=["status", "settled_at"])
    base.record_history(base.ADVANCE, advance.pk, advance.status, by=user, was=was)
    record(
        module=base.MODULE,
        action="advance.repay" if claim is None else "advance.settle_claim",
        entity_type="advance",
        entity_id=advance.pk,
        actor=base.actor_of(user),
        before={"status": was},
        after={
            "status": advance.status,
            "amount": amount,
            "method": method,
            "outstanding": left,
            **({"claim": claim.number} if claim else {}),
        },
    )
    return made


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def record_repayment(advance_id: Any, data: Mapping[str, Any], *, user: Any) -> Advance:
    found = _locked(advance_id)
    if found.employee_id == getattr(user, "employee_id", None):
        raise PermissionDenied("You cannot record repayments of your own advance.")
    if found.status not in OUTSTANDING:
        raise StateInvalid(
            "Repayments are recorded for advances that were paid and are not settled."
        )
    left = found.amount - repaid_of(found)
    amount = base.money(data.get("amount"), "amount")
    if amount > left:
        raise base.fail(
            "amount", "TOO_MUCH", f"Only {left:,.2f} {found.currency} is still outstanding."
        )
    day = base.date_of(data.get("date") or base.today().isoformat(), "date")
    if day > base.today():
        raise base.fail("date", "INVALID", "The date is in the future.")
    method = data.get("method")
    if method not in REPAYMENT_METHODS:
        raise base.fail("method", "INVALID", "Choose cash, bank or mobile.")
    _book(
        found,
        amount,
        day=day,
        method=method,
        note=base.text(data, "note", limit=300),
        claim=None,
        user=user,
    )
    return found


@requires_module(base.MODULE, base.ADVANCES)
@transaction.atomic
def settle_with_claim(advance_id: Any, claim_id: Any, *, user: Any) -> Advance:
    """Net an approved claim of the same person against the advance: the smaller of what is
    outstanding and what is still to be paid for the claim moves from the payout to the advance. A
    claim that is covered in full is reimbursed with nothing paid out."""
    if not _enabled(base.EXPENSES):
        raise StateInvalid(
            "Expense claims are switched off, so there is nothing to settle against."
        )
    found = _locked(advance_id)  # lock order: advance, then claim
    if found.employee_id == getattr(user, "employee_id", None):
        raise PermissionDenied("You cannot settle your own advance.")
    if found.status not in OUTSTANDING:
        raise StateInvalid("Only an advance that was paid and is not settled can be settled.")
    try:
        claim = ExpenseClaim.objects.select_for_update().get(pk=claim_id)
    except (ExpenseClaim.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Expense claim not found.") from None
    if claim.employee_id != found.employee_id:
        raise NotFound("Expense claim not found.")
    if claim.status != ExpenseClaim.Status.APPROVED:
        raise StateInvalid("Only an approved claim that is not paid yet can be settled.")
    if claim.currency != found.currency:
        raise StateInvalid("The claim and the advance are in different currencies.")
    amount = min(found.amount - repaid_of(found), payments.due(claim))
    if amount <= 0:
        raise StateInvalid("Nothing is left to settle.")
    day = base.today()
    _book(
        found,
        amount,
        day=day,
        method="claim",
        note=f"Settled against {claim.number}",
        claim=claim,
        user=user,
    )
    claim.netted_amount += amount
    claim.save(update_fields=["netted_amount"])
    record(
        module=base.MODULE,
        action="expense_claim.net",
        entity_type="expense_claim",
        entity_id=claim.pk,
        actor=base.actor_of(user),
        after={"advance": found.number, "amount": amount, "netted_amount": claim.netted_amount},
    )
    if payments.due(claim) == 0:
        payments.settle_in_full(claim, user, day)
    return found


def _enabled(feature: str) -> bool:
    from orgflow.modules.modules.interface import current

    return current().state.is_feature_enabled(feature)
