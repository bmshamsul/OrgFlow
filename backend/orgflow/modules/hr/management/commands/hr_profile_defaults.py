"""Apply the profile-completion defaults to an existing database (PO decision 2026-12-20, item 4).

* the document types "National ID copy" and "Educational certificate" become required (the second
  is created, not private, when it does not exist);
* the onboarding task "Complete your profile" (assignee: the employee) becomes a ``profile`` task,
  in the templates and in the running checklists where it is still open: no done button, done by
  itself when the profile is complete.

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
        if changes:
            self.stdout.write("Changed:\n" + "\n".join(f"- {line}" for line in changes))
        else:
            self.stdout.write("Nothing to change: the defaults are already in place.")
