"""The demo company follows the authority tree (PO, 2026-12-14)."""

from pathlib import Path

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.organization.models import Branch
from orgflow.modules.people.models import Employee

pytestmark = pytest.mark.django_db


def test_the_demo_company_has_a_chairman_two_branches_and_scoped_access(tmp_path: Path) -> None:
    secrets_file = tmp_path / "accounts.txt"
    call_command("seed_demo_company", passwords_file=str(secrets_file))
    assert oct(secrets_file.stat().st_mode)[-3:] == "600"
    assert len(secrets_file.read_text().splitlines()) == User.objects.count()
    chairman = Employee.objects.get(job_title="Chairman")
    assert chairman.manager is None
    md = Employee.objects.get(job_title="Managing Director")
    assert md.manager == chairman
    ctg = Branch.objects.get(code="CTG")
    assert ctg.head is not None and ctg.head.manager == md
    # Every branch employee reports, through the branch tree, to the branch manager.
    for e in Employee.objects.filter(branch=ctg).exclude(pk=ctg.head.pk):
        chain, step = [], e
        while step.manager is not None and step.manager.branch_id == ctg.pk:
            chain.append(step.manager)
            step = step.manager
        assert chain and chain[-1] == ctg.head
    sales_manager = Employee.objects.get(job_title="Branch Sales Manager", branch=ctg)
    assert sales_manager.dotted_line_manager == Employee.objects.get(job_title="Head of Sales")
    everyone = list(Employee.objects.all())

    def sees(email: str) -> int:
        scope = resolve(User.objects.get(email=email), "people.employee.view")
        return sum(1 for e in everyone if scope.contains_employee(e))

    assert sees("ctg.manager@meghna.test") == Employee.objects.filter(branch=ctg).count()
    assert sees("ctg.sales@meghna.test") == 1
    assert sees("md@meghna.test") == len(everyone)
    assert not User.objects.get(email="admin@meghna.test").employee_id
    with pytest.raises(Exception, match="already has data"):
        call_command("seed_demo_company", passwords_file=str(tmp_path / "again.txt"))


def test_the_demo_company_can_test_escalation_and_leave_notices(tmp_path: Path) -> None:
    import datetime as dt

    from orgflow.modules.approvals import services as engine
    from orgflow.modules.approvals.models import ApprovalRequest, ApprovalWorkflow
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.leave import services as leave
    from orgflow.modules.leave.models import LeaveType
    from orgflow.modules.modules import services as module_services

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    babul = Employee.objects.get(first_name="Babul")
    assert not User.objects.filter(employee=babul).exists()  # no account on purpose
    ripon = User.objects.get(email="syl.ops@meghna.test")
    assert ripon.employee is not None and ripon.employee.manager == babul
    workflow = ApprovalWorkflow.objects.get(subject_type="leave.application")
    assert [r["name"] for r in engine.workflow_body("leave.application")["notice_only_roles"]] == [
        "Management"
    ]
    assert workflow.levels.count() == 1
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    annual = LeaveType.objects.get(code="AL")
    day = dt.date.today() + dt.timedelta(days=30)
    while day.weekday() in (4, 5):  # the demo company's weekly days off (Friday, Saturday)
        day += dt.timedelta(days=1)
    data = {"leave_type_id": str(annual.pk), "start_date": day, "end_date": day}
    app = leave.apply(ripon.employee_id, {k: str(v) for k, v in data.items()}, user=ripon)
    request = ApprovalRequest.objects.get(pk=str(app.approval_request_id))
    step = request.steps.get()
    assert step.approver is not None and step.approver.email == "syl.manager@meghna.test"
    assert step.escalated_from_id == babul.pk
    chairman = User.objects.get(email="chairman@meghna.test")
    notice = leave.apply(chairman.employee_id, {k: str(v) for k, v in data.items()}, user=chairman)
    assert ApprovalRequest.objects.get(pk=str(notice.approval_request_id)).is_notice


def test_the_demo_company_has_attendance_setup_and_access_levels(tmp_path: Path) -> None:
    from io import StringIO

    from orgflow.modules.accounts.models import Role
    from orgflow.modules.attendance.config import get_settings
    from orgflow.modules.attendance.models import AttendanceRecord, BranchGeofence, Shift

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    general = Shift.objects.get(name="General")
    assert (general.start_time.hour, general.end_time.hour) == (9, 18)
    assert get_settings().default_shift_id == general.pk
    assert BranchGeofence.objects.get().branch.name == "Head Office"

    def grants(level: str) -> set[str]:
        return {
            g.permission.code
            for g in Role.objects.get(name=level).grants.select_related("permission")
            if g.permission.code.startswith("attendance.")
        }

    assert grants("Employee") == {
        "attendance.record.checkin",
        "attendance.record.view",
        "attendance.correction.request",
    }
    assert {"attendance.record.view", "attendance.correction.approve"} <= grants("Line Manager")
    assert {"attendance.record.manage", "attendance.shift.manage", "attendance.report.view"} <= (
        grants("HR Officer")
    )
    assert "attendance.settings.manage" in grants("HR Manager")
    assert not any(c.endswith(".manage") for c in grants("Branch Manager"))
    call_command("seed_demo_attendance_history", stdout=StringIO())
    assert AttendanceRecord.objects.exists()
