"""Profile completion: computed, never a manual button (PO decision 2026-12-20, item 4).

A profile is complete when every item is there:

* each required HR field has a value;
* each required document type has a document;
* each item of an open request from HR (a field or a document type) is satisfied;
* each registered check passes. Other modules add their own through
  ``register_completion_check`` (Payroll registers "Salary" while it is on); HR never imports
  them. A check answers ``True`` (there), ``False`` (missing) or ``None`` (does not apply to this
  employee, for example staff Payroll does not pay), so a check that does not apply is not counted.

``who`` says who can close a gap: ``employee`` for requested items and fields the employee may
edit, ``hr`` for everything else.
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from orgflow.modules.accounts.interface import active_user_for_employee
from orgflow.modules.hr import fieldtypes
from orgflow.modules.hr.models import (
    EmployeeDocument,
    HrDocumentType,
    HrField,
    HrFieldValue,
    ProfileRequestItem,
)
from orgflow.modules.modules.interface import current
from orgflow.modules.people.interface import Employee

logger = logging.getLogger("orgflow.hr")

CompletionCheck = Callable[[Employee], "bool | None"]


@dataclass(frozen=True)
class _Check:
    key: str
    label: str
    module: str
    feature: str | None
    check: CompletionCheck


_checks: dict[str, _Check] = {}


def register_completion_check(
    key: str,
    label: str,
    check: CompletionCheck,
    *,
    module: str,
    feature: str | None = None,
) -> None:
    """Add an item to every profile's completion while ``module`` (and ``feature``) is enabled.
    One per key; a second call replaces the first."""
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    _checks[key] = _Check(key, label, module, feature, check)


def _enabled(entry: _Check) -> bool:
    state = current().state
    if not state.is_module_enabled(entry.module):
        return False
    return entry.feature is None or state.is_feature_enabled(entry.feature)


def _item(kind: str, key: str, label: str, who: str, **extra: Any) -> dict[str, Any]:
    return {"kind": kind, "key": key, "label": label, "who": who, **extra}


def completion_of(
    employee: Employee,
    *,
    see_private_fields: bool = True,
    see_private_documents: bool = True,
) -> dict[str, Any]:
    """The completion of one employee: ``{complete, missing, hidden, filled, total, percent}``.

    ``complete``, the counts and the percentage cover everything. ``missing`` lists what the
    caller may see: a gap in a private field or a private document type the caller may not see is
    counted in ``hidden`` instead of being named."""
    # Somebody who cannot sign in fills in nothing: HR does it all (PO decision 2026-12-21).
    can_sign_in = active_user_for_employee(employee.pk) is not None
    fields = list(
        HrField.objects.filter(is_active=True, section__is_active=True).order_by(
            "section__order", "order", "label"
        )
    )
    stored = {
        row.field_id: row.value for row in HrFieldValue.objects.filter(employee_id=employee.pk)
    }
    documents_on = current().state.is_feature_enabled("hr.documents")
    held_types = (
        set(
            EmployeeDocument.objects.filter(employee_id=employee.pk, is_active=True).values_list(
                "document_type_id", flat=True
            )
        )
        if documents_on
        else set()
    )
    open_items = list(
        ProfileRequestItem.objects.filter(
            request__employee_id=employee.pk, request__closed_at__isnull=True
        )
    )
    requested_fields = {i.field_id for i in open_items if i.kind == "field"}
    requested_types = {i.document_type_id for i in open_items if i.kind == "document"}

    entries: list[tuple[dict[str, Any], bool, bool]] = []  # item, satisfied, visible
    for f in fields:
        requested = f.pk in requested_fields
        if not (f.required or requested):
            continue
        entries.append(
            (
                _item(
                    "field",
                    f.key,
                    f.label,
                    "employee" if can_sign_in and (requested or f.employee_can_edit) else "hr",
                    requested=requested,
                ),
                not fieldtypes.is_empty(stored.get(f.pk)),
                see_private_fields or not f.private,
            )
        )
    if documents_on:
        for t in HrDocumentType.objects.filter(is_active=True).order_by("name", "id"):
            requested = t.pk in requested_types
            if not (t.required or requested):
                continue
            entries.append(
                (
                    _item(
                        "document",
                        str(t.pk),
                        t.name,
                        "employee" if requested and can_sign_in else "hr",
                        requested=requested,
                    ),
                    t.pk in held_types,
                    see_private_documents or not t.private,
                )
            )
    for entry in list(_checks.values()):
        if not _enabled(entry):
            continue
        try:
            answer = entry.check(employee)
        except Exception:
            # A failing check must not break the profile: it is left out, like a failing report
            # provider.
            logger.exception("completion check failed", extra={"module_key": entry.module})
            continue
        if answer is None:
            continue
        entries.append(
            (_item("check", entry.key, entry.label, "hr", requested=False), answer, True)
        )

    total = len(entries)
    filled = sum(1 for _, ok, _ in entries if ok)
    gaps = [(item, visible) for item, ok, visible in entries if not ok]
    return {
        "complete": not gaps,
        "missing": [item for item, visible in gaps if visible],
        "hidden": sum(1 for _, visible in gaps if not visible),
        "filled": filled,
        "total": total,
        "percent": round(100 * filled / total) if total else 100,
    }
