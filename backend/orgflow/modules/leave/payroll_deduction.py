"""Leave as a source of "lates from leave first" for Payroll (PO decision 2026-12-25 00:34).

Payroll never imports Leave. It asks this source (registered in ``apps.ready``, consulted only
while Leave and its balances feature are enabled) which leave types a company may choose, how many
days a person can still give, and at finalize it hands over the days to take. The days become one
ledger entry of reason ``payroll_lates`` per payroll run line (``ref`` is unique, so repeating the
call changes nothing). The ledger is append-only: there is no un-finalize in Payroll; a mistaken
deduction is returned by a balance adjustment.
"""

import uuid
from collections.abc import Collection, Sequence
from decimal import ROUND_FLOOR, Decimal
from typing import Any

from django.db import transaction

from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveLedgerEntry, LeaveType
from orgflow.modules.payroll.interface import LeaveDeduction


def types() -> list[tuple[uuid.UUID, str]]:
    """Active, paid leave types with a yearly entitlement."""
    return [
        (t.pk, t.name)
        for t in LeaveType.objects.filter(is_active=True, paid=True, annual_days__gt=0).order_by(
            "name"
        )
    ]


def available(
    employee_ids: Collection[uuid.UUID], leave_type_id: uuid.UUID, year: int
) -> dict[uuid.UUID, Decimal]:
    """Whole days each person can give from the type in ``year`` (never negative)."""
    leave_type = LeaveType.objects.filter(pk=leave_type_id, is_active=True, paid=True).first()
    if leave_type is None:
        return {}
    found: dict[uuid.UUID, Decimal] = {}
    for employee_id in employee_ids:
        with transaction.atomic():
            services.lock_employee(employee_id)
            services.ensure_entitlement(employee_id, leave_type, year)
            left = services.balance(employee_id, leave_type.pk, year)
        found[employee_id] = max(left, Decimal(0)).to_integral_value(rounding=ROUND_FLOOR)
    return found


def record_deductions(deductions: Sequence[LeaveDeduction]) -> list[uuid.UUID]:
    """Take the days. Returns the employees whose balance cannot cover them; then nothing for them
    is written. Call inside the caller's transaction."""
    short: list[uuid.UUID] = []
    for item in deductions:
        if item.days <= 0:
            continue
        if LeaveLedgerEntry.objects.filter(
            ref=item.ref, reason=LeaveLedgerEntry.Reason.PAYROLL_LATES
        ).exists():
            continue
        leave_type = LeaveType.objects.get(pk=item.leave_type_id)
        services.lock_employee(item.employee_id)
        services.ensure_entitlement(item.employee_id, leave_type, item.year)
        if services.balance(item.employee_id, leave_type.pk, item.year) < item.days:
            short.append(item.employee_id)
            continue
        entry: Any = services._add_entry(  # noqa: SLF001 - the ledger writer of this module
            item.employee_id,
            leave_type.pk,
            item.year,
            -services.q2(item.days),
            LeaveLedgerEntry.Reason.PAYROLL_LATES,
            ref=item.ref,
            note=item.note,
        )
        record(
            module="leave",
            action="leave_balance.payroll_lates",
            entity_type="leave_balance",
            entity_id=f"{item.employee_id}:{leave_type.pk}:{item.year}",
            actor=SYSTEM_ACTOR,
            context={"days": services.q2(item.days), "ref": item.ref, "entry": str(entry.pk)},
        )
    return short
