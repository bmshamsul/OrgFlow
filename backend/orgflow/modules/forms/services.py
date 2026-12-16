"""Form rules (FRM-01..07; assumptions in phase-4-implementation-plan.md section 5).

* A form is filled by people in its audience who hold ``forms.submission.create``; the audience is
  everyone, some departments (with their sub-departments), some branches or some access levels.
* Answers are validated against the form's fields. A field with answers keeps its type and its
  choices are retired, never removed (BR-05).
* A form with approval sends each submission to the approval engine (subject ``forms.submission``,
  chain of command applies); the submitter may withdraw it while it waits.
* Submissions are never edited or deleted: a mistake is a new submission.
"""

import csv
import io
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import fieldvalues
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.common.tabular import csv_cell
from orgflow.modules.accounts.interface import role_labels, user_has_any_role
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import links_of
from orgflow.modules.forms.models import Form, Submission
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.organization.interface import subtree_ids
from orgflow.modules.people.interface import employee as find_employee

MODULE = "forms"
SUBJECT = "forms.submission"
PURPOSE = "forms.attachment"
FORMS = "forms.forms"
SUBMISSIONS = "forms.submissions"
FIELD_TYPES = tuple(fieldvalues.ALL_TYPES)
AUDIENCES = [c for c, _ in Form.Audience.choices]
MAX_EXPORT_ROWS = 10000


