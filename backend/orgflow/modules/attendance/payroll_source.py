"""What Attendance tells Payroll about a month (an optional input source, BR-50, BR-51).

Payroll never imports Attendance: this function is registered with the Payroll interface in
``apps.ready`` and Payroll asks for it only while Attendance and its reports are enabled. The
numbers are the monthly report's (present, absent and late days up to today); Attendance does not
compute overtime, so it sends none.
"""

import datetime as dt
import uuid
from collections.abc import Collection
from typing import Any

from orgflow.modules.attendance import outcomes, reports, timeutil
from orgflow.modules.people.interface import employees as people_employees


def month_values(
    employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
) -> dict[uuid.UUID, dict[str, Any]]:
    through = min(end, timeutil.today())
    if through < start or not employee_ids:
        return {}
    people = list(people_employees(include_inactive=True).filter(pk__in=list(employee_ids)))
    rows = reports.employee_rows(people, start, through)
    policy = outcomes.counts(list(employee_ids), start, through)
    none = {"late_count": 0, "half_days": 0, "absent_unapproved_days": 0, "policy_absent_days": 0}
    return {
        row["employee"]["id"]: {
            "present_days": row["days_present"],
            "absent_days": row["days_absent"],
            **(policy.get(row["employee"]["id"]) or none),
        }
        for row in rows
    }
