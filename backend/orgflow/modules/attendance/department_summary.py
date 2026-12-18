"""Attendance's part of the department report: the month's attendance rate and late days."""

from decimal import ROUND_HALF_UP, Decimal

from orgflow.modules.attendance import reports
from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.people.interface import Employee


def provider(ctx: DepartmentContext) -> Section:
    people = list(
        Employee.objects.filter(pk__in=ctx.employee_ids).select_related("department", "branch")
    )
    totals = reports.monthly(people, ctx.start, ctx.end, "department")["totals"]
    present, absent = totals["days_present"], totals["days_absent"]
    rate = (
        (Decimal(present) * 100 / (present + absent)).quantize(Decimal("0.1"), ROUND_HALF_UP)
        if present + absent
        else None
    )
    return Section(
        module="attendance",
        key="attendance",
        title="Attendance",
        figures=(
            Figure("rate", "Attendance rate", rate, unit="percent"),
            Figure("present", "Days present", present, unit="days"),
            Figure("absent", "Days absent", absent, unit="days"),
            Figure("late", "Late days", totals["days_late"], unit="days"),
        ),
        note="Counted for the days of the month up to today. Days on leave, holidays and "
        "weekly days off are not counted as absent.",
        path="/attendance/report",
    )
