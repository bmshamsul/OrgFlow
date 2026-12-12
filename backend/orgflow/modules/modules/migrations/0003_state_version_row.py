"""Create the single state-version row (data migration; idempotent)."""

from typing import Any

from django.db import migrations


def create(apps: Any, schema_editor: Any) -> None:
    StateVersion = apps.get_model("modules", "StateVersion")  # noqa: N806
    StateVersion.objects.get_or_create(singleton=True)


class Migration(migrations.Migration):
    dependencies = [("modules", "0002_module_state")]
    operations = [migrations.RunPython(create, reverse_code=migrations.RunPython.noop)]
