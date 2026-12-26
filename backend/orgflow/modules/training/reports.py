"""The training report: hours, completion rate and expiring certificates for the people the
viewer's ``training.report.view`` reaches, over a period (the organization's days).

* hours: the hours of the sessions a person completed in the period;
* completion rate: completed / sessions already held, among the places taken in the period;
* certificates: those that run out within 30 days (and those already expired) in reach.
"""

import csv
import datetime as dt
import io
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import Count, Q, Sum

from orgflow.common import clock
from orgflow.common.errors import InvalidFilter
from orgflow.common.tabular import csv_cell
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.organization.interface import get_organization, organization_today
from orgflow.modules.people.interface import Employee
from orgflow.modules.training import certificates
from orgflow.modules.training.config import EXPIRY_WARNING_DAYS, REPORT
from orgflow.modules.training.models import Certificate, Enrolment, Session

GROUPS = ("employee", "department")
MAX_DAYS = 366 * 5
LIST_LIMIT = 200


def _bad(field_name: str, message: str) -> InvalidFilter:
    return InvalidFilter(details=[{"field": field_name, "code": "INVALID", "message": message}])


def period(start: dt.date | None, end: dt.date | None) -> tuple[dt.date, dt.date]:
    today = organization_today()
    start = start or dt.date(today.year, 1, 1)
    end = end or today
    if end < start:
        raise _bad("to", "The end of the period is before its start.")
    if (end - start).days > MAX_DAYS:
        raise _bad("to", "Choose a period of at most five years.")
    return start, end


def summary(user: Any, *, start: dt.date | None, end: dt.date | None, group: str) -> dict[str, Any]:
    if group not in GROUPS:
        raise _bad("group", "Group by employee or department.")
    start, end = period(start, end)
    zone = ZoneInfo(get_organization().timezone)
    low = dt.datetime.combine(start, dt.time.min, tzinfo=zone)
    high = dt.datetime.combine(end + dt.timedelta(days=1), dt.time.min, tzinfo=zone)
    reach = resolve(user, REPORT)
    now = clock.now()
    taken = Enrolment.objects.filter(
        reach.employee_q("employee__"),
        status=Enrolment.Status.ENROLLED,
        session__starts_at__gte=low,
        session__starts_at__lt=high,
        session__status__in=[Session.Status.SCHEDULED, Session.Status.COMPLETED],
    )
    key = "employee_id" if group == "employee" else "employee__department_id"
    grouped = (
        taken.values(key)
        .annotate(
            places=Count("id"),
            held=Count("id", filter=Q(session__starts_at__lt=now)),
            completed=Count("id", filter=Q(outcome=Enrolment.Outcome.COMPLETED)),
            hours=Sum("session__hours", filter=Q(outcome=Enrolment.Outcome.COMPLETED)),
        )
        .order_by(key)
    )
    rows = list(grouped)
    names = _names(group, [r[key] for r in rows])
    out: list[dict[str, Any]] = []
    for r in rows:
        held = r["held"]
        out.append(
            {
                "group": names.get(r[key], {"id": None, "name": "No department"}),
                "places": r["places"],
                "held": held,
                "completed": r["completed"],
                "hours": f"{r['hours'] or 0:.2f}",
                "completion_rate": round(r["completed"] / held, 4) if held else None,
            }
        )
    out.sort(key=lambda row: (str(row["group"]["name"]).lower(), str(row["group"]["id"])))
    held_total = sum(r["held"] for r in out)
    completed_total = sum(r["completed"] for r in out)
    hours_total = sum(float(r["hours"]) for r in out)
    today = organization_today()
    return {
        "from": start.isoformat(),
        "to": end.isoformat(),
        "group": group,
        "rows": out,
        "totals": {
            "people": taken.values("employee_id").distinct().count(),
            "places": sum(r["places"] for r in out),
            "held": held_total,
            "completed": completed_total,
            "hours": f"{hours_total:.2f}",
            "completion_rate": round(completed_total / held_total, 4) if held_total else None,
        },
        "certificates": _expiring(reach, today),
    }


def _names(group: str, ids: list[Any]) -> dict[Any, dict[str, Any]]:
    if group == "employee":
        return {
            e.pk: {"id": str(e.pk), "name": e.full_name}
            for e in Employee.objects.filter(pk__in=ids)
        }
    from orgflow.modules.organization.interface import departments

    return {d.pk: {"id": str(d.pk), "name": d.name} for d in departments().filter(pk__in=ids)}


def _expiring(reach: Any, today: dt.date) -> dict[str, Any]:
    horizon = today + dt.timedelta(days=EXPIRY_WARNING_DAYS)
    base = Certificate.objects.filter(reach.employee_q("employee__")).select_related(
        "employee", "course"
    )
    soon = base.filter(
        status=Certificate.Status.VALID, expires_on__gte=today, expires_on__lte=horizon
    ).order_by("expires_on", "id")
    expired = base.filter(
        Q(status=Certificate.Status.EXPIRED)
        | Q(status=Certificate.Status.VALID, expires_on__lt=today)
    )
    return {
        "expiring_count": soon.count(),
        "expired_count": expired.count(),
        "expiring": [
            {
                "id": str(c.pk),
                "employee": {"id": str(c.employee_id), "name": c.employee.full_name},
                "course": c.course.title,
                "expires_on": c.expires_on.isoformat() if c.expires_on else None,
                "days_left": certificates.days_left(c, today),
            }
            for c in soon[:LIST_LIMIT]
        ],
    }


def to_csv(report: dict[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    first = "Employee" if report["group"] == "employee" else "Department"
    writer.writerow(
        [first, "Places taken", "Sessions held", "Completed", "Hours", "Completion rate"]
    )
    for row in report["rows"]:
        rate = row["completion_rate"]
        writer.writerow(
            [
                csv_cell(row["group"]["name"]),
                row["places"],
                row["held"],
                row["completed"],
                row["hours"],
                "" if rate is None else f"{rate * 100:.1f}%",
            ]
        )
    writer.writerow([])
    writer.writerow(["Certificates running out within 30 days"])
    writer.writerow(["Employee", "Course", "Valid until", "Days left"])
    for item in report["certificates"]["expiring"]:
        writer.writerow(
            [
                csv_cell(item["employee"]["name"]),
                csv_cell(item["course"]),
                item["expires_on"] or "",
                "" if item["days_left"] is None else item["days_left"],
            ]
        )
    return buffer.getvalue()
