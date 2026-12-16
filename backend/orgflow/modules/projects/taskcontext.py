"""How Tasks sees a project: the context handler registered in ``apps.ready``. Tasks asks it only
while Projects is enabled."""

from collections.abc import Collection
from typing import Any

from orgflow.modules.projects import access, services
from orgflow.modules.projects.models import Project, ProjectMember


def labels(ids: Collection[str]) -> dict[str, str]:
    return {
        str(pk): f"{code} {name}"
        for pk, code, name in Project.objects.filter(pk__in=list(ids)).values_list(
            "pk", "code", "name"
        )
    }


def can_view(user: Any, context_id: str) -> bool:
    project = services.get_project(context_id)
    return project is not None and access.may_view(user, project)


def viewable(user: Any) -> Collection[str]:
    return [
        str(i) for i in access.visible(Project.objects.all(), user).values_list("pk", flat=True)
    ]


def can_manage(user: Any, context_id: str) -> bool:
    project = services.get_project(context_id)
    return project is not None and access.may_edit(user, project)


def can_assign(user: Any, context_id: str, employee_id: Any) -> bool:
    project = services.get_project(context_id)
    if project is None or not access.may_add_tasks(user, project):
        return False
    return ProjectMember.objects.filter(
        project=project, employee_id=employee_id, role__in=("owner", "manager", "member")
    ).exists()
