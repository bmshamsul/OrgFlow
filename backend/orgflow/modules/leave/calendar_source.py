"""What Leave puts on the Calendar: holidays, and approved leave of the people the viewer may see.
Calendar never imports Leave; this is registered with the Calendar interface in ``apps.ready`` and
asked only while Leave is enabled."""

import datetime as dt
from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.leave import selectors
from orgflow.modules.leave.models import Holiday, LeaveApplication


def holidays(start: dt.date, end: dt.date) -> list[tuple[dt.date, str]]:
    return list(Holiday.objects.filter(date__range=(start, end)).values_list("date", "name"))


def team_leave(user: Any, start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    """Approved leave overlapping the days: the viewer's own (with its type) and that of the people
    their ``leave.application.view`` scope reaches (shown only as "on leave": the type of someone
    else's leave is not the calendar's business)."""
    scope = resolve(user, "leave.application.view")
    own_id = getattr(user, "employee_id", None)
    found = selectors.overlapping(
        selectors.applications().filter(status=LeaveApplication.Status.APPROVED), start, end
    )
    if not scope.all:
        reach = scope.employee_q("employee__")
        if own_id is not None:
            from django.db.models import Q

            reach = reach | Q(employee_id=own_id)
        found = found.filter(reach)
    return [
        {
            "employee_id": a.employee_id,
            "name": a.employee.full_name,
            "start_date": a.start_date,
            "end_date": a.end_date,
            "half_day": a.half_day,
            "label": a.leave_type.name if a.employee_id == own_id else "On leave",
            "mine": a.employee_id == own_id,
        }
        for a in found.order_by("start_date", "id")[:500]
    ]
