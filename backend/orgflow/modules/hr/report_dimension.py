"""HR's grouping of the employee report: employment type (a profile field, so it is data)."""

import uuid
from collections.abc import Collection, Mapping
from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.hr.models import HrField, HrFieldValue

FIELD_KEY = "employment_type"


def employment_type(
    employee_ids: Collection[uuid.UUID], viewer: Any
) -> Mapping[uuid.UUID, tuple[str, str]] | None:
    """{employee: (choice value, choice label)}. A private field is shown only to a viewer whose
    ``hr.private.view`` reaches everyone, so the report never reveals what the profile hides."""
    field = HrField.objects.filter(key=FIELD_KEY, is_active=True).first()
    if field is None or field.field_type != "single_choice":
        return None
    if field.private and not resolve(viewer, "hr.private.view").all:
        return None
    labels = {o["value"]: o["label"] for o in field.options}
    found: dict[uuid.UUID, tuple[str, str]] = {}
    values = HrFieldValue.objects.filter(field=field, employee_id__in=list(employee_ids))
    for employee_id, value in values.values_list("employee_id", "value"):
        if isinstance(value, str) and value:
            found[employee_id] = (value, labels.get(value, value))
    return found
