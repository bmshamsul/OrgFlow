"""Project rules (PRJ-01..06; assumptions in phase-4-implementation-plan.md section 4).

* The creator names the owner (themself unless ``projects.project.create`` reaches someone else).
  The owner is a member with the role owner; changing the owner moves that role.
* Members see the project and its tasks. Viewers only read. Removing a member unassigns their
  open tasks in the project.
* Progress is (done tasks + done milestones) / (tasks + milestones), cancelled tasks left out.
* Tasks are tasks: they are made and listed through ``tasks.interface`` with the project as context.
"""

import datetime as dt
from collections.abc import Collection, Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, connection, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.projects import access
from orgflow.modules.projects.models import (
    Milestone,
    Project,
    ProjectCounter,
    ProjectMember,
)
from orgflow.modules.tasks import interface as tasks

MODULE = "projects"
CONTEXT = "projects.project"
PROJECTS = "projects.projects"
STATUSES = [c for c, _ in Project.Status.choices]
ROLES = [c for c, _ in ProjectMember.Role.choices if c != "owner"]
MAX_MEMBERS = 200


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


def get_project(project_id: Any) -> Project | None:
    try:
        return (
            Project.objects.select_related("owner", "owner__department", "department")
            .prefetch_related("members")
            .filter(pk=project_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(project_id: Any) -> Project:
    try:
        return Project.objects.select_for_update().get(pk=project_id)
    except (Project.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Project not found.") from None


def _snapshot(p: Project) -> dict[str, Any]:
    return {
        "code": p.code,
        "name": p.name,
        "status": p.status,
        "owner": str(p.owner_id),
        "department": str(p.department_id) if p.department_id else None,
        "start_on": p.start_on,
        "due_on": p.due_on,
    }


def _next_code() -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", ["projects:code"])
    counter, _ = ProjectCounter.objects.select_for_update().get_or_create()
    # A code someone typed (PRJ-0007) must never stop the automatic series: skip what is in use.
    while True:
        counter.last += 1
        code = f"PRJ-{counter.last:04d}"
        if not Project.objects.filter(code=code).exists():
            break
    counter.save(update_fields=["last"])
    return code


def _date(data: Mapping[str, Any], name: str, errors: list[dict[str, str]]) -> Any:
    raw = data.get(name)
    if raw in (None, ""):
        return None
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        errors.append(_error(name, "INVALID", "Use the format YYYY-MM-DD."))
        return None


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip():
            errors.append(_error("name", "REQUIRED", "Name the project."))
        elif len(name.strip()) > 150:
            errors.append(_error("name", "TOO_LONG", "Use at most 150 characters."))
        else:
            clean["name"] = name.strip()
    if "code" in data and data["code"] not in (None, ""):
        code = data["code"]
        if not isinstance(code, str) or not 2 <= len(code.strip()) <= 20:
            errors.append(_error("code", "INVALID", "Use 2 to 20 characters."))
        else:
            clean["code"] = code.strip().upper()
    if "description" in data:
        text = data["description"]
        if not isinstance(text, str) or len(text) > 4000:
            errors.append(_error("description", "INVALID", "Use at most 4000 characters."))
        else:
            clean["description"] = text.strip()
    if "status" in data:
        if data["status"] not in STATUSES:
            errors.append(_error("status", "INVALID", "Choose a status from the list."))
        else:
            clean["status"] = data["status"]
    for name in ("start_on", "due_on"):
        if name in data:
            clean[name] = _date(data, name, errors)
    if "department_id" in data:
        if data["department_id"] in (None, ""):
            clean["department"] = None
        else:
            try:
                found = find_department(data["department_id"])
            except (ValueError, TypeError, DjangoValidationError):
                found = None
            if found is None or not found.is_active:
                errors.append(_error("department_id", "INVALID", "Choose an active department."))
            else:
                clean["department"] = found
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _check_dates(start: Any, due: Any) -> None:
    if start and due and due < start:
        raise ValidationFailed(
            details=[_error("due_on", "INVALID", "The due date is before the start date.")]
        )


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def create_project(data: Mapping[str, Any], *, user: Any) -> Project:
    clean = _clean(data, creating=True)
    own = getattr(user, "employee_id", None)
    owner = find_employee(data.get("owner_id") or own or "")
    if owner is None:
        raise ValidationFailed(
            details=[_error("owner_id", "REQUIRED", "Choose an active employee as owner.")]
        )
    if owner.pk != own and not resolve(user, access.CREATE).contains_employee(owner):
        raise ValidationFailed(
            details=[_error("owner_id", "NOT_ALLOWED", "You cannot make this person the owner.")]
        )
    _check_dates(clean.get("start_on"), clean.get("due_on"))
    if "code" not in clean:
        clean["code"] = _next_code()
    try:
        with transaction.atomic():
            project = Project.objects.create(owner=owner, created_by_id=user.pk, **clean)
    except IntegrityError:
        raise Conflict("A project with this code already exists.") from None
    ProjectMember.objects.create(project=project, employee=owner, role="owner")
    if own and owner.pk != own:
        ProjectMember.objects.create(project=project, employee_id=own, role="manager")
    record(
        module=MODULE,
        action="project.create",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        after=_snapshot(project),
    )
    _tell_added(project, [owner.pk], by=user, role="owner")
    return project


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def update_project(project_id: Any, data: Mapping[str, Any], *, user: Any) -> Project:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_edit(user, shown):
        raise PermissionDenied("You cannot change this project.")
    clean = _clean(data, creating=False)
    before = _snapshot(project)
    for name, value in clean.items():
        setattr(project, name, value)
    if "owner_id" in data and str(data["owner_id"]) != str(project.owner_id):
        if not access.may_manage_members(user, shown):
            raise PermissionDenied("Only the owner can hand the project over.")
        new_owner = find_employee(data["owner_id"])
        if new_owner is None:
            raise ValidationFailed(
                details=[_error("owner_id", "INVALID", "Choose an active employee.")]
            )
        ProjectMember.objects.filter(project=project, role="owner").update(role="manager")
        ProjectMember.objects.update_or_create(
            project=project, employee=new_owner, defaults={"role": "owner"}
        )
        project.owner = new_owner
    _check_dates(project.start_on, project.due_on)
    try:
        with transaction.atomic():
            project.save()
    except IntegrityError:
        raise Conflict("A project with this code already exists.") from None
    record(
        module=MODULE,
        action="project.update",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        before=before,
        after=_snapshot(project),
    )
    return project


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def delete_project(project_id: Any, *, user: Any) -> None:
    """Only a project that never had a task can be deleted; otherwise cancel it."""
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_manage_members(user, shown):
        raise PermissionDenied("You cannot delete this project.")
    if tasks.context_task_count(CONTEXT, str(project.pk)):
        raise DependencyViolation("This project has tasks. Cancel it instead.")
    before, pk = _snapshot(project), project.pk
    project.delete()
    record(
        module=MODULE,
        action="project.delete",
        entity_type="project",
        entity_id=pk,
        actor=_actor(user),
        before=before,
    )


# --- members ----------------------------------------------------------------------------------


def _tell_added(project: Project, employee_ids: Collection[Any], *, by: Any, role: str) -> None:
    from orgflow.modules.accounts.interface import active_users_for_employees

    users = [
        u.pk for u in active_users_for_employees(employee_ids) if u.pk != getattr(by, "pk", None)
    ]
    notify(
        users,
        source_module=MODULE,
        kind="projects.member_added",
        title="You were added to a project",
        body=f"{project.name} ({role})"[:300],
        link=f"/projects/{project.pk}",
        subject_type=CONTEXT,
        subject_id=project.pk,
    )


def _member_role(data: Mapping[str, Any]) -> str:
    role = data.get("role", "member")
    if role not in ROLES:
        raise ValidationFailed(
            details=[_error("role", "INVALID", "Choose manager, member or viewer.")]
        )
    return str(role)


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def add_member(project_id: Any, data: Mapping[str, Any], *, user: Any) -> ProjectMember:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_manage_members(user, shown):
        raise PermissionDenied("Only the owner can change the members.")
    role = _member_role(data)
    employee = find_employee(data.get("employee_id") or "")
    if employee is None:
        raise ValidationFailed(
            details=[_error("employee_id", "INVALID", "Choose an active employee.")]
        )
    if project.members.count() >= MAX_MEMBERS:
        raise ValidationFailed(details=[_error("employee_id", "TOO_MANY", "Too many members.")])
    try:
        with transaction.atomic():
            member = ProjectMember.objects.create(project=project, employee=employee, role=role)
    except IntegrityError:
        raise Conflict("This person is already a member.") from None
    record(
        module=MODULE,
        action="project_member.add",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        after={"employee": str(employee.pk), "role": role},
    )
    _tell_added(project, [employee.pk], by=user, role=role)
    return member


def _member(project: Project, employee_id: Any) -> ProjectMember:
    try:
        return ProjectMember.objects.select_for_update().get(
            project=project, employee_id=employee_id
        )
    except (ProjectMember.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Member not found.") from None


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def update_member(
    project_id: Any, employee_id: Any, data: Mapping[str, Any], *, user: Any
) -> ProjectMember:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_manage_members(user, shown):
        raise PermissionDenied("Only the owner can change the members.")
    member = _member(project, employee_id)
    if member.role == "owner":
        raise StateInvalid("Hand the project over to change the owner.")
    before = member.role
    member.role = _member_role(data)
    member.save()
    record(
        module=MODULE,
        action="project_member.update",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        before={"employee": str(employee_id), "role": before},
        after={"employee": str(employee_id), "role": member.role},
    )
    return member


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def remove_member(project_id: Any, employee_id: Any, *, user: Any) -> None:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_manage_members(user, shown):
        raise PermissionDenied("Only the owner can change the members.")
    member = _member(project, employee_id)
    if member.role == "owner":
        raise StateInvalid("The owner cannot be removed. Hand the project over first.")
    freed = tasks.unassign_open_in_context(
        CONTEXT, str(project.pk), member.employee_id, actor=_actor(user)
    )
    member.delete()
    record(
        module=MODULE,
        action="project_member.remove",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        before={"employee": str(employee_id)},
        context={"tasks_unassigned": freed},
    )


# --- milestones -------------------------------------------------------------------------------


def _milestone_clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if "name" in data or creating:
        name = data.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 150:
            errors.append(_error("name", "REQUIRED", "Name the milestone (up to 150)."))
        else:
            clean["name"] = name.strip()
    if "due_on" in data:
        clean["due_on"] = _date(data, "due_on", errors)
    if "done" in data:
        if not isinstance(data["done"], bool):
            errors.append(_error("done", "INVALID", "Must be true or false."))
        else:
            clean["done"] = data["done"]
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _editable(project_id: Any, user: Any) -> Project:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_edit(user, shown):
        raise PermissionDenied("You cannot change this project.")
    return project


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def create_milestone(project_id: Any, data: Mapping[str, Any], *, user: Any) -> Milestone:
    project = _editable(project_id, user)
    clean = _milestone_clean(data, creating=True)
    made = Milestone.objects.create(
        project=project, done_at=clock.now() if clean.get("done") else None, **clean
    )
    record(
        module=MODULE,
        action="project_milestone.create",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        after={"milestone": str(made.pk), "name": made.name, "due_on": made.due_on},
    )
    return made


def _milestone(project: Project, milestone_id: Any) -> Milestone:
    try:
        return Milestone.objects.select_for_update().get(pk=milestone_id, project=project)
    except (Milestone.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Milestone not found.") from None


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def update_milestone(
    project_id: Any, milestone_id: Any, data: Mapping[str, Any], *, user: Any
) -> Milestone:
    project = _editable(project_id, user)
    milestone = _milestone(project, milestone_id)
    clean = _milestone_clean(data, creating=False)
    before = {"name": milestone.name, "due_on": milestone.due_on, "done": milestone.done}
    if "done" in clean and clean["done"] != milestone.done:
        milestone.done_at = clock.now() if clean["done"] else None
    for name, value in clean.items():
        setattr(milestone, name, value)
    milestone.save()
    record(
        module=MODULE,
        action="project_milestone.update",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        before=before,
        after={"name": milestone.name, "due_on": milestone.due_on, "done": milestone.done},
        context={"milestone": str(milestone.pk)},
    )
    return milestone


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def delete_milestone(project_id: Any, milestone_id: Any, *, user: Any) -> None:
    project = _editable(project_id, user)
    milestone = _milestone(project, milestone_id)
    name = milestone.name
    milestone.delete()
    record(
        module=MODULE,
        action="project_milestone.delete",
        entity_type="project",
        entity_id=project.pk,
        actor=_actor(user),
        before={"name": name},
        context={"milestone": str(milestone_id)},
    )


# --- tasks of a project -----------------------------------------------------------------------


@requires_module(MODULE, PROJECTS)
@transaction.atomic
def create_task(project_id: Any, data: Mapping[str, Any], *, user: Any) -> dict[str, Any]:
    project = _locked(project_id)
    shown = get_project(project.pk)
    if shown is None:
        raise NotFound("Not found.")
    if not access.may_add_tasks(user, shown):
        raise PermissionDenied("You cannot add tasks to this project.")
    return tasks.create_in_context(
        dict(data), user=user, context_type=CONTEXT, context_id=str(project.pk)
    )


def progress(done_tasks: int, tasks_total: int, done_ms: int, ms_total: int) -> int:
    total = tasks_total + ms_total
    return round(100 * (done_tasks + done_ms) / total) if total else 0
