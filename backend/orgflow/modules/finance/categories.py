"""Expense categories and Finance settings (FIN-01). Both need ``finance.category.manage``."""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import Conflict, DependencyViolation, NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.finance import base
from orgflow.modules.finance.models import (
    BudgetLine,
    BudgetRevision,
    ExpenseCategory,
    FinanceSettings,
)
from orgflow.modules.modules.interface import requires_module

FIELDS = (
    "name",
    "code",
    "is_active",
    "requires_receipt_above",
    "daily_limit",
    "monthly_limit",
)


def snapshot(c: ExpenseCategory) -> dict[str, Any]:
    return {name: getattr(c, name) for name in FIELDS}


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []

    def collect(action: Any) -> None:
        try:
            action()
        except ValidationFailed as exc:
            errors.extend(exc.details)

    if creating or "name" in data:

        def name() -> None:
            clean["name"] = base.text(data, "name", limit=100, required=True, label="The name")

        collect(name)
    if creating or "code" in data:

        def code() -> None:
            raw = base.text(data, "code", limit=20, required=True, label="The code").upper()
            if not base.CODE_PATTERN.match(raw):
                raise base.fail("code", "INVALID", "Use letters, digits, - and _ only.")
            clean["code"] = raw

        collect(code)
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            errors.append(base.error("is_active", "INVALID", "Must be true or false."))
        else:
            clean["is_active"] = data["is_active"]
    for name_ in ("requires_receipt_above", "daily_limit", "monthly_limit"):
        if name_ in data:
            zero = name_ == "requires_receipt_above"  # zero means a receipt is always needed

            def amount(n: str = name_, z: bool = zero) -> None:
                clean[n] = base.optional_money(data[n], n, allow_zero=z)

            collect(amount)
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _locked(category_id: Any) -> ExpenseCategory:
    try:
        return ExpenseCategory.objects.select_for_update().get(pk=category_id)
    except (ExpenseCategory.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Expense category not found.") from None


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def create_category(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> ExpenseCategory:
    clean = _clean(data, creating=True)
    try:
        with transaction.atomic():
            made = ExpenseCategory.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A category with this name or code already exists.") from None
    record(
        module=base.MODULE,
        action="expense_category.create",
        entity_type="expense_category",
        entity_id=made.pk,
        actor=actor,
        after=snapshot(made),
    )
    return made


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def update_category(
    category_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> ExpenseCategory:
    found = _locked(category_id)
    clean = _clean(data, creating=False)
    before = snapshot(found)
    for name, value in clean.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A category with this name or code already exists.") from None
    record(
        module=base.MODULE,
        action="expense_category.update",
        entity_type="expense_category",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=snapshot(found),
    )
    return found


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def delete_category(category_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = _locked(category_id)
    if (
        found.items.exists()
        or BudgetLine.objects.filter(category=found).exists()
        or BudgetRevision.objects.filter(category=found).exists()
    ):
        raise DependencyViolation("This category is in use. Make it inactive instead.")
    before, pk = snapshot(found), found.pk
    found.delete()
    record(
        module=base.MODULE,
        action="expense_category.delete",
        entity_type="expense_category",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- settings ---------------------------------------------------------------------------------


def get_settings() -> FinanceSettings:
    found, _ = FinanceSettings.objects.get_or_create(key="default")
    return found


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def update_settings(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> FinanceSettings:
    current = FinanceSettings.objects.select_for_update().filter(key="default").first()
    if current is None:
        current = get_settings()
    unknown = sorted(set(data) - {"large_claim_threshold"})
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This setting does not exist.")
    before = {"large_claim_threshold": current.large_claim_threshold}
    if "large_claim_threshold" in data:
        current.large_claim_threshold = base.optional_money(
            data["large_claim_threshold"], "large_claim_threshold"
        )
        current.save()
    record(
        module=base.MODULE,
        action="finance_settings.update",
        entity_type="finance_settings",
        entity_id=current.pk,
        actor=actor,
        before=before,
        after={"large_claim_threshold": current.large_claim_threshold},
    )
    return current
