"""Leave as the source of balances for the final settlement (PO decision 2026-12-25 00:34).

Payroll never imports Leave. It asks this source (registered in ``apps.ready``, consulted only
while Leave and its balances feature are enabled) for the days a leaving employee still has, and
at payment it hands the encashed days back; they become one ledger entry (reason ``adjustment``)
per settlement and leave type. The entry's ``ref`` is unique per call, so repeating changes
nothing; the ledger is append-only.
"""

import datetime as dt
import uuid
from collections.abc import Sequence
from decimal import Decimal

from django.db import transaction

from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveLedgerEntry, LeaveType
from orgflow.modules.payroll.interface import LeaveBalance, LeaveEncashment


def types() -> list[tuple[uuid.UUID, str]]:
    """Active, paid leave types with a yearly entitlement."""
    return [
        (t.pk, t.name)
        for t in LeaveType.objects.filter(is_active=True, paid=True, annual_days__gt=0).order_by(
            "name"
        )
    ]


def balances(employee_id: uuid.UUID, as_of: dt.date) -> list[LeaveBalance]:
    """The days left in each paid type in the year of ``as_of`` (never negative)."""
    found: list[LeaveBalance] = []
    with transaction.atomic():
        services.lock_employee(employee_id)
        for leave_type in LeaveType.objects.filter(is_active=True, paid=True, annual_days__gt=0):
            services.ensure_entitlement(employee_id, leave_type, as_of.year)
            left = services.balance(employee_id, leave_type.pk, as_of.year)
            found.append(LeaveBalance(leave_type.pk, leave_type.name, max(left, Decimal(0))))
    return sorted(found, key=lambda b: b.name)


def encash(items: Sequence[LeaveEncashment]) -> None:
    """Take the encashed days out of the balance. Call inside the caller's transaction."""
    for item in items:
        if item.days <= 0:
            continue
        if LeaveLedgerEntry.objects.filter(
            ref=item.ref, reason=LeaveLedgerEntry.Reason.ADJUSTMENT
        ).exists():
            continue
        services.lock_employee(item.employee_id)
        leave_type = LeaveType.objects.get(pk=item.leave_type_id)
        services.ensure_entitlement(item.employee_id, leave_type, item.year)
        entry = services._add_entry(  # noqa: SLF001 - the ledger writer of this module
            item.employee_id,
            leave_type.pk,
            item.year,
            -services.q2(item.days),
            LeaveLedgerEntry.Reason.ADJUSTMENT,
            ref=item.ref,
            note=item.note,
        )
        record(
            module="leave",
            action="leave_balance.payroll_encashment",
            entity_type="leave_balance",
            entity_id=f"{item.employee_id}:{leave_type.pk}:{item.year}",
            actor=SYSTEM_ACTOR,
            context={"days": services.q2(item.days), "ref": item.ref, "entry": str(entry.pk)},
        )
