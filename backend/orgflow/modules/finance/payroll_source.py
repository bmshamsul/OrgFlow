"""Finance as the source of outstanding advances for Payroll's final settlement (PO decision
2026-12-25 00:34). Payroll never imports Finance (DR-31): it asks through this provider, registered
in ``apps.ready``, and only while Finance and its advances are enabled. When the settlement is paid
the recovered amounts are booked as repayments (method ``bank``, the note carries the settlement's
``ref`` so repeating the call changes nothing)."""

import uuid
from collections.abc import Sequence

from django.db import transaction

from orgflow.modules.accounts.interface import User
from orgflow.modules.finance import advances
from orgflow.modules.finance.models import Advance, AdvanceRepayment
from orgflow.modules.payroll.interface import AdvanceBalance, AdvanceRecovery


def outstanding(employee_id: uuid.UUID) -> list[AdvanceBalance]:
    found: list[AdvanceBalance] = []
    rows = Advance.objects.filter(
        employee_id=employee_id, status__in=advances.OUTSTANDING
    ).order_by("requested_on", "number")
    for advance in rows:
        left = advances.outstanding_of(advance)
        if left > 0:
            found.append(
                AdvanceBalance(advance.pk, advance.number, advance.purpose, left, advance.currency)
            )
    return found


@transaction.atomic
def recover(items: Sequence[AdvanceRecovery]) -> None:
    for item in items:
        if item.amount <= 0:
            continue
        marker = f"[{item.ref}]"
        if AdvanceRepayment.objects.filter(
            advance_id=item.advance_id, note__contains=marker
        ).exists():
            continue
        advance = advances._locked(item.advance_id)  # noqa: SLF001 - the same module
        left = advance.amount - advances.repaid_of(advance)
        amount = min(item.amount, left)
        if amount <= 0 or advance.status not in advances.OUTSTANDING:
            continue
        advances._book(  # noqa: SLF001
            advance,
            amount,
            day=item.date,
            method="bank",
            note=f"{item.note} {marker}"[:300],
            claim=None,
            user=User.objects.get(pk=item.by_user_id),
        )
