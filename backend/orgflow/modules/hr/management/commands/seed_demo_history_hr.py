"""Demo history, HR: onboarding, equipment, documents and confirmations for the history people
(development and test databases only).

For the employees ``seed_demo_history_people`` created: a profile value, an ID copy, a certificate
and a signed contract, a laptop (returned when the person left), and an onboarding checklist whose
tasks are done by evidence a few days after joining (the people who joined this month still have
tasks open). Confirmation entries are added for everyone who joined in the period. Rows are written
directly because the HR services refuse people who have already left. Idempotent: an employee who
already has equipment, documents or a settled checklist is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import at, fake_pdf, parse_day, pick, require_dev
from orgflow.modules.accounts.interface import User, active_user_for_employee, an_owner
from orgflow.modules.files import interface as files
from orgflow.modules.hr.models import (
    EmployeeDocument,
    EmployeeEquipment,
    EmploymentEvent,
    HrDocumentType,
    HrField,
    HrFieldValue,
    OnboardingChecklist,
)
from orgflow.modules.people.interface import employees

# Days after joining by which each kind of task is normally done.
DONE_AFTER = {"equipment": 0, "account": 1, "manual": 2, "document": 3, "profile": 7}
MAKES = ("Dell Latitude 5440", "Lenovo ThinkPad E14", "HP ProBook 440 G10", "Acer TravelMate P2")
DOCUMENTS = ("National ID copy", "Educational certificate", "Signed employment contract")


class Command(BaseCommand):
    help = "Create HR history for the history people (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_hr")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(at(start).tzinfo).date()
        owner = an_owner()
        hr_user = User.objects.filter(email="hr.head@zoje.test").first() or owner
        types = {t.name: t for t in HrDocumentType.objects.all()}
        field = HrField.objects.filter(key="disability").first()
        done = docs = gear = confirmations = 0
        people = [
            e
            for e in employees(include_inactive=True)
            if e.employee_code > "E00035" and e.joined_on
        ]
        for employee in people:
            joined = employee.joined_on
            if joined is None:
                continue
            end = min(today, employee.left_on or today)
            if EmployeeEquipment.objects.filter(employee=employee).exists():
                continue
            with transaction.atomic():
                with clock.frozen(at(joined, 11)):
                    serial = f"LT-{employee.employee_code}"
                    EmployeeEquipment.objects.create(
                        employee=employee,
                        kind="laptop",
                        make_model=pick(MAKES, employee.employee_code),
                        serial_or_tag=serial,
                        issued_on=joined,
                        condition="new",
                        created_by=hr_user,
                        returned_on=employee.left_on,
                        return_note="Returned at exit." if employee.left_on else "",
                    )
                    gear += 1
                    if field is not None:
                        HrFieldValue.objects.get_or_create(
                            employee=employee,
                            field=field,
                            defaults={"value": "no", "updated_by": hr_user},
                        )
                    if (end - joined).days >= 3:
                        for name in DOCUMENTS:
                            kind = types.get(name)
                            if kind is None:
                                continue
                            code = employee.employee_code
                            upload = files.upload(
                                user=owner,
                                purpose="hr.document",
                                filename=f"{name.lower().replace(' ', '-')}-{code}.pdf",
                                content=fake_pdf(name, (employee.full_name, "Demo document")),
                            )
                            row = EmployeeDocument.objects.create(
                                employee=employee,
                                document_type=kind,
                                title=name,
                                file_id=upload.pk,
                                uploaded_by=owner,
                                issued_on=joined,
                            )
                            files.link(
                                upload.pk,
                                user=owner,
                                owner_module="hr",
                                owner_type="hr.document",
                                owner_id=row.pk,
                                purpose="hr.document",
                            )
                            docs += 1
                done += self._settle(employee, joined, end, hr_user)
                if (
                    joined >= start
                    and joined + dt.timedelta(days=180) <= end
                    and not EmploymentEvent.objects.filter(
                        employee=employee, kind="confirmation"
                    ).exists()
                ):
                    when = joined + dt.timedelta(days=180)
                    with clock.frozen(at(when, 15)):
                        EmploymentEvent.objects.create(
                            employee=employee,
                            kind="confirmation",
                            effective_date=when,
                            details={"text": "Confirmed after probation."},
                            created_by=hr_user,
                        )
                    confirmations += 1
        # Confirmation entries for the people who joined earlier in the demo company.
        for employee in employees(include_inactive=True):
            if not employee.joined_on or employee.employee_code > "E00035":
                continue
            when = employee.joined_on + dt.timedelta(days=180)
            if (
                when >= start
                and when <= today
                and not EmploymentEvent.objects.filter(
                    employee=employee, kind="confirmation"
                ).exists()
            ):
                with clock.frozen(at(when, 15)):
                    EmploymentEvent.objects.create(
                        employee=employee,
                        kind="confirmation",
                        effective_date=when,
                        details={"text": "Confirmed after probation."},
                        created_by=hr_user,
                    )
                confirmations += 1
        self.stdout.write(
            f"hr: equipment {gear}, documents {docs}, tasks done {done}, "
            f"confirmations {confirmations}"
        )

    @staticmethod
    def _settle(employee: Any, joined: dt.date, end: dt.date, hr_user: Any) -> int:
        checklist = (
            OnboardingChecklist.objects.filter(employee=employee).order_by("created_at").first()
        )
        if checklist is None:
            return 0
        account = active_user_for_employee(employee.pk)
        had_account = account is not None or User.objects.filter(employee_id=employee.pk).exists()
        finished = 0
        open_left = 0
        for task in checklist.tasks.all():
            due = joined + dt.timedelta(days=DONE_AFTER.get(task.kind, 2))
            if task.kind == "manual" and "30-day" in task.title:
                due = joined + dt.timedelta(days=30)
            if due > end:
                open_left += 1
                continue
            when = at(due, 14)
            task.done_at = when
            task.done_by = hr_user
            task.updated_at = when
            if task.kind == "account" and not had_account:
                task.waived_at = when
                task.waived_by = hr_user
                task.waive_reason = "Works from the shop floor; no sign-in needed."
            elif task.kind == "manual":
                task.note = "Done."
            task.save(
                update_fields=[
                    "done_at",
                    "done_by",
                    "updated_at",
                    "waived_at",
                    "waived_by",
                    "waive_reason",
                    "note",
                ]
            )
            finished += 1
        status = "in_progress"
        if open_left == 0:
            status = "complete"
        elif employee.left_on:
            status = "cancelled"
        if status != checklist.status:
            checklist.status = status
            checklist.save(update_fields=["status", "updated_at"])
        return finished
