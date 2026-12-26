from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("organization", "0007_two_step"),
    ]

    operations = [
        migrations.AddField(
            model_name="organization",
            name="directory_reach",
            field=models.CharField(
                choices=[
                    ("company", "Whole company"),
                    ("office", "Same office"),
                    ("department", "Same department"),
                    ("nobody", "Only their manager and reports"),
                ],
                db_default="company",
                default="company",
                max_length=12,
            ),
        ),
    ]
