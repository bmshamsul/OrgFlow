"""Banks, wallet providers and payment file layouts: the lists HR and payroll set up (delivery B).

Both are plain configuration (``payroll.component.manage``): no personal data and no pay amounts,
so the audit entries record them in full. A bank, provider or layout that is in use is made
inactive instead of removed.
"""

import re
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, DependencyViolation, NotFound
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll import payment_render
from orgflow.modules.payroll.config import bad, text, unknown_fields
from orgflow.modules.payroll.models import (
    EmployeePaymentMethod,
    PaymentFileExport,
    PaymentFileLayout,
    PaymentInstitution,
)

MODULE = "payroll"
STRUCTURES = "payroll.structures"
_ROUTING = re.compile(r"^[0-9]{3,20}$")


# --- banks and wallet providers -----------------------------------------------------------------


def institution_snapshot(i: PaymentInstitution) -> dict[str, Any]:
    return {
        "kind": i.kind,
        "name": i.name,
        "routing_number": i.routing_number,
        "is_active": i.is_active,
    }


def get_institution(institution_id: Any) -> PaymentInstitution | None:
    try:
        return PaymentInstitution.objects.filter(pk=institution_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def institutions(*, kind: str | None = None, include_inactive: bool = True) -> Any:
    queryset = PaymentInstitution.objects.all()
    if kind:
        queryset = queryset.filter(kind=kind)
    return queryset if include_inactive else queryset.filter(is_active=True)


def routing(value: Any, field: str) -> str:
    cleaned = text(value, field, maximum=20, required=False)
    if cleaned and not _ROUTING.fullmatch(cleaned):
        raise bad(field, "INVALID", "A routing number has digits only (3 to 20).")
    return cleaned


def _institution_values(
    data: Mapping[str, Any], current: PaymentInstitution | None
) -> dict[str, Any]:
    unknown_fields(data, {"kind", "name", "routing_number", "is_active"})
    values: dict[str, Any] = {}
    if current is None or "kind" in data:
        kind = data.get("kind")
        if kind not in ("bank", "wallet"):
            raise bad("kind", "INVALID", "Choose bank or wallet.")
        if current is not None and kind != current.kind:
            raise bad("kind", "IMMUTABLE", "The kind of a bank or provider cannot change.")
        values["kind"] = kind
    if current is None or "name" in data:
        values["name"] = text(data.get("name"), "name", maximum=100)
    if current is None or "routing_number" in data:
        values["routing_number"] = routing(data.get("routing_number"), "routing_number")
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise bad("is_active", "INVALID", "Use true or false.")
        values["is_active"] = data["is_active"]
    kind_now = values.get("kind", current.kind if current else "bank")
    if kind_now == "wallet" and values.get("routing_number"):
        raise bad("routing_number", "INVALID", "A wallet provider has no routing number.")
    return values


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_institution(
    data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> PaymentInstitution:
    values = _institution_values(data, None)
    try:
        with transaction.atomic():
            created = PaymentInstitution.objects.create(**values)
    except IntegrityError:
        raise Conflict("A bank or provider with this name already exists.") from None
    record(
        module=MODULE,
        action="payment_institution.create",
        entity_type="payment_institution",
        entity_id=created.pk,
        actor=actor,
        after=institution_snapshot(created),
    )
    return created


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_institution(
    institution_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> PaymentInstitution:
    found = get_institution(institution_id)
    if found is None:
        raise NotFound("Bank or provider not found.")
    values = _institution_values(data, found)
    before = institution_snapshot(found)
    for name, value in values.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A bank or provider with this name already exists.") from None
    record(
        module=MODULE,
        action="payment_institution.update",
        entity_type="payment_institution",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=institution_snapshot(found),
    )
    return found


def institution_in_use(institution: PaymentInstitution) -> bool:
    if EmployeePaymentMethod.objects.filter(institution=institution).exists():
        return True
    needle = str(institution.pk)
    return any(
        needle in layout.spec.get("filter", {}).get("institution_ids", [])
        for layout in PaymentFileLayout.objects.all()
    )


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_institution(institution_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_institution(institution_id)
    if found is None:
        raise NotFound("Bank or provider not found.")
    if institution_in_use(found):
        raise DependencyViolation("It is in use. Make it inactive instead.")
    before = institution_snapshot(found)
    found.delete()
    record(
        module=MODULE,
        action="payment_institution.delete",
        entity_type="payment_institution",
        entity_id=institution_id,
        actor=actor,
        before=before,
    )


# --- layouts ------------------------------------------------------------------------------------


def layout_snapshot(layout: PaymentFileLayout) -> dict[str, Any]:
    return {
        "name": layout.name,
        "applies_to": layout.applies_to,
        "is_active": layout.is_active,
        "file_type": layout.spec.get("file_type"),
        "columns": [c["field"] for c in layout.spec.get("columns", [])],
    }


def get_layout(layout_id: Any) -> PaymentFileLayout | None:
    try:
        return PaymentFileLayout.objects.filter(pk=layout_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def layouts(*, include_inactive: bool = True) -> Any:
    queryset = PaymentFileLayout.objects.all()
    return queryset if include_inactive else queryset.filter(is_active=True)


def _check_institutions(spec: Mapping[str, Any]) -> None:
    ids = spec["filter"]["institution_ids"]
    if not ids:
        return
    found = (
        {str(i.pk) for i in PaymentInstitution.objects.filter(pk__in=ids)} if _uuids(ids) else set()
    )
    missing = [i for i in ids if i not in found]
    if missing:
        raise bad(
            "spec.filter.institution_ids", "INVALID", "Choose banks or providers from the list."
        )


def _uuids(values: list[str]) -> bool:
    import uuid

    try:
        for value in values:
            uuid.UUID(value)
    except ValueError:
        return False
    return True


def _layout_values(data: Mapping[str, Any], current: PaymentFileLayout | None) -> dict[str, Any]:
    unknown_fields(data, {"name", "applies_to", "spec", "is_active"})
    values: dict[str, Any] = {}
    if current is None or "name" in data:
        values["name"] = text(data.get("name"), "name", maximum=100)
    applies = data.get("applies_to", current.applies_to if current else None)
    if applies not in payment_render.APPLIES_TO:
        raise bad("applies_to", "INVALID", "Choose bank, mobile_wallet or any.")
    values["applies_to"] = applies
    if current is None or "spec" in data or "applies_to" in data:
        spec = payment_render.normalize_spec(
            data.get("spec", current.spec if current else None), applies
        )
        _check_institutions(spec)
        values["spec"] = spec
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise bad("is_active", "INVALID", "Use true or false.")
        values["is_active"] = data["is_active"]
    return values


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def create_layout(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> PaymentFileLayout:
    values = _layout_values(data, None)
    try:
        with transaction.atomic():
            created = PaymentFileLayout.objects.create(**values)
    except IntegrityError:
        raise Conflict("A layout with this name already exists.") from None
    record(
        module=MODULE,
        action="payment_layout.create",
        entity_type="payment_layout",
        entity_id=created.pk,
        actor=actor,
        after=layout_snapshot(created),
        security=True,
    )
    return created


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def update_layout(
    layout_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> PaymentFileLayout:
    found = get_layout(layout_id)
    if found is None:
        raise NotFound("Layout not found.")
    values = _layout_values(data, found)
    before = layout_snapshot(found)
    for name, value in values.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A layout with this name already exists.") from None
    record(
        module=MODULE,
        action="payment_layout.update",
        entity_type="payment_layout",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=layout_snapshot(found),
        security=True,
    )
    return found


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def delete_layout(layout_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = get_layout(layout_id)
    if found is None:
        raise NotFound("Layout not found.")
    if PaymentFileExport.objects.filter(layout=found).exists():
        raise DependencyViolation("It was used for an export. Make it inactive instead.")
    before = layout_snapshot(found)
    found.delete()
    record(
        module=MODULE,
        action="payment_layout.delete",
        entity_type="payment_layout",
        entity_id=layout_id,
        actor=actor,
        before=before,
        security=True,
    )


# --- examples -----------------------------------------------------------------------------------


def _cols(*items: tuple[str, str, int | None]) -> list[dict[str, Any]]:
    return [{"field": f, "label": label, "width": w} for f, label, w in items]


EXAMPLES: tuple[dict[str, Any], ...] = (
    {
        "name": "Example: generic bank CSV (check with your bank)",
        "applies_to": "bank",
        "spec": {
            "file_type": "csv",
            "header_row": True,
            "columns": _cols(
                ("account_number", "Account number", None),
                ("account_name", "Account name", None),
                ("amount", "Amount", None),
                ("routing_number", "Routing number", None),
            ),
        },
    },
    {
        "name": "Example: generic bKash bulk CSV (check with bKash)",
        "applies_to": "mobile_wallet",
        "spec": {
            "file_type": "csv",
            "header_row": True,
            "columns": [
                {"field": "wallet_number", "label": "Wallet number"},
                {"field": "amount", "label": "Amount"},
                {"field": "reference", "label": "Reference", "text": "Salary {run_period}"},
            ],
        },
    },
    {
        "name": "Example: generic Nagad bulk CSV (check with Nagad)",
        "applies_to": "mobile_wallet",
        "spec": {
            "file_type": "csv",
            "header_row": True,
            "columns": [
                {"field": "wallet_number", "label": "Mobile number"},
                {"field": "amount", "label": "Amount"},
                {"field": "employee_name", "label": "Name"},
                {"field": "reference", "label": "Remarks", "text": "Salary {run_period}"},
            ],
        },
    },
    {
        "name": "Example: fixed-width bank file (check with your bank)",
        "applies_to": "bank",
        "spec": {
            "file_type": "fixed_width",
            "header_row": False,
            "encoding": "ascii",
            "date_format": "YYYYMMDD",
            "amount": {"decimals": 2, "thousands": "", "decimal_mark": "."},
            "header_text": "H{date}{count}",
            "trailer_text": "T{count}{total}",
            "columns": [
                {"field": "account_number", "label": "Account", "width": 20},
                {"field": "account_name", "label": "Name", "width": 30},
                {"field": "amount", "label": "Amount", "width": 14, "align": "right", "pad": "0"},
                {
                    "field": "reference",
                    "label": "Reference",
                    "width": 20,
                    "text": "Salary {run_period}",
                },
            ],
        },
    },
)


def install_examples() -> int:
    """Add the example layouts that do not exist yet (by name), straight into the table so it
    also works while Payroll is switched off (like the other data commands). Returns how many
    were added."""
    made = 0
    for example in EXAMPLES:
        if PaymentFileLayout.objects.filter(name__iexact=example["name"]).exists():
            continue
        PaymentFileLayout.objects.create(
            name=example["name"],
            applies_to=example["applies_to"],
            spec=payment_render.normalize_spec(example["spec"], example["applies_to"]),
        )
        made += 1
    return made
