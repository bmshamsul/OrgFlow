"""Create demo HR data: document types, a default onboarding template and a few profile values
(development and test databases only).

Runs only when no HR document type, template or value exists and never enables the module:
enabling HR is a choice the person testing makes. The rows are written directly (the HR services
need the module enabled), so no audit entries are created for this synthetic data.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.hr import config
from orgflow.modules.hr.models import (
    EmployeeEquipment,
    HrDocumentType,
    HrField,
    HrFieldValue,
    OnboardingTaskTemplate,
    OnboardingTemplate,
    ProfileRequest,
    ProfileRequestItem,
)
from orgflow.modules.people.interface import employees

DOCUMENT_TYPES = (
    # name, private, requires expiry, required of every employee
    ("National ID copy", True, False, True),
    ("Educational certificate", False, False, True),
    ("Certificate", False, False, False),
    ("Contract", True, True, False),
    ("Signed employment contract", True, False, False),
)
TASKS = (
    # title, description, assignee rule, days after the start, kind, document type, equipment kind.
    # A task of kind profile, equipment, account or document finishes by itself from evidence.
    ("Prepare a laptop", "Record the laptop you give.", "hr", 0, "equipment", "", "laptop"),
    (
        "Create the sign-in account",
        "Give access: it is done when the person has an active account.",
        "hr",
        0,
        "account",
        "",
        "",
    ),
    (
        "Welcome and introduce the team",
        "First-day meeting with the team.",
        "line_manager",
        1,
        "manual",
        "",
        "",
    ),
    (
        "Complete your profile",
        "Fill in what is missing: details, documents and what HR asks for.",
        "employee",
        3,
        "profile",
        "",
        "",
    ),
    (
        "Collect the signed contract",
        "Upload it, or ask the employee to.",
        "hr",
        7,
        "document",
        "Signed employment contract",
        "",
    ),
    (
        "Collect the National ID copy",
        "Upload it, or ask the employee to.",
        "hr",
        7,
        "document",
        "National ID copy",
        "",
    ),
    (
        "30-day check-in",
        "How is it going? Agree goals for the next quarter.",
        "line_manager",
        30,
        "manual",
        "",
        "",
    ),
)
# The demo laptop: an existing employee already has one issued a month ago.
LAPTOP_OWNER = "sales.head@zoje.test"
# The demo request: HR asks the service engineer for one field and one document.
REQUEST_EMPLOYEE = "service.engineer@zoje.test"
REQUEST_BY = "hr.head@zoje.test"
GENDERS = ("female", "male")
TYPES = ("permanent", "permanent", "contract", "probation")


class Command(BaseCommand):
    help = "Create demo HR document types, an onboarding template and profile values."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_hr runs only when ORGFLOW_ENV is development or test.")
        if (
            HrDocumentType.objects.exists()
            or OnboardingTemplate.objects.filter(purpose="onboarding").exists()
            or HrFieldValue.objects.exists()
        ):
            raise CommandError("HR demo data already exists.")
        with transaction.atomic():
            for name, private, expiry, required in DOCUMENT_TYPES:
                HrDocumentType.objects.create(
                    name=name, private=private, requires_expiry=expiry, required=required
                )
            doc_types = {t.name: t for t in HrDocumentType.objects.all()}
            config.default_self_edit()
            template = OnboardingTemplate.objects.create(name="New employee", is_default=True)
            OnboardingTaskTemplate.objects.bulk_create(
                [
                    OnboardingTaskTemplate(
                        template=template,
                        order=index * 10,
                        title=title,
                        description=description,
                        assignee_rule=rule,
                        due_offset_days=offset,
                        kind=kind,
                        document_type=doc_types.get(type_name) if type_name else None,
                        equipment_kind=equipment,
                    )
                    for index, (
                        title,
                        description,
                        rule,
                        offset,
                        kind,
                        type_name,
                        equipment,
                    ) in enumerate(TASKS, start=1)
                ]
            )
            by_key = {f.key: f for f in HrField.objects.filter(is_system=True)}
            filled = 0
            for index, person in enumerate(
                employees().select_related("branch").order_by("employee_code")
            ):
                branch = person.branch
                country = branch.country if branch and branch.country else "BD"
                city = branch.city if branch and branch.city else "Dhaka"
                for key, value in (
                    ("gender", GENDERS[index % 2]),
                    ("nationality", country),
                    ("employment_type", TYPES[index % len(TYPES)]),
                    ("present_address", f"House {index + 1}, Road {index + 3}, {city}"),
                ):
                    HrFieldValue.objects.create(employee=person, field=by_key[key], value=value)
                    filled += 1
            asked = self._demo_request(by_key) + self._demo_laptop()
        self.stdout.write(
            f"Created {len(DOCUMENT_TYPES)} document types, 1 onboarding template "
            f"and {filled} profile values{asked}."
        )

    def _demo_laptop(self) -> str:
        """One laptop, issued a month ago to the head of sales (ZOJE demo accounts only)."""
        owner = User.objects.filter(email__iexact=LAPTOP_OWNER).first()
        if not (owner and owner.employee_id):
            return ""
        EmployeeEquipment.objects.create(
            employee_id=owner.employee_id,
            kind="laptop",
            make_model="Dell Latitude 5440",
            serial_or_tag="DL5440-ZJ-0091",
            issued_on=clock.now().date() - dt.timedelta(days=30),
            condition="new",
            created_by=User.objects.filter(email__iexact=REQUEST_BY).first(),
        )
        return " and 1 laptop record"

    def _demo_request(self, by_key: dict[str, HrField]) -> str:
        """One open request (ZOJE demo accounts only): HR asks the service engineer for the
        emergency contact phone and the national ID copy."""
        engineer = User.objects.filter(email__iexact=REQUEST_EMPLOYEE).first()
        requester = User.objects.filter(email__iexact=REQUEST_BY).first()
        field = by_key.get("emergency_contact_phone")
        doctype = HrDocumentType.objects.filter(name="National ID copy").first()
        if not (engineer and engineer.employee_id and requester and field and doctype):
            return ""
        request = ProfileRequest.objects.create(
            employee_id=engineer.employee_id,
            requested_by=requester,
            note="Please add your emergency contact and a copy of your national ID.",
        )
        ProfileRequestItem.objects.create(request=request, kind="field", field=field)
        ProfileRequestItem.objects.create(request=request, kind="document", document_type=doctype)
        return " and 1 open profile request"
