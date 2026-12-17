"""Reimbursements (FIN-11): paying approved expense claims.

An approved claim is payable. One payment covers one or more claims (a batch); each claim is paid
once, ever (a unique constraint on the payment line backs the status check). The amount paid is the
claim's total less what an advance already covered. Partial payments do not exist.
Nobody pays their own claim.
"""

import datetime as dt
import uuid
from collections.abc import Iterable, Mapping
from decimal import Decimal
from typing import Any

from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import Conflict, NotFound, PermissionDenied, StateInvalid
from orgflow.modules.audit.interface import record
from orgflow.modules.finance import base, claims
from orgflow.modules.finance.models import ExpenseClaim, Reimbursement, ReimbursementLine
from orgflow.modules.modules.interface import requires_module

MAX_BATCH = 100
Status = ExpenseClaim.Status


def due(claim: ExpenseClaim) -> Decimal:
    """What is still to be paid out for an approved claim."""
    return claim.total - claim.netted_amount


@requires_module(base.MODULE, base.REIMBURSEMENTS)
@transaction.atomic
def pay_claims(claim_ids: Iterable[Any], data: Mapping[str, Any], *, user: Any) -> Reimbursement:
    try:
        ids = [str(uuid.UUID(str(c))) for c in claim_ids]
    except (ValueError, TypeError, AttributeError):
        raise base.fail("claim_ids", "INVALID", "Choose claims from the list.") from None
    if not ids:
        raise base.fail("claim_ids", "REQUIRED", "Choose the claims to pay.")
    if len(ids) > MAX_BATCH or len(set(ids)) != len(ids):
        raise base.fail("claim_ids", "INVALID", f"Choose up to {MAX_BATCH} different claims.")
    paid_on = base.date_of(data.get("paid_on") or base.today().isoformat(), "paid_on")
    if paid_on > base.today():
        raise base.fail("paid_on", "INVALID", "The payment date is in the future.")
    method = data.get("method")
    if method not in base.METHODS:
        raise base.fail("method", "INVALID", "Choose cash, bank or mobile.")
    reference = base.text(data, "reference", limit=100)
    note = base.text(data, "note", limit=500)
    # Lock in key order: two payers paying overlapping batches cannot deadlock.
    locked = {
        str(c.pk): c
        for c in ExpenseClaim.objects.select_for_update().filter(pk__in=ids).order_by("pk")
    }
    if len(locked) != len(ids):
        raise NotFound("Expense claim not found.")
    for claim in locked.values():
        if claim.status == Status.REIMBURSED:
            raise StateInvalid(f"Claim {claim.number} was already paid.")
        if claim.status != Status.APPROVED:
            raise StateInvalid(f"Claim {claim.number or claim.title} is not approved.")
        if claim.employee_id == getattr(user, "employee_id", None):
            raise PermissionDenied("You cannot pay your own claim.")
    currencies = {c.currency for c in locked.values()}
    if len(currencies) != 1:
        raise StateInvalid("Claims in different currencies cannot be paid together.")
    ordered = [locked[i] for i in ids]
    total = sum((due(c) for c in ordered), Decimal("0.00"))
    try:
        with transaction.atomic():
            payment = Reimbursement.objects.create(
                paid_on=paid_on,
                method=method,
                reference=reference,
                note=note,
                total=total,
                currency=currencies.pop(),
                paid_by_id=user.pk,
            )
            for claim in ordered:
                ReimbursementLine.objects.create(
                    reimbursement=payment, claim=claim, amount=due(claim)
                )
    except IntegrityError:
        raise Conflict("A claim in this payment was already paid.") from None
    now = clock.now()
    for claim in ordered:
        claim.status = Status.REIMBURSED
        claim.reimbursed_at = now
        claim.save(update_fields=["status", "reimbursed_at"])
        base.record_history(base.CLAIM, claim.pk, "reimbursed", by=user, was="approved")
        claims.tell_claimant(claim, "finance.claim_paid", "Your expense claim was paid")
    record(
        module=base.MODULE,
        action="reimbursement.pay",
        entity_type="reimbursement",
        entity_id=payment.pk,
        actor=base.actor_of(user),
        after={
            "claims": [c.number for c in ordered],
            "total": total,
            "method": method,
            "paid_on": paid_on,
            "reference": reference,
        },
    )
    return payment


def settle_in_full(claim: ExpenseClaim, user: Any, day: dt.date) -> None:
    """Advances covered the whole claim, so nothing is paid out: the claim is reimbursed with a
    settlement entry of zero (called by the advance settlement, with the claim locked)."""
    payment = Reimbursement.objects.create(
        paid_on=day,
        method="settlement",
        reference="",
        note="Covered by advances",
        total=Decimal("0.00"),
        currency=claim.currency,
        paid_by_id=user.pk,
    )
    ReimbursementLine.objects.create(reimbursement=payment, claim=claim, amount=Decimal("0.00"))
    claim.status = Status.REIMBURSED
    claim.reimbursed_at = clock.now()
    claim.save(update_fields=["status", "reimbursed_at"])
    base.record_history(
        base.CLAIM, claim.pk, "reimbursed", by=user, was="approved", note="Covered by advances"
    )
    claims.tell_claimant(claim, "finance.claim_paid", "Your expense claim was settled")
