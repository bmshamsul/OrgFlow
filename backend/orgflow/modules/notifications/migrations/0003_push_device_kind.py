"""Push devices get a kind (fcm | expo) and a token hash for uniqueness (DR-07, FCM direct).

Additive for a code rollback: the token column keeps its name (``expo_token``); the old code still
reads it. Existing rows are Expo devices (``db_default`` expo)."""

import hashlib

from django.db import migrations, models


def fill_hashes(apps, schema_editor):  # type: ignore[no-untyped-def]
    device = apps.get_model("notifications", "PushDevice")
    for row in device.objects.all().iterator():
        row.token_hash = hashlib.sha256(row.token.encode()).hexdigest()
        row.save(update_fields=["token_hash"])


class Migration(migrations.Migration):
    dependencies = [("notifications", "0002_push_devices")]

    operations = [
        # The unique index on the token goes; uniqueness moves to the hash.
        migrations.AlterField("pushdevice", "expo_token", models.TextField()),
        migrations.SeparateDatabaseAndState(
            state_operations=[
                migrations.RenameField("pushdevice", "expo_token", "token"),
                migrations.AlterField(
                    "pushdevice", "token", models.TextField(db_column="expo_token")
                ),
            ],
            database_operations=[],
        ),
        migrations.AddField(
            "pushdevice", "token_hash", models.CharField(max_length=64, default="")
        ),
        migrations.RunPython(fill_hashes, migrations.RunPython.noop),
        migrations.AlterField(
            "pushdevice", "token_hash", models.CharField(max_length=64, unique=True)
        ),
        migrations.AddField(
            "pushdevice", "kind", models.CharField(db_default="expo", max_length=10)
        ),
        migrations.AddConstraint(
            "pushdevice",
            models.CheckConstraint(
                condition=models.Q(kind__in=["fcm", "expo"]), name="chk_pushdevice_kind"
            ),
        ),
    ]
