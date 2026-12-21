"""Apply the profile-completion defaults to an existing database (PO decision 2026-12-20, item 4).

* the document types "National ID copy" and "Educational certificate" become required (the second
  is created, not private, when it does not exist);
* the onboarding task "Complete your profile" (assignee: the employee) becomes a ``profile`` task,
  in the templates and in the running checklists where it is still open: no done button, done by
  itself when the profile is complete.

Also (PO decision 2026-12-21, onboarding by evidence):

* "Prepare laptop and accounts" becomes two tasks, "Prepare a laptop" (an equipment task, laptop)
  and "Create the sign-in account" (an account task);
* "Collect signed contract and ID copy" becomes "Collect the signed contract" (a document task for
  the type "Signed employment contract", created when missing) and "Collect the National ID copy".

The same split is made in the running checklists where the old task is still open (the two tasks
keep the due date and the assignee). Tasks already done are left as they were.

Safe to run again: it changes only what differs and prints what it changed. It never creates a
request, never touches values or documents, and works whether or not HR is enabled.
"""

from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.hr.models import (
    HrDocumentType,
    OnboardingTask,
    OnboardingTaskTemplate,
)

CONTRACT_TYPE = "Signed employment contract"
ID_TYPE = "National ID copy"
# old title -> the tasks that replace it:
# (title, description, kind, document type name, equipment kind)
SPLITS = {
    "prepare laptop and accounts": (
        ("Prepare a laptop", "Record the laptop you give.", "equipment", "", "laptop"),
        (
            "Create the sign-in account",
            "Give access: it is done when the person has an active account.",
            "account",
            "",
            "",
        ),
    ),
    "collect signed contract and ID copy": (
        (
            "Collect the signed contract",
            "Upload it, or ask the employee to.",
            "document",
            CONTRACT_TYPE,
            "",
        ),
        (
            "Collect the National ID copy",
            "Upload it, or ask the employee to.",
            "document",
            ID_TYPE,
            "",
        ),
    ),
}

REQUIRED_TYPES = (("National ID copy", True), ("Educational certificate", False))
PROFILE_TASK = "Complete your profile"


def _audit(action: str, entity_type: str, entity_id: Any, after: dict[str, Any]) -> None:
    try:
        record(
            module="hr",
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            actor=SYSTEM_ACTOR,
            after=after,
            context={"command": "hr_profile_defaults"},
        )
    except (ModuleDisabled, FeatureDisabled):
        return  # HR is off: the change is still made, and printed below


class Command(BaseCommand):
    help = "Make the standard ID and certificate documents required and the profile task automatic."

    def handle(self, *args: Any, **options: Any) -> None:
        changes: list[str] = []
        with transaction.atomic():
            for name, private in REQUIRED_TYPES:
                found = HrDocumentType.objects.filter(name__iexact=name).first()
                if found is None:
                    found = HrDocumentType.objects.create(name=name, private=private, required=True)
                    changes.append(f"created the required document type {name!r}")
                    _audit("hr_document_type.create", "hr.document_type", found.pk, {"name": name})
                elif not found.required:
                    found.required = True
                    found.save(update_fields=["required", "updated_at"])
                    changes.append(f"made the document type {found.name!r} required")
                    _audit(
                        "hr_document_type.update",
                        "hr.document_type",
                        found.pk,
                        {"name": found.name, "required": True},
                    )
            found_contract = HrDocumentType.objects.filter(name__iexact=CONTRACT_TYPE).first()
            if found_contract is None:
                found_contract = HrDocumentType.objects.create(
                    name=CONTRACT_TYPE, private=True, required=False
                )
                changes.append(f"created the document type {CONTRACT_TYPE!r}")
                _audit(
                    "hr_document_type.create",
                    "hr.document_type",
                    found_contract.pk,
                    {"name": CONTRACT_TYPE},
                )
            self._split_tasks(changes)
            templates = OnboardingTaskTemplate.objects.filter(
                title__iexact=PROFILE_TASK, assignee_rule="employee", kind="manual"
            )
            for task in templates.select_related("template"):
                task.kind = "profile"
                task.save(update_fields=["kind", "updated_at"])
                changes.append(f"template {task.template.name!r}: {task.title!r} is now automatic")
            running = OnboardingTask.objects.filter(
                title__iexact=PROFILE_TASK,
                assignee_rule="employee",
                kind="manual",
                done_at__isnull=True,
                checklist__status="in_progress",
            )
            count = running.update(kind="profile")
            if count:
                changes.append(f"{count} open {PROFILE_TASK!r} task(s) in running checklists")
        self._report(changes)

    def _report(self, changes: list[str]) -> None:
        if changes:
            self.stdout.write("Changed:\n" + "\n".join(f"- {line}" for line in changes))
        else:
            self.stdout.write("Nothing to change: the defaults are already in place.")

    def _types(self) -> dict[str, HrDocumentType]:
        return {t.name.lower(): t for t in HrDocumentType.objects.all()}

    def _split_tasks(self, changes: list[str]) -> None:
        types = self._types()
        for old, parts in SPLITS.items():
            first, second = parts
            for task in OnboardingTaskTemplate.objects.filter(
                title__iexact=old, kind="manual"
            ).select_related("template"):
                for index, (title, description, kind, type_name, equipment) in enumerate(parts):
                    values = {
                        "title": title,
                        "description": description,
                        "kind": kind,
                        "document_type": types.get(type_name.lower()) if type_name else None,
                        "equipment_kind": equipment,
                    }
                    if index == 0:
                        for name, value in values.items():
                            setattr(task, name, value)
                        task.save()
                    else:
                        OnboardingTaskTemplate.objects.create(
                            template=task.template,
                            order=task.order + 5,
                            assignee_rule=task.assignee_rule,
                            assignee_user=task.assignee_user,
                            due_offset_days=task.due_offset_days,
                            **values,
                        )
                changes.append(
                    f"template {task.template.name!r}: {old!r} is now "
                    f"{first[0]!r} and {second[0]!r}"
                )
            running = 0
            for open_task in OnboardingTask.objects.filter(
                title__iexact=old,
                kind="manual",
                done_at__isnull=True,
                checklist__status="in_progress",
            ):
                for index, (title, description, kind, type_name, equipment) in enumerate(parts):
                    values = {
                        "title": title,
                        "description": description,
                        "kind": kind,
                        "document_type": types.get(type_name.lower()) if type_name else None,
                        "equipment_kind": equipment,
                    }
                    if index == 0:
                        for name, value in values.items():
                            setattr(open_task, name, value)
                        open_task.save()
                    else:
                        OnboardingTask.objects.create(
                            checklist=open_task.checklist,
                            order=open_task.order + 5,
                            assignee_rule=open_task.assignee_rule,
                            assignee_user=open_task.assignee_user,
                            due_on=open_task.due_on,
                            **values,
                        )
                running += 1
            if running:
                changes.append(f"{running} open {old!r} task(s) in running checklists were split")
