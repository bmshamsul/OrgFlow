"""Onboarding checklists (HR-05).

A template is an ordered list of task templates with an assignee rule. Starting a checklist copies
the template into tasks for one employee (so later edits to the template never change a running
checklist) and resolves who each task belongs to:

* ``hr``: nobody in particular; the people who manage onboarding for this employee see it;
* ``line_manager``: the first person on the reporting line with an account;
* ``employee``: the employee's own account, whenever it exists;
* ``specific_user``: the chosen account.
"""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import (
    active_user_for_employee,
    active_users_for_employees,
    resolve,
    responsible_holders,
    user_exists,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.hr.completion import completion_of
from orgflow.modules.hr.config import MODULE, error
from orgflow.modules.hr.history import today
from orgflow.modules.hr.models import (
    ASSIGNEE_RULES,
    AUTOMATIC_KINDS,
    EQUIPMENT_KINDS,
    PURPOSES,
    TASK_KINDS,
    EmployeeDocument,
    EmployeeEquipment,
    HrDocumentType,
    OnboardingChecklist,
    OnboardingTask,
    OnboardingTaskTemplate,
    OnboardingTemplate,
)
from orgflow.modules.modules.interface import current, requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import Employee, manager_chain

ONBOARDING = "hr.onboarding"
MANAGE = "hr.onboarding.manage"
MAX_TASKS = 50
EVIDENCE_PURPOSE = "hr.onboarding_evidence"
EVIDENCE_OWNER = "hr.onboarding_task"
MAX_NOTE = 500
WAIVABLE_KINDS = ("equipment", "account")


# --- templates ----------------------------------------------------------------------------------


def template_snapshot(t: OnboardingTemplate) -> dict[str, Any]:
    return {
        "name": t.name,
        "purpose": t.purpose,
        "is_active": t.is_active,
        "is_default": t.is_default,
        "tasks": [
            [
                task.title,
                task.assignee_rule,
                str(task.assignee_user_id) if task.assignee_user_id else None,
                task.due_offset_days,
                task.kind,
                str(task.document_type_id) if task.document_type_id else None,
                task.equipment_kind,
            ]
            for task in t.tasks.all()
        ],
    }


def templates() -> QuerySet[OnboardingTemplate]:
    return OnboardingTemplate.objects.prefetch_related(
        "tasks", "tasks__assignee_user", "tasks__document_type"
    )


def _template_for_update(template_id: Any) -> OnboardingTemplate:
    try:
        return OnboardingTemplate.objects.select_for_update().get(pk=template_id)
    except (OnboardingTemplate.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Onboarding template not found.") from None


def _clean_tasks(raw: Any) -> list[dict[str, Any]]:
    errors: list[dict[str, str]] = []
    if not isinstance(raw, list) or not raw:
        raise ValidationFailed(details=[error("tasks", "REQUIRED", "Add at least one task.")])
    if len(raw) > MAX_TASKS:
        raise ValidationFailed(
            details=[error("tasks", "INVALID", f"Use at most {MAX_TASKS} tasks.")]
        )
    clean: list[dict[str, Any]] = []
    for index, item in enumerate(raw):
        where = f"tasks.{index}"
        if not isinstance(item, Mapping):
            errors.append(error(where, "INVALID", "Each task is an object."))
            continue
        title = item.get("title")
        if not isinstance(title, str) or not title.strip() or len(title.strip()) > 150:
            errors.append(error(f"{where}.title", "INVALID", "Give the task a title."))
        description = item.get("description", "")
        if not isinstance(description, str) or len(description.strip()) > 500:
            errors.append(error(f"{where}.description", "INVALID", "Use at most 500 characters."))
        rule = item.get("assignee_rule")
        if rule not in ASSIGNEE_RULES:
            errors.append(error(f"{where}.assignee_rule", "INVALID", "Choose who does the task."))
        kind = item.get("kind", "manual")
        if kind not in TASK_KINDS:
            errors.append(error(f"{where}.kind", "INVALID", "Choose what finishes the task."))
        elif kind == "profile" and rule != "employee":
            errors.append(
                error(
                    f"{where}.kind",
                    "INVALID",
                    'A profile task belongs to the employee: choose "employee" as the assignee.',
                )
            )
        document_type_id = item.get("document_type_id")
        equipment_kind = item.get("equipment_kind") or ""
        if kind == "document":
            if not document_type_id or not _active_document_type(document_type_id):
                errors.append(
                    error(f"{where}.document_type_id", "INVALID", "Choose a document type.")
                )
                document_type_id = None
        else:
            document_type_id = None
        if kind == "equipment":
            if equipment_kind and equipment_kind not in EQUIPMENT_KINDS:
                errors.append(
                    error(f"{where}.equipment_kind", "INVALID", "Choose a kind of equipment.")
                )
        else:
            equipment_kind = ""
        user_id = item.get("assignee_user_id")
        if rule == "specific_user":
            if not user_id or not user_exists(user_id):
                errors.append(error(f"{where}.assignee_user_id", "INVALID", "Choose a person."))
        else:
            user_id = None
        offset = item.get("due_offset_days", 0)
        if isinstance(offset, bool) or not isinstance(offset, int) or not 0 <= offset <= 365:
            errors.append(
                error(f"{where}.due_offset_days", "INVALID", "Use 0 to 365 days after the start.")
            )
        clean.append(
            {
                "title": str(title or "").strip(),
                "description": str(description).strip() if isinstance(description, str) else "",
                "assignee_rule": rule,
                "assignee_user_id": user_id,
                "due_offset_days": offset,
                "kind": kind,
                "document_type_id": document_type_id,
                "equipment_kind": equipment_kind,
            }
        )
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _active_document_type(type_id: Any) -> bool:
    try:
        return HrDocumentType.objects.filter(pk=type_id, is_active=True).exists()
    except (ValueError, TypeError, DjangoValidationError):
        return False


def _write_tasks(template: OnboardingTemplate, tasks: list[dict[str, Any]]) -> None:
    template.tasks.all().delete()
    OnboardingTaskTemplate.objects.bulk_create(
        [
            OnboardingTaskTemplate(template=template, order=i * 10, **t)
            for i, t in enumerate(tasks, 1)
        ]
    )


def _clean_template(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    unknown = sorted(set(data) - {"name", "is_active", "is_default", "tasks", "purpose"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    errors: list[dict[str, str]] = []
    clean: dict[str, Any] = {}
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
            errors.append(error("name", "INVALID", "Give the template a name."))
        else:
            clean["name"] = name.strip()
    if "purpose" in data:
        if not creating:
            errors.append(error("purpose", "INVALID", "The purpose of a template cannot change."))
        elif data["purpose"] not in PURPOSES:
            errors.append(error("purpose", "INVALID", "Choose onboarding or offboarding."))
        else:
            clean["purpose"] = data["purpose"]
    for flag in ("is_active", "is_default"):
        if flag in data:
            if not isinstance(data[flag], bool):
                errors.append(error(flag, "INVALID", "Must be true or false."))
            else:
                clean[flag] = data[flag]
    if errors:
        raise ValidationFailed(details=errors)
    if "tasks" in data or creating:
        clean["tasks"] = _clean_tasks(data.get("tasks"))
    if clean.get("is_default") and clean.get("purpose") == "offboarding":
        raise ValidationFailed(
            details=[error("is_default", "INVALID", "Only an onboarding template can be default.")]
        )
    if clean.get("is_default") and clean.get("is_active") is False:
        raise ValidationFailed(
            details=[error("is_default", "INVALID", "An inactive template cannot be the default.")]
        )
    return clean


def _apply_template(template: OnboardingTemplate, clean: dict[str, Any]) -> None:
    tasks = clean.pop("tasks", None)
    if clean.get("is_default"):
        OnboardingTemplate.objects.filter(is_default=True).exclude(pk=template.pk).update(
            is_default=False, updated_at=clock.now()
        )
    for attr, value in clean.items():
        setattr(template, attr, value)
    if template.is_default and not template.is_active:
        template.is_default = False
    try:
        with transaction.atomic():
            template.save()
    except IntegrityError:
        raise Conflict("A template with this name already exists.") from None
    if tasks is not None:
        _write_tasks(template, tasks)


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def create_template(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> OnboardingTemplate:
    clean = _clean_template(data, creating=True)
    template = OnboardingTemplate(name=clean["name"], purpose=clean.get("purpose", "onboarding"))
    _apply_template(template, clean)
    record(
        module=MODULE,
        action="onboarding_template.create",
        entity_type="hr.onboarding_template",
        entity_id=template.pk,
        actor=actor,
        after=template_snapshot(template),
    )
    return template


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def update_template(
    template_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> OnboardingTemplate:
    template = _template_for_update(template_id)
    clean = _clean_template(data, creating=False)
    before = template_snapshot(template)
    _apply_template(template, clean)
    template = OnboardingTemplate.objects.get(pk=template.pk)
    record(
        module=MODULE,
        action="onboarding_template.update",
        entity_type="hr.onboarding_template",
        entity_id=template.pk,
        actor=actor,
        before=before,
        after=template_snapshot(template),
    )
    return template


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def delete_template(template_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    template = _template_for_update(template_id)
    if OnboardingChecklist.objects.filter(template=template, status="in_progress").exists():
        raise DependencyViolation("Checklists from this template are still in progress.")
    before = template_snapshot(template)
    pk = template.pk
    template.delete()
    record(
        module=MODULE,
        action="onboarding_template.delete",
        entity_type="hr.onboarding_template",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- checklists ---------------------------------------------------------------------------------


def _line_manager_user(employee: Employee) -> Any:
    for manager_id in manager_chain(employee.pk):
        found = active_user_for_employee(manager_id)
        if found is not None:
            return found
    return None


def _notify(recipients: list[Any], *, title: str, body: str, link: str, subject_id: Any) -> None:
    """Notifications are a courtesy: when in-app notifications are off nothing is sent."""
    try:
        notify(
            recipients,
            source_module=MODULE,
            kind="hr.onboarding_task",
            title=title,
            body=body,
            link=link,
            subject_type="hr.onboarding_checklist",
            subject_id=subject_id,
        )
    except (FeatureDisabled, ModuleDisabled):
        return


def managers_of(employee: Employee) -> list[Any]:
    """Ids of the accounts responsible for the employee's onboarding: the narrowest scope that
    holds ``hr.onboarding.manage`` and reaches them (never the employee)."""
    return responsible_holders(MANAGE, employee)


def _start(
    employee: Employee, template: OnboardingTemplate, *, user: Any, actor: Actor
) -> OnboardingChecklist:
    if OnboardingChecklist.objects.filter(
        employee=employee, template=template, status="in_progress"
    ).exists():
        raise Conflict("This checklist is already in progress for the employee.")
    start = today()
    try:
        with transaction.atomic():
            checklist = OnboardingChecklist.objects.create(
                employee=employee,
                template=template,
                template_name=template.name,
                purpose=template.purpose,
                started_on=start,
                started_by=user if getattr(user, "pk", None) else None,
            )
    except IntegrityError:  # a concurrent start won (uniq_onbchecklist_open)
        raise Conflict("This checklist is already in progress for the employee.") from None
    employee_user = active_user_for_employee(employee.pk)
    line_manager = None
    rows: list[OnboardingTask] = []
    for item in template.tasks.all():
        if item.assignee_rule == "line_manager":
            line_manager = line_manager or _line_manager_user(employee)
            assignee = line_manager
        elif item.assignee_rule == "employee":
            assignee = employee_user
        elif item.assignee_rule == "specific_user":
            assignee = (
                item.assignee_user if item.assignee_user and item.assignee_user.is_active else None
            )
        else:
            assignee = None
        rows.append(
            OnboardingTask(
                checklist=checklist,
                order=item.order,
                title=item.title,
                description=item.description,
                assignee_rule=item.assignee_rule,
                kind=item.kind,
                document_type_id=item.document_type_id,
                equipment_kind=item.equipment_kind,
                assignee_user=assignee,
                due_on=start + dt.timedelta(days=item.due_offset_days),
            )
        )
    OnboardingTask.objects.bulk_create(rows)
    record(
        module=MODULE,
        action="onboarding_checklist.start",
        entity_type="hr.onboarding_checklist",
        entity_id=checklist.pk,
        actor=actor,
        after={
            "employee": str(employee.pk),
            "template": template.name,
            "tasks": len(rows),
        },
    )
    _tell_assignees(checklist, employee, rows)
    return checklist


def _tell_assignees(
    checklist: OnboardingChecklist, employee: Employee, rows: list[OnboardingTask]
) -> None:
    by_user: dict[Any, int] = {}
    unassigned = 0
    for task in rows:
        if task.assignee_user_id:
            by_user[task.assignee_user_id] = by_user.get(task.assignee_user_id, 0) + 1
        elif task.assignee_rule != "employee":
            unassigned += 1
    body = f"{employee.full_name}: {checklist.template_name}"
    for user_id, count in by_user.items():
        mine = user_id == getattr(active_user_for_employee(employee.pk), "pk", None)
        _notify(
            [user_id],
            title="Welcome: your onboarding tasks" if mine else "You have onboarding tasks",
            body=f"{body} ({count} task{'s' if count != 1 else ''})",
            link="/my-hr?tab=tasks",
            subject_id=checklist.pk,
        )
    if unassigned:
        _notify(
            [u for u in managers_of(employee) if u not in by_user],
            title="Onboarding to arrange",
            body=f"{body} ({unassigned} task{'s' if unassigned != 1 else ''} for HR)",
            link=f"/employees/{employee.pk}?tab=onboarding",
            subject_id=checklist.pk,
        )


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def start_checklist(
    employee_id: Any, template_id: Any, *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> OnboardingChecklist:
    try:
        employee = Employee.objects.get(pk=employee_id, status=Employee.Status.ACTIVE)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None
    try:
        template = templates().get(pk=template_id, is_active=True)
    except (OnboardingTemplate.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ValidationFailed(
            details=[error("template_id", "INVALID", "Choose an active template.")]
        ) from None
    return _start(employee, template, user=user, actor=actor)


def ensure_onboarding(
    employee_id: Any, *, actor: Actor = SYSTEM_ACTOR
) -> OnboardingChecklist | None:
    """Start the default onboarding checklist for a new employee unless one exists (idempotent).
    Returns the checklist, or ``None`` when HR onboarding is off or no default template is set."""
    if not current().state.is_feature_enabled(ONBOARDING):
        return None
    existing = OnboardingChecklist.objects.filter(
        employee_id=employee_id, purpose="onboarding"
    ).first()
    if existing is not None:
        return existing
    template = templates().filter(is_default=True, is_active=True, purpose="onboarding").first()
    employee = Employee.objects.filter(pk=employee_id, status=Employee.Status.ACTIVE).first()
    if template is None or employee is None:
        return None
    with transaction.atomic():
        return _start(employee, template, user=None, actor=actor)


def on_employee_created(payload: Mapping[str, Any]) -> None:
    """Start the default template for a new employee, when one is set."""
    if payload.get("change") != "created":
        return
    state = current().state
    if not state.is_feature_enabled(ONBOARDING):
        return
    template = templates().filter(is_default=True, is_active=True, purpose="onboarding").first()
    employee = Employee.objects.filter(pk=payload["employee_id"]).first()
    if template is None or employee is None:
        return
    if OnboardingChecklist.objects.filter(employee=employee, purpose="onboarding").exists():
        return  # already started (for example by Recruitment's hire): never twice
    user_id = payload.get("actor_id")
    with transaction.atomic():
        _start(
            employee,
            template,
            user=None,
            actor=Actor(user_id=user_id) if user_id else SYSTEM_ACTOR,
        )


def checklists_of(employee_id: Any) -> QuerySet[OnboardingChecklist]:
    return OnboardingChecklist.objects.filter(employee_id=employee_id).prefetch_related(
        "tasks", "tasks__assignee_user", "tasks__done_by"
    )


def _get_task(task_id: Any) -> OnboardingTask:
    """The task, locked after its checklist (the same order as ``cancel_checklist``), so two
    people ticking the last two tasks cannot both see an open one and leave the checklist
    in progress."""
    try:
        checklist_id = OnboardingTask.objects.values_list("checklist_id", flat=True).get(pk=task_id)
        get_checklist(checklist_id, lock=True)
        return (
            OnboardingTask.objects.select_for_update().select_related("checklist").get(pk=task_id)
        )
    except (OnboardingTask.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Task not found.") from None


def may_act_on(task: OnboardingTask, user: Any, *, manages: bool) -> bool:
    """The assignee, the employee (for an employee task) or a manager of the onboarding."""
    if manages:
        return True
    if task.assignee_user_id == user.pk:
        return True
    return (
        task.assignee_rule == "employee"
        and getattr(user, "employee_id", None) == task.checklist.employee_id
    )


def my_tasks(user: Any, *, include_done: bool = False) -> list[OnboardingTask]:
    """Tasks the user has to do: assigned to them, the employee's own tasks, and tasks without a
    person for employees whose onboarding the user manages."""
    queryset = OnboardingTask.objects.filter(
        checklist__status="in_progress", checklist__employee__status="active"
    ).select_related("checklist", "checklist__employee", "done_by")
    if not include_done:
        queryset = queryset.filter(done_at__isnull=True)
    mine = Q(assignee_user=user)
    employee_id = getattr(user, "employee_id", None)
    if employee_id:
        mine |= Q(assignee_rule="employee", checklist__employee_id=employee_id)
    scope = resolve(user, MANAGE)
    if not scope.empty:
        mine |= (
            Q(assignee_user__isnull=True)
            & ~Q(assignee_rule="employee")
            & scope.employee_q("checklist__employee__")
        )
    return list(queryset.filter(mine).order_by("due_on", "order", "id"))


_REOPEN_CONFLICT = (
    "Another checklist from this template is in progress for this employee. "
    "Finish or cancel it first."
)


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def update_task(
    task_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any,
    manages: bool,
    actor: Actor = SYSTEM_ACTOR,
) -> OnboardingTask:
    """Mark a task done or not done, or change its note. ``manages``: the caller holds
    ``hr.onboarding.manage`` for the employee. Anyone else who is not the assignee gets 404."""
    unknown = sorted(set(data) - {"done", "note", "file_id", "not_needed", "reason"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    task = _get_task(task_id)
    if not may_act_on(task, user, manages=manages):
        raise NotFound("Task not found.")
    if "not_needed" in data or "reason" in data:
        if set(data) - {"not_needed", "reason"}:
            raise ValidationFailed(
                details=[error("not_needed", "INVALID", "Send this change on its own.")]
            )
        return _set_not_needed(task, data, user=user, manages=manages, actor=actor)
    if "done" in data and task.kind in AUTOMATIC_KINDS:
        raise ValidationFailed(details=[error("done", "AUTOMATIC_TASK", _automatic_message(task))])
    checklist = task.checklist
    if checklist.status == OnboardingChecklist.Status.CANCELLED:
        raise StateInvalid("This checklist was cancelled.")
    errors: list[dict[str, str]] = []
    if "done" in data and not isinstance(data["done"], bool):
        errors.append(error("done", "INVALID", "Must be true or false."))
    note = data.get("note")
    if "note" in data and (not isinstance(note, str) or len(note.strip()) > MAX_NOTE):
        errors.append(error("note", "INVALID", f"Use at most {MAX_NOTE} characters."))
    completing = data.get("done") is True and task.done_at is None
    if completing and not (isinstance(note, str) and note.strip()):
        errors.append(error("note", "NOTE_REQUIRED", "Say briefly what was done."))
    file_id = data.get("file_id")
    if "file_id" in data and (file_id is not None and not completing):
        errors.append(error("file_id", "INVALID", "Attach a file only when marking the task done."))
    if errors:
        raise ValidationFailed(details=errors)
    if (
        data.get("done") is False
        and task.done_at is not None
        and checklist.status == OnboardingChecklist.Status.COMPLETE
        and OnboardingChecklist.objects.filter(
            employee_id=checklist.employee_id,
            template_id=checklist.template_id,
            status=OnboardingChecklist.Status.IN_PROGRESS,
        ).exists()
    ):
        raise Conflict(_REOPEN_CONFLICT)
    before = {
        "done": task.done_at is not None,
        "note": task.note,
        "evidence": bool(task.done_file_id),
    }
    if "note" in data:
        task.note = note.strip()  # type: ignore[union-attr]
    if "done" in data:
        if data["done"] and task.done_at is None:
            task.done_at, task.done_by = clock.now(), user
            if file_id:
                link_file(
                    file_id,
                    user=user,
                    owner_module=MODULE,
                    owner_type=EVIDENCE_OWNER,
                    owner_id=task.pk,
                    purpose=EVIDENCE_PURPOSE,
                )
                task.done_file_id = file_id
        elif not data["done"]:
            # The note and the file stay in the audit trail; the task is open again.
            task.done_at, task.done_by, task.done_file_id = None, None, None
    task.save()
    after = {
        "done": task.done_at is not None,
        "note": task.note,
        "evidence": bool(task.done_file_id),
    }
    record(
        module=MODULE,
        action="onboarding_task.update",
        entity_type="hr.onboarding_task",
        entity_id=task.pk,
        actor=actor,
        before=before,
        after=after,
        context={"employee": str(checklist.employee_id), "task": task.title},
    )
    _refresh_status(checklist, actor)
    return task


def _set_not_needed(
    task: OnboardingTask,
    data: Mapping[str, Any],
    *,
    user: Any,
    manages: bool,
    actor: Actor,
) -> OnboardingTask:
    """HR closes an equipment or account task as not needed for this employee (a reason is
    required), or takes that back. Only a manager of the onboarding may do either."""
    if not manages:
        raise PermissionDenied("Only HR can say a task is not needed.")
    checklist = task.checklist
    if checklist.status == OnboardingChecklist.Status.CANCELLED:
        raise StateInvalid("This checklist was cancelled.")
    flag = data.get("not_needed")
    if not isinstance(flag, bool):
        raise ValidationFailed(details=[error("not_needed", "INVALID", "Must be true or false.")])
    if task.kind not in WAIVABLE_KINDS:
        raise ValidationFailed(
            details=[
                error(
                    "not_needed", "NOT_WAIVABLE", "Only equipment and account tasks can be closed."
                )
            ]
        )
    context = {"employee": str(checklist.employee_id), "task": task.title}
    if flag:
        reason = data.get("reason")
        if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > MAX_NOTE:
            raise ValidationFailed(
                details=[
                    error(
                        "reason",
                        "REASON_REQUIRED",
                        f"Say why it is not needed (up to {MAX_NOTE} characters).",
                    )
                ]
            )
        if task.waived_at is not None:
            raise StateInvalid("This task is already closed as not needed.")
        if task.done_at is not None:
            raise StateInvalid("This task is already done.")
        now = clock.now()
        task.done_at, task.done_by = now, user
        task.waived_at, task.waived_by, task.waive_reason = now, user, reason.strip()
        task.save()
        record(
            module=MODULE,
            action="onboarding_task.not_needed",
            entity_type="hr.onboarding_task",
            entity_id=task.pk,
            actor=actor,
            before={"done": False},
            after={"done": True, "not_needed": True, "reason": task.waive_reason},
            context=context,
        )
        _refresh_status(checklist, actor)
        return task
    if task.waived_at is None:
        raise StateInvalid("This task was not closed as not needed.")
    if (
        checklist.status == OnboardingChecklist.Status.COMPLETE
        and OnboardingChecklist.objects.filter(
            employee_id=checklist.employee_id,
            template_id=checklist.template_id,
            status=OnboardingChecklist.Status.IN_PROGRESS,
        ).exists()
    ):
        raise Conflict(_REOPEN_CONFLICT)
    before = {"done": True, "not_needed": True, "reason": task.waive_reason}
    task.done_at = task.done_by = task.waived_at = task.waived_by = None
    task.waive_reason = ""
    task.save()
    record(
        module=MODULE,
        action="onboarding_task.needed_again",
        entity_type="hr.onboarding_task",
        entity_id=task.pk,
        actor=actor,
        before=before,
        after={"done": False, "not_needed": False},
        context=context,
    )
    _refresh_status(checklist, actor)
    sync_automatic_tasks(checklist.employee_id, actor=actor)
    task.refresh_from_db()
    return task


def _automatic_message(task: OnboardingTask) -> str:
    when = {
        "profile": "the profile is complete",
        "equipment": "the equipment is recorded for the employee",
        "account": "the employee has an active sign-in account",
        "document": "the document is uploaded for the employee",
        "settlement": "the final settlement is approved",
    }[task.kind]
    if task.checklist.purpose == "offboarding":
        when = {
            "equipment": "nothing is left unreturned",
            "account": "the sign-in account is inactive",
        }.get(task.kind, when)
    return f"This task finishes by itself when {when}."


def _refresh_status(checklist: OnboardingChecklist, actor: Actor) -> None:
    open_tasks = checklist.tasks.filter(done_at__isnull=True).exists()
    status = (
        OnboardingChecklist.Status.IN_PROGRESS
        if open_tasks
        else OnboardingChecklist.Status.COMPLETE
    )
    if checklist.status != status:
        before = checklist.status
        checklist.status = status
        try:
            with transaction.atomic():
                checklist.save(update_fields=["status"])
        except IntegrityError:
            checklist.status = before
            raise Conflict(_REOPEN_CONFLICT) from None
        record(
            module=MODULE,
            action=(
                "onboarding_checklist.complete"
                if status == OnboardingChecklist.Status.COMPLETE
                else "onboarding_checklist.reopen"
            ),
            entity_type="hr.onboarding_checklist",
            entity_id=checklist.pk,
            actor=actor,
            before={"status": before},
            after={"status": status},
        )


def get_checklist(checklist_id: Any, *, lock: bool = False) -> OnboardingChecklist | None:
    queryset = OnboardingChecklist.objects.select_related("employee")
    try:
        return (
            (queryset.select_for_update(of=("self",)) if lock else queryset)
            .filter(pk=checklist_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


@requires_module(MODULE, ONBOARDING)
@transaction.atomic
def cancel_checklist(checklist_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> OnboardingChecklist:
    checklist = get_checklist(checklist_id, lock=True)
    if checklist is None:
        raise NotFound("Checklist not found.")
    if checklist.status != OnboardingChecklist.Status.IN_PROGRESS:
        raise StateInvalid("Only a checklist in progress can be cancelled.")
    checklist.status = OnboardingChecklist.Status.CANCELLED
    checklist.save(update_fields=["status"])
    record(
        module=MODULE,
        action="onboarding_checklist.cancel",
        entity_type="hr.onboarding_checklist",
        entity_id=checklist.pk,
        actor=actor,
        before={"status": "in_progress"},
        after={"status": "cancelled"},
        context={"employee": str(checklist.employee_id)},
    )
    return checklist


def sync_profile_tasks(employee_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> int:
    """Kept for callers that settle a profile change; settles every automatic task."""
    return sync_automatic_tasks(employee_id, actor=actor)


def sync_automatic_tasks(employee_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> int:
    """Settle the tasks of the employee's running checklists that finish by evidence: a profile
    task is done while the profile is complete, an equipment task while equipment of its kind is
    recorded and not returned, an account task while the employee has an active account, a
    document task while a document of its type exists. Tasks go back to open when the evidence
    goes away. Checklists that are finished or cancelled are left alone. Returns how many tasks
    changed."""
    if not current().state.is_feature_enabled(ONBOARDING):
        return 0
    if not OnboardingTask.objects.filter(
        kind__in=AUTOMATIC_KINDS,
        checklist__employee_id=employee_id,
        checklist__status="in_progress",
        waived_at__isnull=True,
    ).exists():
        return 0
    try:
        employee = Employee.objects.get(pk=employee_id)
    except Employee.DoesNotExist:
        return 0
    changed = 0
    with transaction.atomic():
        # The same lock order as ``_get_task``: the checklist, then its tasks.
        checklists = list(
            OnboardingChecklist.objects.select_for_update().filter(
                employee_id=employee_id, status="in_progress"
            )
        )
        evidence = _Evidence(employee)
        for checklist in checklists:
            for task in checklist.tasks.select_for_update().filter(
                kind__in=AUTOMATIC_KINDS, waived_at__isnull=True
            ):
                satisfied = evidence.satisfies(task)
                if satisfied == (task.done_at is not None):
                    continue
                before = {"done": task.done_at is not None}
                task.done_at, task.done_by = (clock.now() if satisfied else None), None
                task.save(update_fields=["done_at", "done_by", "updated_at"])
                changed += 1
                record(
                    module=MODULE,
                    action="onboarding_task.update",
                    entity_type="hr.onboarding_task",
                    entity_id=task.pk,
                    actor=actor,
                    before=before,
                    after={"done": satisfied},
                    context={"employee": str(employee_id), "task": task.title, "automatic": True},
                )
            try:
                _refresh_status(checklist, actor)
            except Conflict:
                # Another checklist from the template is running: leave the status as it is.
                pass
    return changed


def settle_account_tasks(tasks: list[OnboardingTask], *, actor: Actor = SYSTEM_ACTOR) -> int:
    """Accounts are made in another module that tells HR nothing: when a list of tasks is read,
    settle the account tasks that are still open or just done (one query for all employees)."""
    tasks = [t for t in tasks if t.checklist.purpose == "onboarding"]
    wanted = {t.checklist.employee_id for t in tasks if t.kind == "account"}
    if not wanted:
        return 0
    with_account = {u.employee_id for u in active_users_for_employees(wanted)}
    open_ids = {t.checklist.employee_id for t in tasks if t.kind == "account" and not t.done_at}
    stale = {t.checklist.employee_id for t in tasks if t.kind == "account" and t.done_at}
    changed = 0
    for employee_id in (open_ids & with_account) | (stale - with_account):
        changed += sync_automatic_tasks(employee_id, actor=actor)
    return changed


class _Evidence:
    """What exists for one employee, read once and only for the kinds that are asked."""

    def __init__(self, employee: Employee) -> None:
        self.employee = employee
        self._complete: bool | None = None
        self._kinds: set[str] | None = None
        self._account: bool | None = None
        self._types: set[Any] | None = None
        self._unreturned: set[str] | None = None
        self._settled: bool | None = None

    def settled(self) -> bool:
        """The final settlement is approved or paid (Payroll tells through a provider)."""
        if self._settled is None:
            from orgflow.modules.hr.exits import settlement_done

            self._settled = settlement_done(self.employee.pk)
        return self._settled

    def satisfies(self, task: OnboardingTask) -> bool:
        if task.kind == "profile":
            if self._complete is None:
                self._complete = bool(completion_of(self.employee)["complete"])
            return self._complete
        offboarding = task.checklist.purpose == "offboarding"
        if task.kind == "settlement":
            return self.settled()
        if task.kind == "equipment" and offboarding:
            if self._unreturned is None:
                self._unreturned = set(
                    EmployeeEquipment.objects.filter(
                        employee_id=self.employee.pk, returned_on__isnull=True
                    ).values_list("kind", flat=True)
                )
            if task.equipment_kind:
                return task.equipment_kind not in self._unreturned
            return not self._unreturned
        if task.kind == "account" and offboarding:
            return active_user_for_employee(self.employee.pk) is None
        if task.kind == "equipment":
            if self._kinds is None:
                self._kinds = set(
                    EmployeeEquipment.objects.filter(
                        employee_id=self.employee.pk, returned_on__isnull=True
                    ).values_list("kind", flat=True)
                )
            return (
                bool(self._kinds) if not task.equipment_kind else task.equipment_kind in self._kinds
            )
        if task.kind == "account":
            if self._account is None:
                self._account = active_user_for_employee(self.employee.pk) is not None
            return self._account
        if task.kind == "document":
            if self._types is None:
                self._types = set(
                    EmployeeDocument.objects.filter(
                        employee_id=self.employee.pk, is_active=True
                    ).values_list("document_type_id", flat=True)
                )
            return task.document_type_id in self._types
        return False


def evidence_for(tasks: list[OnboardingTask]) -> dict[Any, dict[str, Any]]:
    """The records that finished each done task, read in bulk: ``equipment`` (the item),
    ``account_email``, ``document`` (the document). Whether the viewer may see them is for the
    API to decide. Tasks that are open or manual have no entry."""
    done = [t for t in tasks if t.done_at is not None and t.waived_at is None]
    result: dict[Any, dict[str, Any]] = {}
    employee_ids = {t.checklist.employee_id for t in done if t.kind in AUTOMATIC_KINDS}
    if not employee_ids:
        return result
    equipment: dict[Any, list[EmployeeEquipment]] = {}
    if any(t.kind == "equipment" for t in done):
        for item in EmployeeEquipment.objects.filter(employee_id__in=employee_ids).order_by(
            "-issued_on", "-created_at"
        ):
            equipment.setdefault(item.employee_id, []).append(item)
    emails: dict[Any, str] = {}
    if any(t.kind == "account" for t in done):
        emails = {
            u.employee_id: u.email
            for u in active_users_for_employees(employee_ids)
            if u.employee_id
        }
    documents: dict[Any, list[EmployeeDocument]] = {}
    if any(t.kind == "document" for t in done):
        for doc in EmployeeDocument.objects.filter(
            employee_id__in=employee_ids, is_active=True
        ).select_related("document_type"):
            documents.setdefault(doc.employee_id, []).append(doc)
    for task in done:
        employee_id = task.checklist.employee_id
        if task.kind == "equipment":
            items = [
                e
                for e in equipment.get(employee_id, [])
                if not task.equipment_kind or e.kind == task.equipment_kind
            ]
            items.sort(key=lambda e: e.returned_on is not None)  # still issued first
            result[task.pk] = {"equipment": items[0] if items else None}
        elif task.kind == "account":
            result[task.pk] = {"account_email": emails.get(employee_id)}
        elif task.kind == "document":
            docs = [
                d
                for d in documents.get(employee_id, [])
                if d.document_type_id == task.document_type_id
            ]
            result[task.pk] = {"document": docs[0] if docs else None}
    return result
