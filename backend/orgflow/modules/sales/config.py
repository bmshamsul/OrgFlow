"""Sales settings, tax rates and the catalogue of items (SAL-02, SAL-03)."""

import functools
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, DependencyViolation, NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.sales import base
from orgflow.modules.sales.models import (
    InvoiceLine,
    Item,
    QuotationLine,
    SalesSettings,
    TaxRate,
)

SETTING_FIELDS = (
    "quotation_prefix",
    "invoice_prefix",
    "number_width",
    "default_valid_days",
    "default_payment_terms_days",
    "quotation_terms",
    "invoice_terms",
    "company_name",
    "company_address",
    "company_tax_id",
    "company_email",
    "company_phone",
    "footer",
)
_TEXT_LIMITS = {
    "quotation_terms": 2000,
    "invoice_terms": 2000,
    "company_name": 200,
    "company_address": 500,
    "company_tax_id": 60,
    "company_email": 254,
    "company_phone": 40,
    "footer": 300,
}


def get_settings() -> SalesSettings:
    found, _ = SalesSettings.objects.get_or_create(key="default")
    return found


def settings_snapshot(s: SalesSettings) -> dict[str, Any]:
    return {name: getattr(s, name) for name in SETTING_FIELDS}


def _plain_text(data: Mapping[str, Any], name: str, *, limit: int) -> str:
    return base.text(data, name, limit=limit)


def _clean_settings(data: Mapping[str, Any]) -> dict[str, Any]:
    unknown = sorted(set(data) - set(SETTING_FIELDS))
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This setting does not exist.")
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []

    def collect(action: Any) -> None:
        try:
            action()
        except ValidationFailed as exc:
            errors.extend(exc.details)

    for name in ("quotation_prefix", "invoice_prefix"):
        if name in data:

            def prefix(n: str = name) -> None:
                raw = base.text(data, n, limit=10, required=True, label="The prefix").upper()
                if not base.PREFIX_PATTERN.match(raw):
                    raise base.fail(n, "INVALID", "Use letters and digits, starting with a letter.")
                clean[n] = raw

            collect(prefix)
    for name, low, high in (
        ("number_width", 3, 8),
        ("default_valid_days", 1, 365),
        ("default_payment_terms_days", 0, 365),
    ):
        if name in data:

            def number(n: str = name, lo: int = low, hi: int = high) -> None:
                value = base.decimal(data[n], n, places=0, minimum=Decimal(lo), maximum=Decimal(hi))
                clean[n] = int(value)

            collect(number)
    for name, limit in _TEXT_LIMITS.items():
        if name not in data:
            continue
        parse: Any
        if name == "company_phone":
            parse = base.phone_of
        elif name == "company_email":
            parse = base.email_of
        else:
            parse = functools.partial(_plain_text, limit=limit)
        collect(lambda n=name, p=parse: clean.__setitem__(n, p(data, n)))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


