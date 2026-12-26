"""How each employee is paid: bank account, mobile wallet, cash or cheque (delivery B).

A change follows the salary rule (maker-checker): it is saved as a pending
``PaymentMethodChange`` and a different person who holds ``payroll.salary.approve`` for the
employee approves it; nobody asks for or approves a change to their own method. Account and wallet
numbers are sensitive (BR-56): lists show the last four characters, the audit entries never record
the numbers, and only holders of ``payroll.salary.manage`` in scope (and the export) see them whole.
"""

import datetime as dt
import re
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    StateInvalid,
)
from orgflow.common.phone import normalize_phone
from orgflow.modules.accounts.interface import responsible_holders
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.payroll import config, payment_setup
from orgflow.modules.payroll.errors import OwnPaymentMethod, SamePerson
from orgflow.modules.payroll.models import (
    EmployeePaymentMethod,
    PaymentInstitution,
    PaymentMethodChange,
)
from orgflow.modules.people.interface import employee as find_employee

MODULE = "payroll"
STRUCTURES = "payroll.structures"
SALARY_APPROVE = "payroll.salary.approve"
LINK = "/payroll/payment-method-changes"
KINDS = ("bank", "mobile_wallet", "cash", "cheque")
_SENSITIVE = ("account_number", "wallet_number", "routing_number", "current")
_ACCOUNT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ./-]{2,39}$")
_BD_WALLET = re.compile(r"^\+8801[3-9][0-9]{8}$")
_FIELDS = {
    "kind",
    "institution_id",
    "branch_name",
    "routing_number",
    "account_name",
    "account_number",
    "wallet_number",
    "effective_from",
    "reason",
}


def mask(value: str) -> str:
    """The last four characters behind asterisks; nothing for an empty value."""
    if not value:
        return ""
    return "****" + value[-4:] if len(value) > 4 else "****"


def wallet_number(value: Any, field: str = "wallet_number") -> str:
    """A Bangladesh mobile number in international form (+8801XXXXXXXXX)."""
    if not isinstance(value, str) or not value.strip():
        raise config.bad(field, "REQUIRED", "Give the wallet number.")
    compact = re.sub(r"[\s\-().]", "", value)
    if re.fullmatch(r"01[3-9][0-9]{8}", compact):
        compact = "+88" + compact
    elif re.fullmatch(r"8801[3-9][0-9]{8}", compact):
        compact = "+" + compact
    normalized = normalize_phone(compact)
    if not normalized or not _BD_WALLET.fullmatch(normalized):
        raise config.bad(field, "INVALID", "Give a Bangladesh mobile number such as 01712345678.")
    return normalized


def _institution(data: Mapping[str, Any], kind: str) -> PaymentInstitution:
    wanted = "bank" if kind == "bank" else "wallet"
    found = payment_setup.get_institution(data.get("institution_id"))
    if found is None or found.kind != wanted or not found.is_active:
        label = "bank" if kind == "bank" else "wallet provider"
        raise config.bad("institution_id", "INVALID", f"Choose a {label} from the list.")
    return found


def parse(data: Mapping[str, Any]) -> dict[str, Any]:
    """The validated method (ids and strings only), ready to store in ``proposed``."""
    config.unknown_fields(data, _FIELDS)
    kind = data.get("kind")
    if kind not in KINDS:
        raise config.bad("kind", "INVALID", "Choose bank, mobile_wallet, cash or cheque.")
    parsed: dict[str, Any] = {
        "kind": kind,
        "institution_id": "",
        "branch_name": "",
        "routing_number": "",
        "account_name": "",
        "account_number": "",
        "wallet_number": "",
    }
    if kind == "bank":
        institution = _institution(data, kind)
        parsed["institution_id"] = str(institution.pk)
        parsed["branch_name"] = config.text(
            data.get("branch_name"), "branch_name", maximum=100, required=False
        )
        parsed["routing_number"] = (
            payment_setup.routing(data.get("routing_number"), "routing_number")
            or institution.routing_number
        )
        parsed["account_name"] = config.text(data.get("account_name"), "account_name", maximum=150)
        number = config.text(data.get("account_number"), "account_number", maximum=40)
        if not _ACCOUNT.fullmatch(number):
            raise config.bad(
                "account_number",
                "INVALID",
                "Use 3 to 40 letters, digits, spaces, dashes, dots or slashes.",
            )
        parsed["account_number"] = number
    elif kind == "mobile_wallet":
        parsed["institution_id"] = str(_institution(data, kind).pk)
        parsed["wallet_number"] = wallet_number(data.get("wallet_number"))
        parsed["account_name"] = config.text(
            data.get("account_name"), "account_name", maximum=150, required=False
        )
    return parsed


