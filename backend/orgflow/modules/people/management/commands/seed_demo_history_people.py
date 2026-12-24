"""Demo history, people: twelve new employees (development and test databases only).

Eight of them joined between 2022 and 2025 and have left again (employment end, history entry,
sign-in account switched off); four join in the current month. A few transfers and a promotion are
dated in the past. Everything goes through the people services with the clock pinned to the event
date, so the history entries carry the right dates. Idempotent: a person whose work e-mail already
exists is skipped. Run through ``seed_demo_history``, which also silences audit and notifications.
"""

import datetime as dt
from dataclasses import dataclass
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import at, parse_day, require_dev
from orgflow.modules.accounts.interface import (
    active_user_for_employee,
    create_user,
    deactivate_user,
)
from orgflow.modules.organization.interface import branches, departments
from orgflow.modules.people.interface import (
    Employee,
    create_employee,
    deactivate_employee,
    employees,
    transfer_employee,
    update_employee,
)


@dataclass(frozen=True)
class Person:
    first: str
    last: str
    title: str
    department: str
    branch: str
    manager: str  # employee code
    joined: dt.date
    left: dt.date | None = None
    account: bool = False
    # (date, kind, value): kind is "title", "branch" or "manager"
    changes: tuple[tuple[dt.date, str, str], ...] = ()


D = dt.date
ROSTER = (
    Person(
        "Rashed",
        "Karim",
        "Sales Executive",
        "SAL",
        "DHK",
        "E00009",
        D(2022, 6, 15),
        D(2024, 3, 31),
        True,
    ),
    Person("Sumi", "Akter", "Storekeeper", "WH", "DHK", "E00020", D(2023, 2, 1), D(2024, 8, 31)),
    Person(
        "Faruk",
        "Hossain",
        "Service Engineer",
        "SVC",
        "DHK",
        "E00014",
        D(2022, 11, 10),
        D(2025, 1, 31),
        True,
        ((D(2024, 4, 1), "title", "Senior Service Engineer"),),
    ),
    Person(
        "Mehedi",
        "Hasan",
        "Sales Executive",
        "SAL",
        "CTG",
        "E00030",
        D(2024, 2, 5),
        D(2025, 4, 30),
        False,
        ((D(2025, 1, 1), "branch", "DHK"), (D(2025, 1, 1), "manager", "E00009")),
    ),
    Person(
        "Taslima",
        "Begum",
        "Accounts Officer",
        "FIN",
        "DHK",
        "E00023",
        D(2023, 5, 20),
        D(2025, 9, 30),
        True,
        ((D(2024, 7, 1), "title", "Senior Accounts Officer"),),
    ),
    Person("Rony", "Das", "Admin Officer", "HR", "DHK", "E00026", D(2024, 6, 1), D(2026, 2, 28)),
    Person(
        "Nasima",
        "Khatun",
        "Service Coordinator",
        "SVC",
        "DHK",
        "E00014",
        D(2024, 9, 1),
        D(2026, 5, 31),
        True,
    ),
    Person(
        "Hasan",
        "Mahmud",
        "Sales Executive",
        "SAL",
        "DHK",
        "E00009",
        D(2025, 2, 1),
        D(2026, 9, 30),
        False,
        ((D(2026, 1, 1), "title", "Senior Sales Executive"),),
    ),
    Person(
        "Afsana", "Rahman", "Sales Executive", "SAL", "DHK", "E00009", D(2026, 12, 1), None, True
    ),
    Person("Kabir", "Hossain", "Service Engineer", "SVC", "DHK", "E00014", D(2026, 12, 7)),
    Person("Sharmin", "Akter", "HR Officer", "HR", "DHK", "E00026", D(2026, 12, 14), None, True),
    Person("Imtiaz", "Ahmed", "Storekeeper", "WH", "DHK", "E00020", D(2026, 12, 21)),
)


def email_of(person: Person) -> str:
    return f"{person.first}.{person.last}@zoje.test".lower()


class Command(BaseCommand):
    help = "Create the demo history people: leavers and recent joiners (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_people")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(at(start).tzinfo).date()
        by_code = {e.employee_code: e for e in employees(include_inactive=True)}
        dept = {d.code: d.pk for d in departments(include_inactive=True)}
        branch = {b.code: b.pk for b in branches(include_inactive=True)}
        have = {e.work_email.lower() for e in by_code.values()}
        created = left = changed = 0
        for person in sorted(ROSTER, key=lambda p: p.joined):
            email = email_of(person)
            if person.joined > today or (person.left and person.left < start):
                continue
            if email in have:  # made by an earlier run: finish what that run left undone
                employee = next(e for e in by_code.values() if e.work_email.lower() == email)
            else:
                employee = self._create(person, email, dept, branch, by_code)
                created += 1
            for when, kind, value in person.changes if email not in have else ():
                if when > today:
                    continue
                with clock.frozen(at(when, 10)):
                    if kind == "title":
                        update_employee(employee.pk, {"job_title": value})
                    elif kind == "branch":
                        transfer_employee(employee.pk, branch_id=branch[value])
                    else:
                        update_employee(employee.pk, {"manager_id": by_code[value].pk})
                changed += 1
            if person.left and person.left <= today and employee.status == "active":
                with clock.frozen(at(person.left, 17)):
                    deactivate_employee(employee.pk, left_on=person.left)
                left += 1
            if person.left and person.left <= today:
                with clock.frozen(at(person.left, 17)):
                    user = self._user_of(employee)
                    if user is not None:
                        deactivate_user(user.pk)
        self.stdout.write(f"people: created {created}, left {left}, changes {changed}")

    def _create(
        self,
        person: Person,
        email: str,
        dept: dict[str, Any],
        branch: dict[str, Any],
        by_code: dict[str, Employee],
    ) -> Employee:
        with clock.frozen(at(person.joined, 9, 30)):
            employee = create_employee(
                {
                    "first_name": person.first,
                    "last_name": person.last,
                    "job_title": person.title,
                    "work_email": email,
                    "department_id": dept[person.department],
                    "branch_id": branch[person.branch],
                    "manager_id": by_code[person.manager].pk,
                    "joined_on": person.joined.isoformat(),
                }
            )
            if person.account:
                create_user(
                    {
                        "email": email,
                        "display_name": f"{person.first} {person.last}",
                        "employee_id": employee.pk,
                    }
                )
        by_code[employee.employee_code] = employee
        return employee

    @staticmethod
    def _user_of(employee: Employee) -> Any:
        return active_user_for_employee(employee.pk)