def _error(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


# --- forms ------------------------------------------------------------------------------------

FORM_FIELDS = (
    "name",
    "description",
    "audience",
    "audience_ids",
    "is_active",
    "accepts_submissions",
    "requires_approval",
    "fields",
)


def _snapshot(form: Form) -> dict[str, Any]:
    data = {name: getattr(form, name) for name in FORM_FIELDS}
    data["fields"] = [f["key"] for f in form.fields]
    return data


def _clean_audience(audience: str, ids: Any) -> list[str]:
    if audience == "everyone":
        return []
    if not isinstance(ids, list) or not ids or len(ids) > 100:
        raise ValidationFailed(
            details=[_error("audience_ids", "REQUIRED", "Choose at least one for this audience.")]
        )
    clean = []
    for raw in ids:
        text = str(raw)
        if audience == "departments":
            found = _safe(find_department, text)
        elif audience == "branches":
            found = _safe(find_branch, text)
        else:
            found = text if role_labels([text]) else None
        if found is None:
            raise ValidationFailed(
                details=[_error("audience_ids", "INVALID", "One of the choices does not exist.")]
            )
        if text not in clean:
            clean.append(text)
    return clean


def _safe(finder: Any, value: str) -> Any:
    try:
        return finder(value)
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _clean(data: Mapping[str, Any], current: Form | None) -> dict[str, Any]:
    creating = current is None
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip():
            errors.append(_error("name", "REQUIRED", "Name the form."))
        elif len(name.strip()) > 150:
            errors.append(_error("name", "TOO_LONG", "Use at most 150 characters."))
        else:
            clean["name"] = name.strip()
    if "description" in data:
        text = data["description"]
        if not isinstance(text, str) or len(text) > 1000:
            errors.append(_error("description", "INVALID", "Use at most 1000 characters."))
        else:
            clean["description"] = text.strip()
    for name in ("is_active", "accepts_submissions", "requires_approval"):
        if name in data:
            if not isinstance(data[name], bool):
                errors.append(_error(name, "INVALID", "Must be true or false."))
            else:
                clean[name] = data[name]
    if errors:
        raise ValidationFailed(details=errors)
    if "audience" in data or "audience_ids" in data or creating:
        audience = data.get("audience", current.audience if current else "everyone")
        if audience not in AUDIENCES:
            raise ValidationFailed(
                details=[_error("audience", "INVALID", "Choose an audience from the list.")]
            )
        stored = current.audience_ids if current and audience == current.audience else []
        clean["audience"] = audience
        clean["audience_ids"] = _clean_audience(audience, data.get("audience_ids", stored))
    return clean


@requires_module(MODULE, FORMS)
@transaction.atomic
def create_form(data: Mapping[str, Any], *, user: Any) -> Form:
    clean = _clean(data, None)
    clean["fields"] = fieldvalues.clean_definitions(data.get("fields", []), allowed=FIELD_TYPES)
    try:
        with transaction.atomic():
            made = Form.objects.create(created_by_id=user.pk, **clean)
    except IntegrityError:
        raise Conflict("A form with this name already exists.") from None
    record(
        module=MODULE,
        action="form.create",
        entity_type="form",
        entity_id=made.pk,
        actor=_actor(user),
        after=_snapshot(made),
    )
    return made


def get_form(form_id: Any) -> Form | None:
    try:
        return Form.objects.filter(pk=form_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(form_id: Any) -> Form:
    try:
        return Form.objects.select_for_update().get(pk=form_id)
    except (Form.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Form not found.") from None


@requires_module(MODULE, FORMS)
@transaction.atomic
def update_form(form_id: Any, data: Mapping[str, Any], *, user: Any) -> Form:
    form = _locked(form_id)
    clean = _clean(data, form)
    if "fields" in data:
        clean["fields"] = fieldvalues.clean_definitions(
            data["fields"],
            allowed=FIELD_TYPES,
            existing=form.fields,
            in_use=form.submissions.exists(),
        )
    before = _snapshot(form)
    for name, value in clean.items():
        setattr(form, name, value)
    try:
        with transaction.atomic():
            form.save()
    except IntegrityError:
        raise Conflict("A form with this name already exists.") from None
    record(
        module=MODULE,
        action="form.update",
        entity_type="form",
        entity_id=form.pk,
        actor=_actor(user),
        before=before,
        after=_snapshot(form),
    )
    return form


@requires_module(MODULE, FORMS)
@transaction.atomic
def delete_form(form_id: Any, *, user: Any) -> None:
    form = _locked(form_id)
    if form.submissions.exists():
        raise DependencyViolation("This form has submissions. Close it instead.")
    before, pk = _snapshot(form), form.pk
    form.delete()
    record(
        module=MODULE,
        action="form.delete",
        entity_type="form",
        entity_id=pk,
        actor=_actor(user),
        before=before,
    )


# --- audience ---------------------------------------------------------------------------------


def in_audience(user: Any, form: Form) -> bool:
    """Whether ``user`` may fill in ``form`` (the permission is checked separately)."""
    if form.audience == "everyone":
        return True
    if form.audience == "access_levels":
        return user_has_any_role(user.pk, form.audience_ids)
    employee = find_employee(getattr(user, "employee_id", None) or "")
    if employee is None:
        return False
    if form.audience == "branches":
        return str(employee.branch_id) in form.audience_ids
    if employee.department_id is None:
        return False
    return any(
        employee.department_id in subtree_ids(department_id) for department_id in form.audience_ids
    )


def open_forms(user: Any) -> list[Form]:
    """Active forms that accept submissions and whose audience includes ``user``."""
    rows = Form.objects.filter(is_active=True, accepts_submissions=True)
    return [f for f in rows if in_audience(user, f)]


# --- submissions ------------------------------------------------------------------------------


@requires_module(MODULE, SUBMISSIONS)
@transaction.atomic
def submit(form_id: Any, data: Mapping[str, Any], *, user: Any) -> Submission:
    from orgflow.modules.approvals.interface import submit as start_approval

    form = get_form(form_id)
    if form is None or not form.is_active or not in_audience(user, form):
        raise NotFound("Form not found.")
    if not form.accepts_submissions:
        raise StateInvalid("This form is closed.")
    employee = find_employee(getattr(user, "employee_id", None) or "")
    if form.requires_approval and employee is None:
        raise ValidationFailed(
            details=[_error("", "NO_EMPLOYEE", "Your account is not linked to an active employee.")]
        )
    values = fieldvalues.validate_values(form.fields, data.get("values"), require=True)
    submission = Submission.objects.create(
        form=form,
        submitter_id=user.pk,
        employee=employee,
        department_id=employee.department_id if employee else None,
        branch_id=employee.branch_id if employee else None,
        values=values,
    )
    for definition in form.fields:
        file_id = values.get(definition["key"]) if definition["type"] == "file" else None
        if file_id:
            link_file(
                file_id,
                user=user,
                owner_module=MODULE,
                owner_type=SUBJECT,
                owner_id=submission.pk,
                purpose=PURPOSE,
            )
    if form.requires_approval:
        request = start_approval(
            SUBJECT,
            submission.pk,
            requested_by=user,
            requester_employee_id=employee.pk if employee else None,
        )
        submission.approval_request_id = request.pk
        submission.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="form_submission.create",
        entity_type="form_submission",
        entity_id=submission.pk,
        actor=_actor(user),
        after={"form": form.name, "status": submission.status, "fields": sorted(values)},
    )
    return submission


def get_submission(submission_id: Any) -> Submission | None:
    try:
        return (
            Submission.objects.select_related(
                "form", "employee", "employee__department", "employee__branch", "submitter"
            )
            .filter(pk=submission_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _mark(submission_id: str, request_id: str, to: str, action: str, by: Any) -> None:
    row = Submission.objects.select_for_update().get(pk=submission_id)
    if row.status != Submission.Status.SUBMITTED:
        return
    row.status = to
    row.save(update_fields=["status"])
    record(
        module=MODULE,
        action=action,
        entity_type="form_submission",
        entity_id=row.pk,
        actor=_actor(by),
        before={"status": "submitted"},
        after={"status": to},
        context={"approval_request": request_id},
    )


def mark_approved(submission_id: str, request_id: str, *, by: Any = None) -> None:
    _mark(submission_id, request_id, "approved", "form_submission.approve", by)


def mark_rejected(submission_id: str, request_id: str, *, by: Any = None) -> None:
    _mark(submission_id, request_id, "rejected", "form_submission.reject", by)


def mark_cancelled(submission_id: str, request_id: str, *, by: Any = None) -> None:
    _mark(submission_id, request_id, "cancelled", "form_submission.cancel", by)


@requires_module(MODULE, SUBMISSIONS)
@transaction.atomic
def cancel(submission_id: Any, *, user: Any) -> Submission:
    """The submitter withdraws a submission that waits for approval."""
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(SUBJECT, submission_id)
    try:
        row = Submission.objects.select_for_update().get(pk=submission_id, submitter_id=user.pk)
    except (Submission.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Submission not found.") from None
    if row.status != Submission.Status.SUBMITTED or row.approval_request_id is None:
        raise StateInvalid("Only a submission that waits for approval can be withdrawn.")
    row.status = Submission.Status.CANCELLED
    row.save(update_fields=["status"])
    cancel_open_request(SUBJECT, row.pk, actor=_actor(user))
    record(
        module=MODULE,
        action="form_submission.cancel",
        entity_type="form_submission",
        entity_id=row.pk,
        actor=_actor(user),
        before={"status": "submitted"},
        after={"status": "cancelled"},
    )
    return row


def attachments(submission_id: Any) -> list[dict[str, Any]]:
    return [
        {"id": f.pk, "name": f.original_name, "size": f.size}
        for f in links_of(SUBJECT, submission_id)
    ]


def answer_rows(submission: Submission) -> list[dict[str, Any]]:
    """Each field of the form with the readable answer (retired fields included)."""
    rows = []
    for definition in submission.form.fields:
        stored = submission.values.get(definition["key"])
        if stored is None:
            continue
        rows.append(
            {
                "key": definition["key"],
                "label": definition["label"],
                "type": definition["type"],
                "value": stored
                if definition["type"] == "file"
                else fieldvalues.label_of(definition, stored),
            }
        )
    return rows


def export_csv(form: Form, queryset: Any, *, user: Any) -> str:
    """One row per submission; every cell is safe to open in a spreadsheet."""
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    fields = form.fields
    writer.writerow(
        ["Submitted at", "Submitted by", "Employee code", "Department", "Branch", "Status"]
        + [csv_cell(f["label"]) for f in fields]
    )
    count = 0
    for row in queryset.select_related("submitter", "employee", "department", "branch")[
        :MAX_EXPORT_ROWS
    ]:
        who = row.employee.full_name if row.employee else row.submitter.email
        cells = []
        for definition in fields:
            stored = row.values.get(definition["key"])
            if definition["type"] == "file":
                cells.append("Attached" if stored else "")
            else:
                cells.append(csv_cell(fieldvalues.label_of(definition, stored)))
        writer.writerow(
            [
                row.created_at.isoformat(timespec="minutes"),
                csv_cell(who),
                csv_cell(row.employee.employee_code if row.employee else ""),
                csv_cell(row.department.name if row.department else ""),
                csv_cell(row.branch.name if row.branch else ""),
                row.status,
                *cells,
            ]
        )
        count += 1
    record(
        module=MODULE,
        action="form_submission.export",
        entity_type="form",
        entity_id=form.pk,
        actor=_actor(user),
        context={"rows": count},
    )
    return buffer.getvalue()
