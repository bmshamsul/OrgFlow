"""People's part of the department report (RPT-10): headcount, joiners and leavers of the month."""

from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.people.models import Employee


def provider(ctx: DepartmentContext) -> Section:
    people = Employee.objects.filter(ctx.reach.employee_q()).filter(
        department_id__in=ctx.department_ids
    )
    return Section(
        module="people",
        key="people",
        title="People",
        figures=(
            Figure("headcount", "People now", len(ctx.employee_ids)),
            Figure(
                "joiners",
                "Joined this month",
                people.filter(joined_on__gte=ctx.start, joined_on__lte=ctx.end).count(),
            ),
            Figure(
                "leavers",
                "Left this month",
                people.filter(left_on__gte=ctx.start, left_on__lte=ctx.end).count(),
            ),
        ),
        path="/employees",
    )