def _snapshot(m: EmployeePaymentMethod | None) -> dict[str, Any]:
    if m is None:
        return {}
    return {
        "kind": m.kind,
        "institution": m.institution.name if m.institution else "",
        "effective_from": m.effective_from.isoformat(),
    }


def current_method(employee_id: Any, on: dt.date | None = None) -> EmployeePaymentMethod | None:
    """The method in force on ``on`` (default: the latest one)."""
    queryset = EmployeePaymentMethod.objects.filter(employee_id=employee_id).select_related(
        "institution"
    )
    if on is not None:
        queryset = queryset.filter(effective_from__lte=on)
    return queryset.order_by("-effective_from").first()


def history(employee_id: Any) -> Any:
    return EmployeePaymentMethod.objects.filter(employee_id=employee_id).select_related(
        "institution"
    )


def methods_as_of(employee_ids: list[Any], on: dt.date) -> dict[Any, EmployeePaymentMethod]:
    """The method in force on ``on`` for each employee (one query)."""
    found: dict[Any, EmployeePaymentMethod] = {}
    rows = (
        EmployeePaymentMethod.objects.filter(employee_id__in=employee_ids, effective_from__lte=on)
        .select_related("institution")
        .order_by("employee_id", "-effective_from")
    )
    for method in rows:
        found.setdefault(method.employee_id, method)
    return found


