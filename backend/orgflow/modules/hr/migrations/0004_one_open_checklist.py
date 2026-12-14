"""At most one checklist in progress per employee and template (a double start is a 409)."""

from typing import Any

from django.db import migrations, models


def close_duplicates(apps: Any, schema_editor: Any) -> None:
    """Cancel all but the newest of duplicate open checklists so the constraint can be added."""
    model = apps.get_model("hr", "OnboardingChecklist")
    seen: set[tuple[Any, Any]] = set()
    rows = model.objects.filter(status="in_progress", template__isnull=False).order_by(
        "-created_at", "-id"
    )
    for row in rows:
        key = (row.employee_id, row.template_id)
        if key in seen:
            row.status = "cancelled"
            row.save(update_fields=["status"])
        seen.add(key)


class Migration(migrations.Migration):
    dependencies = [("hr", "0003_backfill_joined")]

    operations = [
        migrations.RunPython(close_duplicates, migrations.RunPython.noop),
        migrations.AddConstraint(
            model_name="onboardingchecklist",
            constraint=models.UniqueConstraint(
                condition=models.Q(("status", "in_progress")),
                fields=("employee", "template"),
                name="uniq_onbchecklist_open",
            ),
        ),
    ]
