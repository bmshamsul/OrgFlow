"""Demo history, offboarding: an exit and an approved, paid final settlement for everybody who
left (development and test databases only).

Every employee who is inactive, has a leaving date and no exit gets one: the exit type, the notice
given before the last working day, a finished offboarding checklist (HR), and a final settlement
prepared and submitted by the Accountant, approved by the Owner (a different person) and paid two
days later, all through the real services with the clock pinned to those days. The settlement
rules are the company's; the seed only chooses the annual leave type for encashment when the
rules name none. Idempotent: somebody with an exit is left alone.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import at, parse_day, pick, require_dev, roll
from orgflow.modules.accounts.interface import User, an_owner
from orgflow.modules.hr import interface as hr
from orgflow.modules.payroll import providers, settlement_config, settlements
from orgflow.modules.payroll.models import FinalSettlement
from orgflow.modules.people.interface import employees

TYPES = ("resignation", "resignation", "resignation", "termination", "end_of_contract")
METHODS = ("bank", "bank", "mobile")


def _negative(found: Any) -> bool:
    warnings = ((found.calculated or {}).get("result") or {}).get("warnings") or []
    return "negative_net" in warnings


class Command(BaseCommand):
    help = "Create exits and paid final settlements for the people who left (dev and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_offboarding")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().date()
        accountant = User.objects.filter(email="accounts@zoje.test").first()
        owner = an_owner()
        if accountant is None or owner is None:
            self.stdout.write("offboarding: no accountant or owner account; nothing to do")
            return
        self._rules()
        exits = made = 0
        leavers = [
            e
            for e in employees(include_inactive=True)
            if e.status == "inactive"
            and e.left_on is not None
            and start <= e.left_on <= today
            and e.work_email.endswith("@zoje.test")
        ]
        for person in sorted(leavers, key=lambda e: (e.left_on, e.employee_code)):
            lwd = person.left_on
            if lwd is None:
                continue
            kind = pick(TYPES, person.employee_code, "exit-type")
            days = 14 if roll(person.employee_code, "notice", modulo=3) == 0 else 30
            notice = lwd - dt.timedelta(days=days) if kind == "resignation" else None
            with clock.frozen(at(notice or lwd, 10)):
                row = hr.write_history_exit(
                    person.pk,
                    exit_type=kind,
                    notice_given_on=notice,
                    last_working_day=lwd,
                    reason={
                        "resignation": "Personal reasons",
                        "termination": "Performance",
                        "end_of_contract": "Contract ended",
                    }[kind],
                    rehire_eligible=kind != "termination",
                    by=accountant,
                )
            if row is not None:
                exits += 1
            existing = FinalSettlement.objects.filter(employee=person).first()
            if existing is not None and existing.status != FinalSettlement.Status.DRAFT:
                continue
            with clock.frozen(at(lwd, 17)):
                found = existing or settlements.prepare(person.pk, user=accountant)
                if _negative(settlements.recalculate(found.pk, user=accountant)):
                    # HR waives the notice shortfall when it would leave the person owing money,
                    # as a person who left short of notice in the demo is not chased for it.
                    settlements.set_notice_waiver(
                        found.pk,
                        {"waived": True, "reason": "Notice shortfall waived by HR."},
                        user=accountant,
                    )
                settlements.submit(found.pk, user=accountant)
            with clock.frozen(at(lwd + dt.timedelta(days=1), 11)):
                settlements.approve(found.pk, user=owner, note="Checked against the exit.")
            paid_on = lwd + dt.timedelta(days=2)
            with clock.frozen(at(paid_on, 15)):
                settlements.mark_paid(
                    found.pk,
                    {
                        "method": pick(METHODS, person.employee_code, "method"),
                        "paid_on": paid_on.isoformat(),
                        "reference": f"FS-{person.employee_code}",
                    },
                    user=accountant,
                )
            made += 1
        self.stdout.write(f"offboarding: {exits} exits, {made} final settlements")

    @staticmethod
    def _rules() -> None:
        """Encash the annual leave when the company's rules name no leave type yet."""
        current = settlement_config.get_settings()
        if current.leave_type_ids:
            return
        annual = [t for t in providers.encashable_leave_types() if "annual" in t["name"].lower()]
        if annual:
            settlement_config.update(
                {"leave_type_ids": [str(annual[0]["id"])], "encash_cap_days": 30}
            )
