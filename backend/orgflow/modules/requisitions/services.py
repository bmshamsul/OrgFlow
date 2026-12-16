"""Requisition rules (REQ-01..04; working assumptions in phase-4-implementation-plan.md section 2).

* A requisition starts as a draft (only its requester sees it). Submitting it gives it the number
  ``REQ-YYYY-NNNNN`` (sequential per year, assigned under an advisory lock), stores the department
  and branch of the requester at that time and starts the approval request.
* One workflow serves every type (subject type ``requisitions.request``); it is configured in
  Administration > Approval workflows. A per-type workflow would need an engine change.
* Approved requisitions are fulfilled by holders of ``requisitions.request.fulfil`` whose scope
  reaches the requester. A rejected one is applied for again as a new requisition linked to the
  old one (BR-65).
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock, fieldvalues
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import links_of
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.requisitions.models import (
    Requisition,
    RequisitionComment,
    RequisitionCounter,
    RequisitionHistory,
    RequisitionType,
)

MODULE = "requisitions"
SUBJECT = "requisitions.request"
PURPOSE = "requisitions.attachment"
TYPES = "requisitions.types"
REQUESTS = "requisitions.requests"
FIELD_TYPES = ("text", "long_text", "number", "decimal", "date", "single_choice", "yes_no")
CATEGORIES = [c for c, _ in RequisitionType.Category.choices]
MAX_AMOUNT = Decimal("99999999999.99")


def _error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def today() -> dt.date:
    from zoneinfo import ZoneInfo

    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()


# --- types ------------------------------------------------------------------------------------

TYPE_FIELDS = ("name", "category", "description", "is_active", "amount_required", "fields")


def _type_snapshot(t: RequisitionType) -> dict[str, Any]:
    return {name: getattr(t, name) for name in TYPE_FIELDS}


def _clean_type(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip():
            errors.append(_error("name", "REQUIRED", "This field is required."))
        elif len(name.strip()) > 100:
            errors.append(_error("name", "TOO_LONG", "Use at most 100 characters."))
        else:
            clean["name"] = name.strip()
    if "category" in data:
        if data["category"] not in CATEGORIES:
            errors.append(_error("category", "INVALID", "Choose a category from the list."))
        else:
            clean["category"] = data["category"]
    if "description" in data:
        text = data["description"]
        if not isinstance(text, str) or len(text) > 500:
            errors.append(_error("description", "INVALID", "Use at most 500 characters."))
        else:
            clean["description"] = text.strip()
    for name in ("is_active", "amount_required"):
        if name in data:
            if not isinstance(data[name], bool):
                errors.append(_error(name, "INVALID", "Must be true or false."))
            else:
                clean[name] = data[name]
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _type_for_update(type_id: Any) -> RequisitionType:
    try:
        return RequisitionType.objects.select_for_update().get(pk=type_id)
    except (RequisitionType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Requisition type not found.") from None


@requires_module(MODULE, TYPES)
@transaction.atomic
def create_type(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> RequisitionType:
    clean = _clean_type(data, creating=True)
    clean["fields"] = fieldvalues.clean_definitions(data.get("fields", []), allowed=FIELD_TYPES)
    try:
        with transaction.atomic():
            made = RequisitionType.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A requisition type with this name already exists.") from None
    record(
        module=MODULE,
        action="requisition_type.create",
        entity_type="requisition_type",
        entity_id=made.pk,
        actor=actor,
        after=_type_snapshot(made),
    )
    return made


@requires_module(MODULE, TYPES)
@transaction.atomic
def update_type(
    type_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> RequisitionType:
    found = _type_for_update(type_id)
    clean = _clean_type(data, creating=False)
    if "fields" in data:
        clean["fields"] = fieldvalues.clean_definitions(
            data["fields"],
            allowed=FIELD_TYPES,
            existing=found.fields,
            in_use=found.requisitions.exists(),
        )
    before = _type_snapshot(found)
    for name, value in clean.items():
        setattr(found, name, value)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A requisition type with this name already exists.") from None
    record(
        module=MODULE,
        action="requisition_type.update",
        entity_type="requisition_type",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after=_type_snapshot(found),
    )
    return found


@requires_module(MODULE, TYPES)
@transaction.atomic
def delete_type(type_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    found = _type_for_update(type_id)
    if found.requisitions.exists():
        raise DependencyViolation("This type has requisitions. Make it inactive instead.")
    before, pk = _type_snapshot(found), found.pk
    found.delete()
    record(
        module=MODULE,
        action="requisition_type.delete",
        entity_type="requisition_type",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- numbering --------------------------------------------------------------------------------


def next_number(year: int) -> str:
    """REQ-YYYY-NNNNN. Call inside a transaction: the advisory lock lasts until it ends, so two
    submissions cannot take the same number."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"requisitions:number:{year}"]
        )
    counter, _ = RequisitionCounter.objects.select_for_update().get_or_create(year=year)
    counter.last += 1
    counter.save(update_fields=["last"])
    return f"REQ-{year}-{counter.last:05d}"