def _notify(recipients: Any, change: PaymentMethodChange, *, kind: str, title: str) -> None:
    try:
        notify(
            recipients,
            source_module=MODULE,
            kind=kind,
            title=title,
            link=LINK,
            subject_type="payroll.payment_method_change",
            subject_id=change.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        pass


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def request_change(
    employee_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> PaymentMethodChange:
    employee = find_employee(employee_id, include_inactive=True)
    if employee is None:
        raise NotFound("Employee not found.")
    if config.is_own(user, employee.pk):
        raise OwnPaymentMethod()
    reason = config.text(data.get("reason"), "reason", maximum=300)
    start = config.parse_date(data.get("effective_from"), "effective_from")
    proposed = parse(data)
    proposed.pop("reason", None)
    latest = current_method(employee.pk)
    if latest is not None and start <= latest.effective_from:
        raise config.bad(
            "effective_from",
            "DATE_ORDER",
            f"The new payment method must start after {latest.effective_from.isoformat()}.",
        )
    try:
        with transaction.atomic():
            change = PaymentMethodChange.objects.create(
                employee=employee,
                proposed=proposed,
                effective_from=start,
                reason=reason,
                requested_by=user,
            )
    except IntegrityError:
        raise Conflict("A payment method change for this employee is already waiting.") from None
    record(
        module=MODULE,
        action="payment_method_change.request",
        entity_type="payment_method_change",
        entity_id=change.pk,
        actor=actor,
        after={
            "employee": str(employee.pk),
            "kind": proposed["kind"],
            "effective_from": start.isoformat(),
            "reason": reason,
            "account_number": proposed["account_number"],
            "wallet_number": proposed["wallet_number"],
            "routing_number": proposed["routing_number"],
        },
        sensitive_fields=_SENSITIVE,
        security=True,
    )
    approvers = responsible_holders(SALARY_APPROVE, employee, exclude=[user.pk])
    if approvers:
        _notify(
            approvers,
            change,
            kind="payroll.payment_method_change_waiting",
            title="Payment method change waiting for approval",
        )
    return change


def _locked(change_id: Any) -> PaymentMethodChange:
    try:
        found = (
            PaymentMethodChange.objects.select_for_update(of=("self",))
            .select_related("employee", "requested_by")
            .filter(pk=change_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound("Payment method change not found.")
    return found


def get_change(change_id: Any) -> PaymentMethodChange | None:
    try:
        return (
            PaymentMethodChange.objects.select_related("employee", "requested_by", "decided_by")
            .filter(pk=change_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def changes_queryset() -> Any:
    return PaymentMethodChange.objects.select_related("employee", "requested_by", "decided_by")


def _pending(change: PaymentMethodChange) -> None:
    if change.status != PaymentMethodChange.Status.PENDING:
        raise StateInvalid("This change is no longer waiting for a decision.")


def apply(change: PaymentMethodChange) -> EmployeePaymentMethod:
    """Write the method of an approved change and close the one it replaces."""
    start = change.effective_from
    latest = current_method(change.employee_id)
    if latest is not None and start <= latest.effective_from:
        raise StateInvalid("A newer payment method already exists; ask again.")
    EmployeePaymentMethod.objects.filter(
        employee_id=change.employee_id, effective_to__isnull=True
    ).update(effective_to=start - dt.timedelta(days=1))
    p = change.proposed
    return EmployeePaymentMethod.objects.create(
        employee_id=change.employee_id,
        kind=p["kind"],
        institution_id=p["institution_id"] or None,
        branch_name=p["branch_name"],
        routing_number=p["routing_number"],
        account_name=p["account_name"],
        account_number=p["account_number"],
        wallet_number=p["wallet_number"],
        effective_from=start,
    )


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def approve(
    change_id: Any, *, user: Any, note: str = "", actor: Actor = SYSTEM_ACTOR
) -> PaymentMethodChange:
    change = _locked(change_id)
    _pending(change)
    if config.is_own(user, change.employee_id):
        raise OwnPaymentMethod()
    if change.requested_by_id == user.pk:
        raise SamePerson("You asked for this change; a second person must approve it.")
    if not change.requested_by.is_active:
        raise StateInvalid(
            "The person who asked for this change no longer has an active account. "
            "Reject it and ask again."
        )
    cleaned = config.text(note, "note", maximum=500, required=False)
    method = apply(change)
    change.status = PaymentMethodChange.Status.APPROVED
    change.decided_by = user
    change.decided_at = clock.now()
    change.decision_note = cleaned
    change.save()
    record(
        module=MODULE,
        action="payment_method_change.approve",
        entity_type="payment_method_change",
        entity_id=change.pk,
        actor=actor,
        after={
            "employee": str(change.employee_id),
            "kind": method.kind,
            "effective_from": method.effective_from.isoformat(),
        },
        context={"requested_by": str(change.requested_by_id)},
        security=True,
    )
    _notify(
        [change.requested_by_id],
        change,
        kind="payroll.payment_method_change_decided",
        title="Payment method change approved",
    )
    return change


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def reject(
    change_id: Any, *, user: Any, note: str, actor: Actor = SYSTEM_ACTOR
) -> PaymentMethodChange:
    change = _locked(change_id)
    _pending(change)
    if config.is_own(user, change.employee_id):
        raise OwnPaymentMethod()
    if change.requested_by_id == user.pk:
        raise SamePerson("You asked for this change; withdraw it instead.")
    cleaned = config.text(note, "note", maximum=500)
    change.status = PaymentMethodChange.Status.REJECTED
    change.decided_by = user
    change.decided_at = clock.now()
    change.decision_note = cleaned
    change.save()
    record(
        module=MODULE,
        action="payment_method_change.reject",
        entity_type="payment_method_change",
        entity_id=change.pk,
        actor=actor,
        after={"employee": str(change.employee_id), "effective_from": str(change.effective_from)},
        context={"requested_by": str(change.requested_by_id)},
        security=True,
    )
    _notify(
        [change.requested_by_id],
        change,
        kind="payroll.payment_method_change_decided",
        title="Payment method change rejected",
    )
    return change


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def cancel(change_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> PaymentMethodChange:
    change = _locked(change_id)
    if change.requested_by_id != user.pk:
        raise NotFound("Payment method change not found.")
    _pending(change)
    change.status = PaymentMethodChange.Status.CANCELLED
    change.decided_by = user
    change.decided_at = clock.now()
    change.save()
    record(
        module=MODULE,
        action="payment_method_change.cancel",
        entity_type="payment_method_change",
        entity_id=change.pk,
        actor=actor,
        after={"employee": str(change.employee_id)},
        security=True,
    )
    return change
