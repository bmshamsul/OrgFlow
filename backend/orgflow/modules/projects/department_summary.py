"""Projects' part of the department report: projects of the department that are running."""

from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.projects.models import Project


def provider(ctx: DepartmentContext) -> Section:
    mine = Project.objects.filter(department_id__in=ctx.department_ids)
    return Section(
        module="projects",
        key="projects",
        title="Projects",
        figures=(
            Figure("active", "Active projects", mine.filter(status=Project.Status.ACTIVE).count()),
            Figure("on_hold", "On hold", mine.filter(status=Project.Status.ON_HOLD).count()),
        ),
        path="/projects/report",
    )
