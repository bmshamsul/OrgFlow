"""Monthly attendance report and the per-employee inputs for a future Payroll.

Counts cover the days of the month up to today. ``days_present`` counts working days with a record
(including late and incomplete days, which are also counted on their own); work on a holiday or a
weekly day off is ``off_day_work_days`` and is not part of ``days_present``. So for a finished
month, present + absent + on leave = the working days of the person.

The inputs are a plain read of these numbers. Payroll never imports Attendance (BR-40, BR-50):
a Payroll provider may call the API or this module's interface when Attendance is enabled.
"""

import csv
import datetime as dt
import io
from collections.abc import Iterable, Sequence
from typing import Any

from orgflow.modules.attendance import daystatus, timeutil
from orgflow.modules.attendance.daystatus import (
    ABSENT,
    HOLIDAY,
    INCOMPLETE,
    ON_LEAVE,
    WEEKLY_OFF,
)

_DANGEROUS = ("=", "+", "-", "@", "\t", "\r")
GROUPS = ("employee", "department", "branch")
COUNTS = (
    "days_present",
    "days_late",
    "days_incomplete",
    "days_absent",
    "days_on_leave",
    "days_holiday",
    "days_weekly_off",
    "off_day_work_days",
    "early_leave_days",
    "flagged_days",
    "worked_minutes",
)


def _employee_body(e: Any) -> dict[str, Any]:
    return {
        "id": e.pk,
        "employee_code": e.employee_code,
        "full_name": e.full_name,
        "department": {"id": e.department.pk, "name": e.department.name} if e.department else None,
        "branch": {"id": e.branch.pk, "name": e.branch.name} if e.branch else None,
    }


def summarize(days: Iterable[daystatus.Day]) -> dict[str, int]:
    """The counts of a set of days (see the module note for what each one means)."""
    row = dict.fromkeys(COUNTS, 0)
    for day in days:
        if day.counts_as_present:
            row["days_present"] += 1
        if day.late and not day.off_day_work:
            row["days_late"] += 1
        if day.status == INCOMPLETE and not day.off_day_work:
            row["days_incomplete"] += 1
        if day.status == ABSENT:
            row["days_absent"] += 1
        elif day.status == ON_LEAVE:
            row["days_on_leave"] += 1
        elif day.status == HOLIDAY:
            row["days_holiday"] += 1
        elif day.status == WEEKLY_OFF:
            row["days_weekly_off"] += 1
        if day.off_day_work:
            row["off_day_work_days"] += 1
        if day.early_leave and not day.off_day_work:
            row["early_leave_days"] += 1
        if day.flagged:
            row["flagged_days"] += 1
        row["worked_minutes"] += day.worked_minutes
    return row


def employee_rows(employees: Sequence[Any], start: dt.date, end: dt.date) -> list[dict[str, Any]]:
    days = daystatus.compute(employees, start, end)
    per_employee: dict[Any, list[daystatus.Day]] = {e.pk: [] for e in employees}
    for (employee_id, _), day in days.items():
        per_employee[employee_id].append(day)
    ordered = sorted(employees, key=lambda e: (e.full_name.lower(), e.employee_code))
    return [{"employee": _employee_body(e), **summarize(per_employee[e.pk])} for e in ordered]


def monthly(employees: Sequence[Any], start: dt.date, end: dt.date, group: str) -> dict[str, Any]:
    through = min(end, timeutil.today())
    rows = employee_rows(employees, start, through) if through >= start else []
    if not rows and employees:
        rows = [{"employee": _employee_body(e), **dict.fromkeys(COUNTS, 0)} for e in employees]
    if group == "employee":
        result = rows
    else:
        key = "department" if group == "department" else "branch"
        merged: dict[Any, dict[str, Any]] = {}
        for row in rows:
            place = row["employee"][key]
            slot = merged.setdefault(
                place["id"] if place else None,
                {key: place, "employees": 0, **dict.fromkeys(COUNTS, 0)},
            )
            slot["employees"] += 1
            for name in COUNTS:
                slot[name] += row[name]
        result = sorted(merged.values(), key=lambda r: (r[key] or {}).get("name", ""))
    totals = dict.fromkeys(COUNTS, 0)
    for row in rows:
        for name in COUNTS:
            totals[name] += row[name]
    return {
        "month": start.strftime("%Y-%m"),
        "from": start,
        "to": end,
        "through": through,
        "group": group,
        "rows": result,
        "totals": {"employees": len(rows), **totals},
    }


def inputs(employees: Sequence[Any], start: dt.date, end: dt.date) -> dict[str, Any]:
    """Days present, absent, late and on leave per employee for a month, for Payroll to read."""
    through = min(end, timeutil.today())
    rows = employee_rows(employees, start, through) if through >= start else []
    if not rows and employees:
        rows = [{"employee": _employee_body(e), **dict.fromkeys(COUNTS, 0)} for e in employees]
    return {
        "month": start.strftime("%Y-%m"),
        "from": start,
        "to": end,
        "through": through,
        "complete": through >= end,
        "rows": [
            {
                "employee_id": r["employee"]["id"],
                "employee_code": r["employee"]["employee_code"],
                "full_name": r["employee"]["full_name"],
                "days_present": r["days_present"],
                "days_absent": r["days_absent"],
                "days_late": r["days_late"],
                "days_leave": r["days_on_leave"],
                "days_incomplete": r["days_incomplete"],
                "worked_minutes": r["worked_minutes"],
            }
            for r in rows
        ],
    }


def _cell(value: Any) -> str:
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_DANGEROUS) else text


def to_csv(report: dict[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    group = report["group"]
    first = {"employee": ["Code", "Employee", "Department", "Branch"]}.get(
        group, ["Department" if group == "department" else "Branch", "Employees"]
    )
    writer.writerow(
        [
            *first,
            "Present",
            "Late",
            "Incomplete",
            "Absent",
            "On leave",
            "Holidays",
            "Weekly off",
            "Worked off days",
            "Left early",
            "Flagged",
            "Worked minutes",
        ]
    )
    for row in report["rows"]:
        if group == "employee":
            e = row["employee"]
            lead = [
                _cell(e["employee_code"]),
                _cell(e["full_name"]),
                _cell(e["department"]["name"] if e["department"] else ""),
                _cell(e["branch"]["name"] if e["branch"] else ""),
            ]
        else:
            place = row["department" if group == "department" else "branch"]
            lead = [_cell(place["name"] if place else "None"), row["employees"]]
        writer.writerow([*lead, *[row[name] for name in COUNTS[:-1]], row["worked_minutes"]])
    return buffer.getvalue()