@requires_module(base.MODULE)
@transaction.atomic
def update_settings(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> SalesSettings:
    get_settings()
    current = SalesSettings.objects.select_for_update().get(key="default")
    clean = _clean_settings(data)
    before = settings_snapshot(current)
    for name, value in clean.items():
        setattr(current, name, value)
    current.save()
    record(
        module=base.MODULE,
        action="sales_settings.update",
        entity_type="sales_settings",
        entity_id=current.pk,
        actor=actor,
        before=before,
        after=settings_snapshot(current),
    )
    return current


# --- tax rates --------------------------------------------------------------------------------


def tax_snapshot(t: TaxRate) -> dict[str, Any]:
    return {"name": t.name, "percent": t.percent, "is_active": t.is_active}


def _clean_tax(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    unknown = sorted(set(data) - {"name", "percent", "is_active"})
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []

    def collect(action: Any) -> None:
        try:
            action()
        except ValidationFailed as exc:
            errors.extend(exc.details)

    if creating or "name" in data:
        collect(
            lambda: clean.__setitem__(
                "name", base.text(data, "name", limit=60, required=True, label="The name")
            )
        )
    if creating or "percent" in data:
        collect(
            lambda: clean.__setitem__(
                "percent", base.decimal(data.get("percent"), "percent", maximum=Decimal("100"))
            )
        )
    if "is_active" in data:
        collect(lambda: clean.__setitem__("is_active", base.bool_of(data, "is_active", True)))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _tax(tax_id: Any) -> TaxRate:
    try:
        return TaxRate.objects.select_for_update().get(pk=tax_id)
    except (TaxRate.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Tax rate not found.") from None


@requires_module(base.MODULE)
@transaction.atomic
def create_tax_rate(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> TaxRate:
    clean = _clean_tax(data, creating=True)
    try:
        with transaction.atomic():
            made = TaxRate.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A tax rate with this name already exists.") from None
    record(
        module=base.MODULE,
        action="sales_tax_rate.create",
        entity_type="sales_tax_rate",
        entity_id=made.pk,
        actor=actor,
        after=tax_snapshot(made),
    )
    return made


@requires_module(base.MODULE)
@transaction.atomic
def update_tax_rate(
    tax_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> TaxRate:
    found = _tax(tax_id)
    clean = _clean_tax(data, creating=False)
    before = tax_snapshot(found)
    for name, value in clean.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A tax rate with this name already exists.") from None
    record(
        module=base.MODULE,
        action="sales_tax_rate.update",
        entity_type="sales_tax_rate",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=tax_snapshot(found),
    )
    return found


def tax_in_use(tax: TaxRate) -> bool:
    """The list queries annotate ``in_use`` (see selectors); a single object asks here."""
    if hasattr(tax, "in_use"):
        return bool(tax.in_use)
    return (
        QuotationLine.objects.filter(tax_rate=tax).exists()
        or InvoiceLine.objects.filter(tax_rate=tax).exists()
        or Item.objects.filter(default_tax=tax).exists()
    )


@requires_module(base.MODULE)
@transaction.atomic
def delete_tax_rate(tax_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = _tax(tax_id)
    if tax_in_use(found):
        raise DependencyViolation("This tax rate is in use. Make it inactive instead.")
    before, pk = tax_snapshot(found), found.pk
    found.delete()
    record(
        module=base.MODULE,
        action="sales_tax_rate.delete",
        entity_type="sales_tax_rate",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- items ------------------------------------------------------------------------------------

ITEM_FIELDS = (
    "code",
    "name",
    "description",
    "kind",
    "unit",
    "unit_price",
    "default_tax_id",
    "is_active",
)


def item_snapshot(i: Item) -> dict[str, Any]:
    return {name: getattr(i, name) for name in ITEM_FIELDS}


def _next_item_code() -> str:
    """The next free automatic code. A code someone typed by hand is skipped, never repeated."""
    for _ in range(1000):
        code = f"ITM-{base.next_sequence('ITM', 0):04d}"
        if not Item.objects.filter(code__iexact=code).exists():
            return code
    raise Conflict("No free item code was found. Enter a code yourself.")


def _clean_item(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    allowed = {
        "code",
        "name",
        "description",
        "kind",
        "unit",
        "unit_price",
        "default_tax_id",
        "is_active",
    }
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []

    def collect(action: Any) -> None:
        try:
            action()
        except ValidationFailed as exc:
            errors.extend(exc.details)

    if creating or "name" in data:
        collect(
            lambda: clean.__setitem__(
                "name", base.text(data, "name", limit=200, required=True, label="The name")
            )
        )
    if "code" in data and (data["code"] or not creating):

        def code() -> None:
            raw = base.text(data, "code", limit=20, required=True, label="The code").upper()
            if not base.CODE_PATTERN.match(raw):
                raise base.fail("code", "INVALID", "Use letters, digits, - and _ only.")
            clean["code"] = raw

        collect(code)
    if "description" in data:
        collect(lambda: clean.__setitem__("description", base.text(data, "description", limit=500)))
    if creating or "kind" in data:

        def kind() -> None:
            raw = data.get("kind", "service")
            if raw not in Item.Kind.values:
                raise base.fail("kind", "INVALID", "Choose product or service.")
            clean["kind"] = raw

        collect(kind)
    if "unit" in data:
        collect(
            lambda: clean.__setitem__(
                "unit", base.text(data, "unit", limit=20, required=True, label="The unit").lower()
            )
        )
    if creating or "unit_price" in data:
        collect(
            lambda: clean.__setitem__(
                "unit_price", base.decimal(data.get("unit_price"), "unit_price")
            )
        )
    if "default_tax_id" in data:

        def default_tax() -> None:
            raw = data["default_tax_id"]
            if raw in (None, ""):
                clean["default_tax_id"] = None
                return
            found = (
                TaxRate.objects.filter(pk=raw, is_active=True).first() if _is_uuid(raw) else None
            )
            if found is None:
                raise base.fail("default_tax_id", "INVALID", "Choose an active tax rate.")
            clean["default_tax_id"] = found.pk

        collect(default_tax)
    if "is_active" in data:
        collect(lambda: clean.__setitem__("is_active", base.bool_of(data, "is_active", True)))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _is_uuid(raw: Any) -> bool:
    import uuid

    try:
        uuid.UUID(str(raw))
        return True
    except ValueError:
        return False


def _item(item_id: Any) -> Item:
    try:
        return Item.objects.select_for_update().get(pk=item_id)
    except (Item.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Item not found.") from None


@requires_module(base.MODULE)
@transaction.atomic
def create_item(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Item:
    clean = _clean_item(data, creating=True)
    try:
        with transaction.atomic():
            if "code" not in clean:
                clean["code"] = _next_item_code()
            made = Item.objects.create(**clean)
    except IntegrityError:
        raise Conflict("An item with this code already exists.") from None
    record(
        module=base.MODULE,
        action="sales_item.create",
        entity_type="sales_item",
        entity_id=made.pk,
        actor=actor,
        after=item_snapshot(made),
    )
    return made


@requires_module(base.MODULE)
@transaction.atomic
def update_item(item_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> Item:
    found = _item(item_id)
    clean = _clean_item(data, creating=False)
    before = item_snapshot(found)
    for name, value in clean.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("An item with this code already exists.") from None
    record(
        module=base.MODULE,
        action="sales_item.update",
        entity_type="sales_item",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=item_snapshot(found),
    )
    return found


def item_in_use(item: Item) -> bool:
    if hasattr(item, "in_use"):
        return bool(item.in_use)
    return (
        QuotationLine.objects.filter(item=item).exists()
        or InvoiceLine.objects.filter(item=item).exists()
    )


@requires_module(base.MODULE)
@transaction.atomic
def delete_item(item_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = _item(item_id)
    if item_in_use(found):
        raise DependencyViolation("This item is on a document. Make it inactive instead.")
    before, pk = item_snapshot(found), found.pk
    found.delete()
    record(
        module=base.MODULE,
        action="sales_item.delete",
        entity_type="sales_item",
        entity_id=pk,
        actor=actor,
        before=before,
    )
