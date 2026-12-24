"""Demo history, requisitions: a few requests every month, decided by the line manager and mostly
fulfilled (development and test databases only).

Each request is filled from the fields of its type. Most are approved and then fulfilled by the
warehouse, some rejected or cancelled; the ones from the last days wait for approval or for
fulfilment. Numbers continue the series of the year (REQ-yyyy-nnnnn). Idempotent: a month that
already has a history requisition is skipped.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    month_end,
    month_starts,
    parse_day,
    pick,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User, active_user_for_employee
from orgflow.modules.approvals.interface import line_approver_for, write_history_request
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employees
from orgflow.modules.requisitions.models import Requisition, RequisitionHistory, RequisitionType
from orgflow.modules.requisitions.services import next_number

MARK = "Demo history"
TEXT = {
    "supplier": ("ZOJE Taizhou head office", "Dhaka Sewing Parts Ltd.", "Aman Machinery Traders"),
    "part_numbers_and_description": (
        "Needle bar assembly, hook set and presser feet for lockstitch machines",
        "Motor belts and bobbin cases for overlock machines",
        "Feed dogs and throat plates, 20 sets",
    ),
    "course": (
        "Advanced lockstitch service",
        "Electronic sewing machine troubleshooting",
        "Customer handling workshop",
        "Excel for accountants",
    ),
    "provider": ("ZOJE Technical Academy", "BGMEA training centre", "Local training institute"),
    "why_do_you_need_it": (
        "A customer in Gazipur wants a two-week trial before ordering 40 machines.",
        "The showroom display needs the new model for the dealer meeting.",
        "Demonstration at the trade fair stall.",
    ),
}


def _fill(fields: list[dict[str, Any]], seed: tuple[Any, ...]) -> dict[str, Any]:
    values: dict[str, Any] = {}
    for field in fields:
        key, kind = field["key"], field["type"]
        if not field.get("required") and roll(*seed, key, modulo=3) == 0:
            continue
        if kind in ("text", "long_text"):
            values[key] = pick(
                TEXT.get(
                    key, ("As discussed with the manager.", "Details attached to the request.")
                ),
                *seed,
                key,
            )
        elif kind in ("number", "decimal"):
            values[key] = 2 + roll(*seed, key, modulo=40)
        elif kind == "date":
            values[key] = (
                seed[0] + dt.timedelta(days=14 + roll(*seed, key, modulo=60))
            ).isoformat()
        elif kind == "single_choice":
            options = [o["value"] for o in field.get("options", []) if not o.get("retired")]
            if options:
                values[key] = pick(options, *seed, key)
        elif kind == "yes_no":
            values[key] = roll(*seed, key, modulo=2) == 0
    return values


class Command(BaseCommand):
    help = "Create requisition history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_requisitions")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        kinds = list(
            RequisitionType.objects.filter(
                is_active=True,
                name__in=("Spare parts purchase", "Demo machine for showroom", "Training request"),
            )
        )
        keeper = User.objects.filter(email="warehouse@zoje.test").first()
        if not kinds or keeper is None:
            self.stdout.write("requisitions: no request types; nothing to do")
            return
        made = open_ = 0
        for first in month_starts(start, today):
            last = min(month_end(first), today)
            if Requisition.objects.filter(
                note=MARK, submitted_at__date__gte=first, submitted_at__date__lte=last
            ).exists():
                continue
            people = [
                e
                for e in employees(include_inactive=True)
                if e.joined_on
                and e.job_title
                and e.branch is not None
                and e.branch.code != "CN"
                and e.joined_on <= last
                and (e.left_on is None or e.left_on >= first)
            ]
            rows = []
            for n in range(3 + roll(first, "n", modulo=4)):
                person = pick(people, first, n, "p")
                day = first + dt.timedelta(days=roll(first, n, "d", modulo=(last - first).days + 1))
                if day < person.joined_on or (person.left_on and day > person.left_on):
                    continue
                rows.append((day, n, person))
            with transaction.atomic():
                for day, n, person in sorted(rows, key=lambda r: r[0]):
                    pending = self._one(day, n, person, kinds, keeper, today)
                    made += 1
                    open_ += pending
        self.stdout.write(f"requisitions: created {made} (waiting {open_})")

    def _one(
        self,
        day: dt.date,
        n: int,
        person: Any,
        kinds: list[RequisitionType],
        keeper: Any,
        today: dt.date,
    ) -> int:
        approver, escalated = line_approver_for(person.pk)
        if approver is None:
            return 0
        own = active_user_for_employee(person.pk) or approver
        kind = pick(kinds, day, n, person.employee_code, "k")
        values = _fill(kind.fields, (day, n, person.employee_code))
        submitted = at(day, 10, 40)
        decided = submitted + dt.timedelta(hours=6 + roll(day, n, "h", modulo=40))
        r = roll(day, n, person.employee_code, "state", modulo=100)
        recent = day >= today - dt.timedelta(days=5)
        if decided > clock.now() or (recent and r % 2 == 0):
            status, outcome = "submitted", "pending"
        elif r < 9:
            status, outcome = "rejected", "rejected"
        elif r < 12:
            status, outcome = "cancelled", "cancelled"
        else:
            status, outcome = "approved", "approved"
        fulfilled_at = None
        if status == "approved" and kind.name != "Training request":
            when = decided + dt.timedelta(days=2 + roll(day, n, "f", modulo=9))
            if when <= clock.now() and roll(day, n, "ful", modulo=100) < 85:
                status, fulfilled_at = "fulfilled", when
        amount = (
            Decimal(5000 + 1500 * roll(day, n, "amt", modulo=40)) if kind.amount_required else None
        )
        with clock.frozen(submitted):
            requisition = Requisition.objects.create(
                number=next_number(submitted.year),
                requisition_type=kind,
                requester=person,
                department_id=person.department_id,
                branch_id=person.branch_id,
                title=f"{kind.name}: {person.first_name}'s request, {day:%d %b %Y}",
                description="Raised through OrgFlow.",
                values=values,
                amount=amount,
                currency=get_organization().base_currency if amount else "",
                needed_by=day + dt.timedelta(days=14 + roll(day, n, "nb", modulo=30)),
                status="submitted",
                submitted_at=submitted,
                note=MARK,
                created_by=own,
            )
            RequisitionHistory.objects.create(
                requisition=requisition, from_status="draft", to_status="submitted", by=own
            )
        request = write_history_request(
            "requisitions.request",
            requisition.pk,
            requested_by=own,
            requester_employee_id=person.pk,
            outcome=outcome,
            approver=approver,
            submitted_at=submitted,
            decided_at=decided,
            comment="Not in this quarter's budget." if outcome == "rejected" else "",
            escalated_from=escalated,
        )
        requisition.approval_request_id = request.pk
        requisition.status = status
        if fulfilled_at:
            requisition.fulfilled_at = fulfilled_at
            requisition.fulfilled_by = keeper
        with clock.frozen(fulfilled_at or (decided if outcome != "pending" else submitted)):
            requisition.save()
            if outcome != "pending":
                RequisitionHistory.objects.create(
                    requisition=requisition,
                    from_status="submitted",
                    to_status="approved" if status in ("approved", "fulfilled") else status,
                    by=approver if outcome != "cancelled" else own,
                )
        if fulfilled_at:
            with clock.frozen(fulfilled_at):
                RequisitionHistory.objects.create(
                    requisition=requisition,
                    from_status="approved",
                    to_status="fulfilled",
                    by=keeper,
                )
        return int(outcome == "pending")