# --- requisitions -----------------------------------------------------------------------------


def get_requisition(requisition_id: Any) -> Requisition | None:
    try:
        return (
            Requisition.objects.select_related(
                "requisition_type", "requester", "requester__department", "requester__branch"
            )
            .filter(pk=requisition_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _clean_amount(data: Mapping[str, Any], kind: RequisitionType, *, submitting: bool) -> Any:
    raw = data.get("amount")
    if raw in (None, ""):
        if submitting and kind.amount_required:
            raise ValidationFailed(
                details=[_error("amount", "REQUIRED", "Enter the estimated amount.")]
            )
        return None
    if isinstance(raw, bool):
        raise ValidationFailed(details=[_error("amount", "INVALID", "Enter an amount.")])
    try:
        amount = Decimal(str(raw).strip())
    except InvalidOperation:
        raise ValidationFailed(details=[_error("amount", "INVALID", "Enter an amount.")]) from None
    if not amount.is_finite() or amount < 0 or amount > MAX_AMOUNT:
        raise ValidationFailed(
            details=[_error("amount", "INVALID", "Use an amount of zero or more.")]
        )
    if amount != amount.quantize(Decimal("0.01")):
        raise ValidationFailed(details=[_error("amount", "INVALID", "Use at most two decimals.")])
    return amount.quantize(Decimal("0.01"))


def _clean_body(
    data: Mapping[str, Any],
    kind: RequisitionType,
    *,
    submitting: bool,
    current: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    errors: list[dict[str, str]] = []
    clean: dict[str, Any] = {}
    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        errors.append(_error("title", "REQUIRED", "Give the requisition a title."))
    elif len(title.strip()) > 200:
        errors.append(_error("title", "TOO_LONG", "Use at most 200 characters."))
    else:
        clean["title"] = title.strip()
    text = data.get("description", "")
    if not isinstance(text, str) or len(text) > 2000:
        errors.append(_error("description", "INVALID", "Use at most 2000 characters."))
    else:
        clean["description"] = text.strip()
    needed = data.get("needed_by")
    if needed in (None, ""):
        clean["needed_by"] = None
    else:
        try:
            when = dt.date.fromisoformat(str(needed))
        except ValueError:
            errors.append(_error("needed_by", "INVALID", "Use the format YYYY-MM-DD."))
        else:
            if submitting and when < today():
                errors.append(_error("needed_by", "INVALID", "The date has passed."))
            clean["needed_by"] = when
    try:
        clean["amount"] = _clean_amount(data, kind, submitting=submitting)
    except ValidationFailed as exc:
        errors.extend(exc.details)
    try:
        clean["values"] = fieldvalues.validate_values(
            kind.fields, data.get("values"), current=current, require=submitting
        )
    except ValidationFailed as exc:
        errors.extend(exc.details)
    if errors:
        raise ValidationFailed(details=errors)
    clean["currency"] = (get_organization().base_currency or "") if clean["amount"] else ""
    return clean


def _type_or_error(type_id: Any) -> RequisitionType:
    try:
        found = RequisitionType.objects.filter(pk=type_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None or not found.is_active:
        raise ValidationFailed(
            details=[_error("requisition_type_id", "INVALID", "Choose a requisition type.")]
        )
    return found


def _history(
    requisition: Requisition, to: str, *, by: Any = None, note: str = "", was: str = ""
) -> None:
    RequisitionHistory.objects.create(
        requisition=requisition,
        from_status=was,
        to_status=to,
        by_id=getattr(by, "pk", None),
        note=note[:500],
    )


def _own_employee(user: Any) -> Any:
    employee = find_employee(getattr(user, "employee_id", None) or uuid.uuid4())
    if employee is None:
        raise ValidationFailed(
            details=[
                _error(
                    "",
                    "NO_EMPLOYEE",
                    "Your account is not linked to an active employee.",
                )
            ]
        )
    return employee


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def create_draft(data: Mapping[str, Any], *, user: Any) -> Requisition:
    employee = _own_employee(user)
    kind = _type_or_error(data.get("requisition_type_id"))
    clean = _clean_body(data, kind, submitting=False)
    made = Requisition.objects.create(
        requisition_type=kind, requester=employee, created_by_id=user.pk, **clean
    )
    _history(made, "draft", by=user)
    record(
        module=MODULE,
        action="requisition.create",
        entity_type="requisition",
        entity_id=made.pk,
        actor=_actor(user),
        after={"type": kind.name, "title": made.title, "status": "draft"},
    )
    return made


def _locked(requisition_id: Any, *, owner: Any = None) -> Requisition:
    try:
        found = Requisition.objects.select_for_update().get(pk=requisition_id)
    except (Requisition.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Requisition not found.") from None
    if owner is not None and found.requester_id != getattr(owner, "employee_id", None):
        raise NotFound("Requisition not found.")
    return found


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def update_draft(requisition_id: Any, data: Mapping[str, Any], *, user: Any) -> Requisition:
    found = _locked(requisition_id, owner=user)
    if found.status != Requisition.Status.DRAFT:
        raise StateInvalid("Only a draft can be changed.")
    kind = found.requisition_type
    if "requisition_type_id" in data and str(data["requisition_type_id"]) != str(kind.pk):
        kind = _type_or_error(data["requisition_type_id"])
    merged = {
        "title": found.title,
        "description": found.description,
        "needed_by": found.needed_by.isoformat() if found.needed_by else None,
        "amount": found.amount,
        "values": found.values,
        **data,
    }
    clean = _clean_body(merged, kind, submitting=False, current=found.values)
    before = {"title": found.title, "amount": found.amount}
    found.requisition_type = kind
    for name, value in clean.items():
        setattr(found, name, value)
    found.save()
    record(
        module=MODULE,
        action="requisition.update",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        before=before,
        after={"title": found.title, "amount": found.amount},
    )
    return found


def _submit_now(found: Requisition, user: Any, *, resubmission_of: Any = None) -> Requisition:
    from orgflow.modules.approvals.interface import submit

    kind = found.requisition_type
    if not kind.is_active:
        raise StateInvalid("This requisition type is no longer in use.")
    clean = _clean_body(
        {
            "title": found.title,
            "description": found.description,
            "needed_by": found.needed_by.isoformat() if found.needed_by else None,
            "amount": found.amount,
            "values": found.values,
        },
        kind,
        submitting=True,
        current=found.values,
    )
    for name, value in clean.items():
        setattr(found, name, value)
    employee = find_employee(found.requester_id)
    if employee is None:
        raise StateInvalid("The requester is no longer an active employee.")
    now = clock.now()
    found.number = next_number(today().year)
    found.department_id = employee.department_id
    found.branch_id = employee.branch_id
    found.status = Requisition.Status.SUBMITTED
    found.submitted_at = now
    found.save()
    previous = None
    if resubmission_of is not None and resubmission_of.approval_request_id:
        previous = resubmission_of.approval_request_id
    request = submit(
        SUBJECT,
        found.pk,
        requested_by=user,
        requester_employee_id=found.requester_id,
        resubmission_of=previous,
    )
    found.approval_request_id = request.pk
    found.save(update_fields=["approval_request_id"])
    _history(found, "submitted", by=user, was="draft")
    record(
        module=MODULE,
        action="requisition.submit",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        after={
            "number": found.number,
            "type": kind.name,
            "title": found.title,
            "amount": found.amount,
            "department": str(found.department_id) if found.department_id else None,
        },
    )
    return found


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def submit_requisition(requisition_id: Any, *, user: Any) -> Requisition:
    found = _locked(requisition_id, owner=user)
    if found.status != Requisition.Status.DRAFT:
        raise StateInvalid("Only a draft can be submitted.")
    return _submit_now(found, user)


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def create_and_submit(data: Mapping[str, Any], *, user: Any) -> Requisition:
    """Make a requisition and send it for approval in one step."""
    made = create_draft(data, user=user)
    return _submit_now(_locked(made.pk), user)


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def delete_draft(requisition_id: Any, *, user: Any) -> None:
    found = _locked(requisition_id, owner=user)
    if found.status != Requisition.Status.DRAFT:
        raise StateInvalid("Only a draft can be deleted. Cancel a submitted requisition.")
    pk, title = found.pk, found.title
    found.delete()
    record(
        module=MODULE,
        action="requisition.delete",
        entity_type="requisition",
        entity_id=pk,
        actor=_actor(user),
        before={"title": title, "status": "draft"},
    )


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def cancel(requisition_id: Any, *, user: Any) -> Requisition:
    """The requester withdraws a draft or a requisition that waits for approval."""
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(SUBJECT, requisition_id)  # lock order: request, then requisition
    found = _locked(requisition_id, owner=user)
    if found.status not in (Requisition.Status.DRAFT, Requisition.Status.SUBMITTED):
        raise StateInvalid("This requisition can no longer be cancelled.")
    was = found.status
    found.status = Requisition.Status.CANCELLED
    found.save(update_fields=["status"])
    if was == Requisition.Status.SUBMITTED:
        cancel_open_request(SUBJECT, found.pk, actor=_actor(user))
    _history(found, "cancelled", by=user, was=was)
    record(
        module=MODULE,
        action="requisition.cancel",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        before={"status": was},
        after={"status": "cancelled"},
    )
    return found


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def resubmit(requisition_id: Any, data: Mapping[str, Any], *, user: Any) -> Requisition:
    """Apply again after a rejection (BR-65): a new requisition linked to the rejected one."""
    old = _locked(requisition_id, owner=user)
    if old.status != Requisition.Status.REJECTED:
        raise StateInvalid("Only a rejected requisition can be applied for again.")
    if old.resubmissions.exists():
        raise StateInvalid("This requisition was already applied for again.")
    merged = {
        "requisition_type_id": str(old.requisition_type_id),
        "title": old.title,
        "description": old.description,
        "needed_by": old.needed_by.isoformat() if old.needed_by else None,
        "amount": old.amount,
        "values": old.values,
        **{k: v for k, v in data.items() if k != "employee_id"},
    }
    kind = _type_or_error(merged["requisition_type_id"])
    clean = _clean_body(merged, kind, submitting=False, current=old.values)
    made = Requisition.objects.create(
        requisition_type=kind,
        requester_id=old.requester_id,
        created_by_id=user.pk,
        resubmission_of=old,
        **clean,
    )
    _history(made, "draft", by=user)
    return _submit_now(_locked(made.pk), user, resubmission_of=old)


# --- approval outcomes ------------------------------------------------------------------------


def _requester_users(found: Requisition) -> list[Any]:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(found.requester_id)
    return [user.pk] if user else []


def _tell_fulfillers(found: Requisition) -> None:
    from orgflow.modules.accounts.interface import active_users_holding, resolve

    employee = find_employee(found.requester_id, include_inactive=True)
    if employee is None:
        return
    # The link opens the requisition, which needs the view permission too (the screens and the
    # detail route require it); someone who could only fulfil is not sent to a page that is closed.
    holders = [
        u.pk
        for u in active_users_holding("requisitions.request.fulfil")
        if resolve(u, "requisitions.request.fulfil").contains_employee(employee)
        and resolve(u, "requisitions.request.view").contains_employee(employee)
    ]
    notify(
        holders,
        source_module=MODULE,
        kind="requisitions.to_fulfil",
        title="A requisition is approved and waits to be fulfilled",
        body=f"{found.number}: {found.title}"[:500],
        link=f"/requisitions/{found.pk}",
        subject_type=SUBJECT,
        subject_id=found.pk,
    )


def mark_approved(requisition_id: str, request_id: str, *, by: Any = None) -> None:
    found = Requisition.objects.select_for_update().get(pk=requisition_id)
    if found.status != Requisition.Status.SUBMITTED:
        return
    found.status = Requisition.Status.APPROVED
    found.save(update_fields=["status"])
    _history(found, "approved", by=by, was="submitted")
    record(
        module=MODULE,
        action="requisition.approve",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(by),
        before={"status": "submitted"},
        after={"status": "approved"},
        context={"approval_request": request_id},
    )
    _tell_fulfillers(found)


def mark_rejected(requisition_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    found = Requisition.objects.select_for_update().get(pk=requisition_id)
    if found.status != Requisition.Status.SUBMITTED:
        return
    found.status = Requisition.Status.REJECTED
    found.save(update_fields=["status"])
    _history(found, "rejected", by=by, was="submitted", note=comment)
    record(
        module=MODULE,
        action="requisition.reject",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(by),
        before={"status": "submitted"},
        after={"status": "rejected"},
        context={"approval_request": request_id},
    )


def mark_cancelled(requisition_id: str, request_id: str, *, by: Any = None) -> None:
    """The request was withdrawn through the engine."""
    found = Requisition.objects.select_for_update().get(pk=requisition_id)
    if found.status != Requisition.Status.SUBMITTED:
        return
    found.status = Requisition.Status.CANCELLED
    found.save(update_fields=["status"])
    _history(found, "cancelled", by=by, was="submitted")
    record(
        module=MODULE,
        action="requisition.cancel",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(by),
        before={"status": "submitted"},
        after={"status": "cancelled"},
        context={"approval_request": request_id},
    )


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def fulfil(requisition_id: Any, note: Any, *, user: Any) -> Requisition:
    found = _locked(requisition_id)
    if found.status != Requisition.Status.APPROVED:
        raise StateInvalid("Only an approved requisition can be fulfilled.")
    if note is not None and (not isinstance(note, str) or len(note) > 500):
        raise ValidationFailed(details=[_error("note", "INVALID", "Use at most 500 characters.")])
    found.status = Requisition.Status.FULFILLED
    found.fulfilled_at = clock.now()
    found.fulfilled_by_id = user.pk
    found.note = (note or "").strip()
    found.save()
    _history(found, "fulfilled", by=user, was="approved", note=found.note)
    record(
        module=MODULE,
        action="requisition.fulfil",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        before={"status": "approved"},
        after={"status": "fulfilled", "note": found.note},
    )
    notify(
        _requester_users(found),
        source_module=MODULE,
        kind="requisitions.fulfilled",
        title="Your requisition was fulfilled",
        body=f"{found.number}: {found.title}"[:500],
        link=f"/requisitions/{found.pk}",
        subject_type=SUBJECT,
        subject_id=found.pk,
    )
    return found


# --- comments and attachments -----------------------------------------------------------------


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def add_comment(requisition_id: Any, body: Any, *, user: Any) -> RequisitionComment:
    found = _locked(requisition_id)
    if not isinstance(body, str) or not body.strip() or len(body) > 2000:
        raise ValidationFailed(
            details=[_error("body", "INVALID", "Write a comment of up to 2000 characters.")]
        )
    if found.status == Requisition.Status.DRAFT:
        raise StateInvalid("Submit the requisition before commenting.")
    made = RequisitionComment.objects.create(
        requisition=found, author_id=user.pk, body=body.strip()
    )
    record(
        module=MODULE,
        action="requisition.comment",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        after={"comment": made.pk},
    )
    recipients = set(_requester_users(found)) - {user.pk}
    if recipients:
        notify(
            recipients,
            source_module=MODULE,
            kind="requisitions.comment",
            title="New comment on your requisition",
            body=f"{found.number}: {found.title}"[:500],
            link=f"/requisitions/{found.pk}",
            subject_type=SUBJECT,
            subject_id=found.pk,
        )
    return made


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def attach(requisition_id: Any, file_id: Any, *, user: Any) -> Requisition:
    found = _locked(requisition_id, owner=user)
    if found.status not in (Requisition.Status.DRAFT, Requisition.Status.SUBMITTED):
        raise StateInvalid("Files can be added while the requisition is a draft or waiting.")
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=SUBJECT,
        owner_id=found.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="requisition.attach",
        entity_type="requisition",
        entity_id=found.pk,
        actor=_actor(user),
        after={"file": str(file_id)},
    )
    return found


def attachments(requisition_id: Any) -> list[dict[str, Any]]:
    return [
        {"id": f.pk, "name": f.original_name, "size": f.size}
        for f in links_of(SUBJECT, requisition_id)
    ]
