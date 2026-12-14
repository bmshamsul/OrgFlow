"""The approved built-in HR fields (PO decision DR-45, 2026-12-14): personal and employment
details. They are ordinary field definitions marked ``is_system``: they keep their key and type
and cannot be deleted, while their label, section, required, onboarding, private and employee-edit
settings stay editable by the administrator."""

from typing import Any

from django.db import migrations

SECTIONS = (
    ("personal", "Personal", 10),
    ("employment", "Employment", 20),
)


def _choices(*pairs: tuple[str, str]) -> list[dict[str, Any]]:
    return [{"value": v, "label": label, "retired": False} for v, label in pairs]


# key, label, section, type, options, private, on_onboarding, help text
FIELDS: tuple[tuple[str, str, str, str, list[dict[str, Any]], bool, bool, str], ...] = (
    ("date_of_birth", "Date of birth", "personal", "date", [], True, True, ""),
    (
        "gender",
        "Gender",
        "personal",
        "single_choice",
        _choices(
            ("female", "Female"),
            ("male", "Male"),
            ("other", "Other"),
            ("prefer_not_to_say", "Prefer not to say"),
        ),
        False,
        True,
        "",
    ),
    (
        "marital_status",
        "Marital status",
        "personal",
        "single_choice",
        _choices(
            ("single", "Single"),
            ("married", "Married"),
            ("divorced", "Divorced"),
            ("widowed", "Widowed"),
        ),
        False,
        False,
        "",
    ),
    ("nationality", "Nationality", "personal", "country", [], False, True, ""),
    ("national_id", "National ID number", "personal", "text", [], True, False, ""),
    ("present_address", "Present address", "personal", "long_text", [], False, True, ""),
    ("permanent_address", "Permanent address", "personal", "long_text", [], False, False, ""),
    (
        "emergency_contact_name",
        "Emergency contact name",
        "personal",
        "text",
        [],
        True,
        True,
        "Who to call if something happens.",
    ),
    (
        "emergency_contact_relation",
        "Emergency contact relationship",
        "personal",
        "text",
        [],
        True,
        False,
        "",
    ),
    (
        "emergency_contact_phone",
        "Emergency contact phone",
        "personal",
        "phone",
        [],
        True,
        True,
        "",
    ),
    (
        "employment_type",
        "Employment type",
        "employment",
        "single_choice",
        _choices(
            ("permanent", "Permanent"),
            ("contract", "Contract"),
            ("probation", "Probation"),
            ("intern", "Intern"),
            ("part_time", "Part time"),
        ),
        False,
        True,
        "",
    ),
    ("probation_end_date", "Probation end date", "employment", "date", [], False, False, ""),
    ("confirmation_date", "Confirmation date", "employment", "date", [], False, False, ""),
)


def seed(apps: Any, schema_editor: Any) -> None:
    section_model = apps.get_model("hr", "HrFieldSection")
    field_model = apps.get_model("hr", "HrField")
    sections = {}
    for key, name, order in SECTIONS:
        sections[key], _ = section_model.objects.get_or_create(
            key=key, defaults={"name": name, "order": order, "is_system": True}
        )
    for index, (key, label, section, kind, options, private, onboarding, help_text) in enumerate(
        FIELDS, start=1
    ):
        field_model.objects.get_or_create(
            key=key,
            defaults={
                "label": label,
                "help_text": help_text,
                "section": sections[section],
                "field_type": kind,
                "options": options,
                "private": private,
                "on_onboarding": onboarding,
                "is_system": True,
                "order": index * 10,
            },
        )


class Migration(migrations.Migration):
    dependencies = [("hr", "0001_initial")]
    operations = [migrations.RunPython(seed, reverse_code=migrations.RunPython.noop)]
