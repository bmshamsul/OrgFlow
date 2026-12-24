"""Demo history, forms: a few submissions per quarter of the forms that exist (development and
test databases only).

IT support requests (approved by the line manager, most of them) and service visit reports (no
approval). Answers are filled from each form's fields. Idempotent: a form and month that already
has a history submission is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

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
from orgflow.modules.accounts.interface import User
from orgflow.modules.approvals.interface import line_approver_for, write_history_request
from orgflow.modules.forms.models import Form, Submission
from orgflow.modules.people.interface import employees

TEXT = {
    "subject": (
        "Laptop is very slow",
        "Cannot print from the shared printer",
        "VPN does not connect",
        "Need access to the shared folder",
        "Email keeps asking for the password",
    ),
    "details": (
        "It started this morning and affects my work.",
        "Please check when you have time.",
        "Happens every day after lunch.",
    ),
    "customer": (
        "Gazipur Apparels Ltd.",
        "Savar Knitwear Ltd.",
        "Narayanganj Garments Co.",
        "Ashulia Fashion Wear Ltd.",
    ),
    "machine_model": ("ZOJE lockstitch", "ZOJE 4-thread overlock", "ZOJE flatlock", "ZOJE bartack"),
    "work_done": (
        "Replaced the needle bar and adjusted the tension.",
        "Cleaned and oiled the machine, checked the motor belt.",
        "Trained two operators on threading and tension.",
    ),
}


def _answers(fields: list[dict[str, Any]], seed: tuple[Any, ...]) -> dict[str, Any]:
    values: dict[str, Any] = {}
    for field in fields:
        key, kind = field["key"], field["type"]
        if not field.get("required") and roll(*seed, key, modulo=2) == 0:
            continue
        if kind in ("text", "long_text"):
            values[key] = pick(TEXT.get(key, ("Done as planned.", "No problems.")), *seed, key)
        elif kind in ("number", "decimal"):
            values[key] = 1 + roll(*seed, key, modulo=20)
        elif kind == "date":
            values[key] = seed[0].isoformat()
        elif kind == "single_choice":
            options = [o["value"] for o in field.get("options", []) if not o.get("retired")]
            if options:
                values[key] = pick(options, *seed, key)
        elif kind == "yes_no":
            values[key] = roll(*seed, key, modulo=4) == 0
    return values


class Command(BaseCommand):
    help = "Create form submission history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_forms")
        start = parse_day(options["from_date"], "--from")
        now = clock.now()
        today = now.astimezone(ZONE).date()
        forms = list(Form.objects.filter(is_active=True))
        fallback = User.objects.filter(email="hr.officer@zoje.test").first()
        made = open_ = 0
        for form in forms:
            for first in month_starts(start, today):
                last = min(month_end(first), today)
                if Submission.objects.filter(
                    form=form, created_at__date__gte=first, created_at__date__lte=last
                ).exists():
                    continue
                if roll(form.name, first, "any", modulo=100) >= 55:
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
                for n in range(1 + roll(form.name, first, "n", modulo=3)):
                    person = pick(people, form.name, first, n, "p")
                    day = first + dt.timedelta(
                        days=roll(form.name, first, n, "d", modulo=(last - first).days + 1)
                    )
                    if day < person.joined_on or (person.left_on and day > person.left_on):
                        continue
                    open_ += self._submit(form, person, day, n, fallback, now, today)
                    made += 1
        self.stdout.write(f"forms: submissions {made} (waiting {open_})")

    def _submit(
        self,
        form: Form,
        person: Any,
        day: dt.date,
        n: int,
        fallback: Any,
        now: dt.datetime,
        today: dt.date,
    ) -> int:
        from orgflow.modules.accounts.interface import active_user_for_employee

        submitter = active_user_for_employee(person.pk) or fallback
        sent = at(day, 10 + n, 20)
        values = _answers(form.fields, (day, n, form.name, person.employee_code))
        status, outcome, pending = "submitted", None, 0
        approver, escalated = line_approver_for(person.pk)
        if form.requires_approval and approver is not None:
            decided = sent + dt.timedelta(hours=3 + roll(day, n, "h", modulo=30))
            r = roll(day, n, person.employee_code, form.name, modulo=100)
            if decided > now or (day >= today - dt.timedelta(days=4) and r % 2 == 0):
                outcome = "pending"
                pending = 1
            elif r < 10:
                status, outcome = "rejected", "rejected"
            else:
                status, outcome = "approved", "approved"
        with clock.frozen(sent):
            submission = Submission.objects.create(
                form=form,
                submitter=submitter,
                employee=person,
                department_id=person.department_id,
                branch_id=person.branch_id,
                values=values,
                status="submitted",
            )
        if outcome is not None and approver is not None:
            request = write_history_request(
                "forms.submission",
                submission.pk,
                requested_by=submitter,
                requester_employee_id=person.pk,
                outcome=outcome,
                approver=approver,
                submitted_at=sent,
                decided_at=decided,
                comment="Please open a ticket with a screenshot." if outcome == "rejected" else "",
                escalated_from=escalated,
            )
            submission.approval_request_id = request.pk
            submission.status = status
            with clock.frozen(decided if outcome != "pending" else sent):
                submission.save()
        return pending
