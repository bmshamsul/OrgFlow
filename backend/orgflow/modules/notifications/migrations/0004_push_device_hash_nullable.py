"""``token_hash`` may be empty, so that a code rollback (whose release inserts devices without it)
keeps registering phones. The current code always sets it; the unique index stays."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("notifications", "0003_push_device_kind")]

    operations = [
        migrations.AlterField(
            "pushdevice",
            "token_hash",
            models.CharField(max_length=64, unique=True, null=True, blank=True),
        ),
    ]
