from django.db import migrations


class Migration(migrations.Migration):
    """A push message never shows notification text (BR-99): the setting is gone."""

    dependencies = [
        ("organization", "0005_organization_push_preview"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="organization", name="chk_organization_push_preview"
        ),
        migrations.RemoveField(model_name="organization", name="push_preview"),
    ]
