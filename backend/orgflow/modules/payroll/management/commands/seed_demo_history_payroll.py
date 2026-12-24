"""Demo history, payroll: salary history and one finalized, published run for every past month
(development and test databases only).

1. Salaries. People without a salary (the history people) get one that follows their pay grade;
   people who have a single salary row get yearly increments (about nine in ten, in January,
   after a six-month probation): the existing row becomes the latest increment and earlier rows
   are added behind it, so today's pay does not change.
2. Runs. For every month from ``--from`` up to last month that has no run yet, the run is created,
   calculated by the Accountant with the real calculation, finalized by the Owner (a different
   person) and its payslips are published. Eid bonuses are passed for the months before each Eid
   (the bonus types are switched on only while those runs calculate).
Idempotent: a month that has a run and a person who has more than one salary row are left alone.
"""

import datetime as dt
from decimal import ROUND_HALF_UP, Decimal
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
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User, an_owner
from orgflow.modules.payroll import payslips, runs
from orgflow.modules.payroll.models import (
    BonusType,
    EmployeeSalary,
    SalaryOverride,
    SalaryStructure,
)
from orgflow.modules.people.interface import employees

# Months whose run pays an Eid bonus (the month before the festival).
FITR = {(2024, 4), (2025, 3), (2026, 3)}
ADHA = {(2024, 6), (2025, 6), (2026, 5)}
PROBATION_DAYS = 180


def _round_hundred(value: Decimal) -> Decimal:
    return (value / 100).quantize(Decimal(1), rounding=ROUND_HALF_UP) * 100


