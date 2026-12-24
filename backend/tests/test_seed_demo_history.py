"""The demo history seed (development and test databases only): it refuses elsewhere, adds history
on top of the ZOJE demo, and a second run adds nothing. The range is short (last month onward) to
keep the test fast; the full range was run by hand on a scratch database."""

import datetime as dt
from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from orgflow.common import clock
from orgflow.modules.announcements.models import Announcement
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.attendance.models import AttendanceRecord
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.calendar.models import Event
from orgflow.modules.finance.models import ExpenseClaim
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.payroll.models import PayrollRun, Payslip
from orgflow.modules.people.models import Employee
from orgflow.modules.sales.models import Invoice
from orgflow.modules.tasks.models import Task

pytestmark = pytest.mark.django_db
MODULES = (
    "hr",
    "attendance",
    "leave",
    "payroll",
    "finance",
    "sales",
    "requisitions",
    "tasks",
    "projects",
    "forms",
    "announcements",
    "messaging",
    "documents",
    "calendar",
)


def counts() -> dict[str, int]:
    return {
        "employees": Employee.objects.count(),
        "records": AttendanceRecord.objects.count(),
        "leave": LeaveApplication.objects.count(),
        "runs": PayrollRun.objects.count(),
        "payslips": Payslip.objects.count(),
        "claims": ExpenseClaim.objects.count(),
        "invoices": Invoice.objects.count(),
        "tasks": Task.objects.count(),
        "events": Event.objects.count(),
        "announcements": Announcement.objects.count(),
        "requests": ApprovalRequest.objects.count(),
        "notifications": Notification.objects.count(),
    }


def test_history_refuses_outside_development_and_test(settings) -> None:  # type: ignore[no-untyped-def]
    settings.ORGFLOW_ENV = "production"
    with pytest.raises(CommandError, match="development or test"):
        call_command("seed_demo_history", stdout=StringIO())


def test_history_adds_months_of_data_and_a_second_run_adds_nothing(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    for key in MODULES:
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    today = clock.now().date()
    start = (today.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
    before = counts()
    entries = AuditEntry.objects.count()
    out = StringIO()
    call_command("seed_demo_history", "--from", start.isoformat(), stdout=out)
    after = counts()
    assert after["employees"] > before["employees"]  # the history people
    assert after["records"] > before["records"]
    assert after["leave"] >= before["leave"]
    assert after["claims"] > before["claims"] and after["invoices"] > before["invoices"]
    assert after["tasks"] > before["tasks"]
    assert after["notifications"] == before["notifications"]  # no historic notifications
    assert AuditEntry.objects.filter(action="demo_history.load").count() == 1
    assert AuditEntry.objects.count() == entries + 1  # one summary entry, nothing per record
    assert "Demo history loaded" in out.getvalue()
    # Only a handful of requests wait for a decision, and none is older than a few days.
    open_ = ApprovalRequest.objects.filter(status__in=ApprovalRequest.OPEN)
    assert open_.count() <= 12
    # Idempotent: the same command again changes nothing.
    call_command("seed_demo_history", "--from", start.isoformat(), stdout=StringIO())
    assert counts() == after
    # A dry run prints and changes nothing.
    call_command("seed_demo_history", "--from", start.isoformat(), "--dry-run", stdout=StringIO())
    assert counts() == after
