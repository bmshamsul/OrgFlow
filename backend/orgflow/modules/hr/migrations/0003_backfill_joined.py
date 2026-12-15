"""Every employee that exists when HR is installed gets a "joined" history entry."""

from typing import Any

from django.db import migrations


def backfill(apps: Any, schema_editor: Any) -> None:
    employee_model = apps.get_model("people", "Employee")
    event_model = apps.get_model("hr", "EmploymentEvent")
    for e in employee_model.objects.select_related("department", "branch", "manager").iterator():
        event_model.objects.create(
            employee=e,
            kind="joined",
            effective_date=e.joined_on or e.created_at.date(),
            details={
                "job_title": e.job_title,
                "department": e.department.name if e.department else "",
                "branch": e.branch.name if e.branch else "",
                "manager": f"{e.manager.first_name} {e.manager.last_name}".strip()
                if e.manager
                else "",
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("hr", "0002_system_fields"),
        ("people", "0004_personal_contact_dotted_line"),
    ]
    operations = [migrations.RunPython(backfill, reverse_code=migrations.RunPython.noop)]