class Command(BaseCommand):
    help = "Create payroll history: salary increments and monthly runs (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_payroll")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        calculator = User.objects.get(email="accounts@zoje.test")
        owner = an_owner()
        structure = SalaryStructure.objects.filter(is_active=True).order_by("created_at").first()
        if structure is None:
            self.stdout.write("payroll: no salary structure; nothing to do")
            return
        added_new, increments = self._salaries(start, today, owner, structure)
        adha = self._adha_bonus()
        made = published = 0
        for first in month_starts(start, today):
            key = (first.year, first.month)
            if first >= today.replace(day=1) or runs.run_for(*key) is not None:
                continue
            ids = [str(b.pk) for b in self._bonus(key, adha)]
            done = self._run(first, ids, calculator, owner, bool(options["dry_run"]))
            made += 1
            published += done
        self.stdout.write(
            f"payroll: new salaries {added_new}, increments {increments}, runs {made}, "
            f"payslips {published}"
        )

    # --- salaries ---------------------------------------------------------------------------

    def _salaries(
        self, start: dt.date, today: dt.date, owner: Any, structure: SalaryStructure
    ) -> tuple[int, int]:
        people = [e for e in employees(include_inactive=True) if e.joined_on and e.job_title]
        current_by_title: dict[str, list[Decimal]] = {}
        for row in EmployeeSalary.objects.filter(effective_to__isnull=True).select_related(
            "employee"
        ):
            current_by_title.setdefault(row.employee.job_title, []).append(row.basic)
        created = changed = 0
        for employee in people:
            rows = list(EmployeeSalary.objects.filter(employee=employee).order_by("effective_from"))
            joined = employee.joined_on
            if joined is None:
                continue
            code = employee.employee_code
            years = [
                y
                for y in range(max(start.year, joined.year), today.year + 1)
                if dt.date(y, 1, 1) >= joined + dt.timedelta(days=PROBATION_DAYS)
                and (employee.left_on is None or dt.date(y, 1, 1) <= employee.left_on)
                and roll(code, y, "inc", modulo=100) < 88
                and dt.date(y, 1, 1) <= today
            ]
            rates = {y: Decimal(4 + roll(code, y, "rate", modulo=7)) / 100 for y in years}
            if not rows:
                if employee.branch is None or employee.branch.code == "CN":
                    continue
                base = self._grade(employee, current_by_title)
                if base is None:
                    continue
                created += self._from_scratch(employee, base, years, rates, structure, owner)
                continue
            if len(rows) > 1 or not years or rows[0].effective_to is not None:
                continue
            changed += self._split(rows[0], years, rates)
        return created, changed

    @staticmethod
    def _grade(employee: Any, current_by_title: dict[str, list[Decimal]]) -> Decimal | None:
        title = employee.job_title.replace("Senior ", "")
        same = current_by_title.get(employee.job_title) or current_by_title.get(title)
        if same:
            return _round_hundred(min(same) * Decimal("0.85"))
        everyone = [b for values in current_by_title.values() for b in values]
        return _round_hundred(min(everyone)) if everyone else None

    @staticmethod
    def _from_scratch(
        employee: Any,
        base: Decimal,
        years: list[int],
        rates: dict[int, Decimal],
        structure: SalaryStructure,
        owner: Any,
    ) -> int:
        joined = employee.joined_on
        steps = [(joined, base)]
        level = base
        for year in years:
            level = _round_hundred(level * (1 + rates[year]))
            steps.append((dt.date(year, 1, 1), level))
        made = 0
        for n, (when, basic) in enumerate(steps):
            last = n == len(steps) - 1
            until = employee.left_on if last else steps[n + 1][0] - dt.timedelta(days=1)
            with clock.frozen(at(when, 10)):
                EmployeeSalary.objects.create(
                    employee=employee,
                    structure=structure,
                    basic=basic,
                    effective_from=when,
                    effective_to=until,
                    created_by=owner,
                )
            made += 1
        return made

    @staticmethod
    def _split(current: EmployeeSalary, years: list[int], rates: dict[int, Decimal]) -> int:
        """Turn one open salary row into a history that ends at today's amount."""
        steps: list[tuple[dt.date, Decimal]] = []
        level = current.basic
        for year in reversed(years):
            steps.append((dt.date(year, 1, 1), level))
            level = _round_hundred(level / (1 + rates[year]))
        steps.reverse()
        joined = current.effective_from
        first_basic = level
        overrides = list(current.overrides.all())
        newest_from = steps[-1][0]
        with transaction.atomic():
            current.effective_from = newest_from
            current.save(update_fields=["effective_from"])
            history = [(joined, first_basic), *steps[:-1]]
            for n, (when, basic) in enumerate(history):
                until = (history[n + 1][0] if n + 1 < len(history) else newest_from) - dt.timedelta(
                    days=1
                )
                with clock.frozen(at(when, 10)):
                    row = EmployeeSalary.objects.create(
                        employee=current.employee,
                        structure=current.structure,
                        basic=basic,
                        effective_from=when,
                        effective_to=until,
                        created_by=current.created_by,
                    )
                    for o in overrides:
                        SalaryOverride.objects.create(
                            salary=row, component=o.component, amount=o.amount, percent=o.percent
                        )
        return len(steps)

    # --- bonuses and runs -------------------------------------------------------------------

    @staticmethod
    def _adha_bonus() -> BonusType:
        found = BonusType.objects.filter(name__iexact="Eid-ul-Adha bonus").first()
        if found is not None:
            return found
        return BonusType.objects.create(
            name="Eid-ul-Adha bonus",
            calculation="percent_of_basic",
            value=Decimal("50"),
            eligible_after_months=3,
            pro_rata=True,
            taxable=True,
            is_active=False,
        )

    @staticmethod
    def _bonus(key: tuple[int, int], adha: BonusType) -> list[BonusType]:
        wanted = []
        if key in FITR:
            wanted = list(BonusType.objects.filter(name__iexact="Eid-ul-Fitr bonus"))
        elif key in ADHA:
            wanted = [adha]
        return wanted

    def _run(
        self, first: dt.date, bonus_ids: list[str], calculator: Any, owner: Any, dry_run: bool
    ) -> int:
        last = month_end(first)
        calc_day = last + dt.timedelta(days=3)
        switched = list(BonusType.objects.filter(pk__in=bonus_ids, is_active=False))
        BonusType.objects.filter(pk__in=[b.pk for b in switched]).update(is_active=True)
        try:
            with clock.frozen(at(calc_day, 11)):
                run = runs.create_run(first.year, first.month, user=calculator)
                runs.request_calculation(
                    run.pk, user=calculator, bonus_type_ids=bonus_ids if bonus_ids else None
                )
        finally:
            BonusType.objects.filter(pk__in=[b.pk for b in switched]).update(is_active=False)
        with clock.frozen(at(calc_day + dt.timedelta(days=1), 15)):
            runs.finalize_run(run.pk, user=owner)
        if dry_run:
            return 0
        with clock.frozen(at(calc_day + dt.timedelta(days=2), 10)):
            published = runs.request_publish(run.pk, user=owner)
            return payslips.publish_pending(published, owner)
