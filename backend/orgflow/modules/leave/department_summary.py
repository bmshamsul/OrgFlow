"""Leave's part of the department report: days taken in the month and requests waiting."""

from decimal import Decimal

from orgflow.modules.leave import reports
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules.interface import DepartmentContext, Figure, Section


def provider(ctx: DepartmentContext) -> Section:
    people = LeaveApplication.objects.filter(ctx.reach.employee_q("employee__")).filter(
        employee__department_id__in=ctx.department_ids
    )
    taken = reports.summary(people, ctx.start, ctx.end, "approved")["total_days"]
    waiting = people.filter(
        status=LeaveApplication.Status.PENDING, start_date__lte=ctx.end, end_date__gte=ctx.start
    ).count()
    away = (
        people.filter(
            status=LeaveApplication.Status.APPROVED,
            start_date__lte=ctx.today,
            end_date__gte=ctx.today,
            employee_id__in=ctx.employee_ids,
        )
        .values("employee_id")
        .distinct()
        .count()
    )
    return Section(
        module="leave",
        key="leave",
        title="Leave",
        figures=(
            Figure("days_taken", "Leave days taken", Decimal(taken), unit="days"),
            Figure("away_today", "Away today", away),
            Figure("waiting", "Requests waiting", waiting),
        ),
        path="/leave/report",
    )
