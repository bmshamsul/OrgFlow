"""Who may see and change a project (PRJ-01..06; authorization-model.md).

* See: every member (also a viewer), and holders of ``projects.project.view`` or ``.manage`` whose
  scope reaches the project owner.
* Change the project, its milestones and any of its tasks: the owner and managers, and holders of
  ``projects.project.manage`` reaching the owner. Members add tasks and work on their own.
* Manage members: the owner and ``projects.project.manage`` holders reaching the owner.
"""

from typing import Any

from django.db.models import Q, QuerySet

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.projects.models import Project, ProjectMember

VIEW = "projects.project.view"
MANAGE = "projects.project.manage"
CREATE = "projects.project.create"
ROLES_EDIT = ("owner", "manager")


def _mine(user: Any) -> Any:
    return getattr(user, "employee_id", None)


def role_of(user: Any, project: Project) -> str | None:
    employee = _mine(user)
    if employee is None:
        return None
    for member in project.members.all():
        if member.employee_id == employee:
            return member.role
    return None


def _reaches(user: Any, code: str, project: Project) -> bool:
    return resolve(user, code).contains_employee(project.owner)


def may_view(user: Any, project: Project) -> bool:
    return (
        role_of(user, project) is not None
        or _reaches(user, VIEW, project)
        or _reaches(user, MANAGE, project)
    )


def may_edit(user: Any, project: Project) -> bool:
    return role_of(user, project) in ROLES_EDIT or _reaches(user, MANAGE, project)


def may_manage_members(user: Any, project: Project) -> bool:
    return role_of(user, project) == "owner" or _reaches(user, MANAGE, project)


def may_add_tasks(user: Any, project: Project) -> bool:
    return project.status not in ("completed", "cancelled") and (
        role_of(user, project) in ("owner", "manager", "member") or _reaches(user, MANAGE, project)
    )


def visible(queryset: QuerySet[Project], user: Any) -> QuerySet[Project]:
    cond = Q(pk__in=[])
    employee = _mine(user)
    if employee is not None:
        cond |= Q(members__employee_id=employee)
    for code in (VIEW, MANAGE):
        reach = resolve(user, code)
        if reach.all:
            return queryset
        if not reach.empty:
            cond |= reach.employee_q("owner__")
    return queryset.filter(cond).distinct()


def member_ids(project_id: Any) -> set[Any]:
    return set(
        ProjectMember.objects.filter(project_id=project_id).values_list("employee_id", flat=True)
    )
