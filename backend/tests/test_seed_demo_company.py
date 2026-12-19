"""The ZOJE demo company follows the authority tree (PO, 2026-12-14 and 2026-12-19)."""

from pathlib import Path

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.management.commands.seed_demo_company import ACCOUNTS
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.roles import holds_owner
from orgflow.modules.organization.models import Branch, Department, Organization
from orgflow.modules.people.models import Employee

pytestmark = pytest.mark.django_db


def test_the_demo_company_has_a_chairman_three_offices_and_scoped_access(tmp_path: Path) -> None:
    secrets_file = tmp_path / "accounts.txt"
    call_command("seed_demo_company", passwords_file=str(secrets_file))
    assert oct(secrets_file.stat().st_mode)[-3:] == "600"
    assert len(secrets_file.read_text().splitlines()) == User.objects.count()
    organization = Organization.objects.get()
    assert (organization.name, organization.legal_name) == (
        "ZOJE",
        "ZOJE Sewing Machine Co., Ltd.",
    )
    assert (organization.country, organization.base_currency) == ("BD", "BDT")
    assert organization.timezone == "Asia/Dhaka" and organization.language == "en"
    assert set(organization.weekly_off_days) == {"friday", "saturday"}
    assert {b.code: (b.name, b.city, b.country) for b in Branch.objects.all()} == {
        "CN": ("China Head Office", "Taizhou", "CN"),
        "DHK": ("Dhaka Office", "Dhaka", "BD"),
        "CTG": ("Chittagong Sales Office", "Chattogram", "BD"),
    }
    assert set(Department.objects.exclude(name="Management").values_list("name", flat=True)) == {
        "Sales",
        "Technical Service",
        "Spare Parts & Warehouse",
        "Finance & Accounts",
        "HR & Admin",
        "IT",
    }
    assert all(
        d.parent is not None and d.parent.name == "Management"
        for d in Department.objects.exclude(name="Management")
    )
    assert 33 <= Employee.objects.count() <= 36
    chairman = Employee.objects.get(job_title="Chairman")
    assert chairman.manager is None
    md = Employee.objects.get(job_title="Managing Director")
    assert md.manager == chairman
    assert Branch.objects.get(code="CN").head == md
    country = Employee.objects.get(job_title="Country Manager Bangladesh")
    assert country.manager == md and Branch.objects.get(code="DHK").head == country
    ctg = Branch.objects.get(code="CTG")
    assert ctg.head is not None and ctg.head.manager == country
    assert ctg.head.department is not None and ctg.head.department.name == "Sales"
    # Chittagong is sales only; the Dhaka staff report, through the tree, to the country manager.
    assert set(Employee.objects.filter(branch=ctg).values_list("department__name", flat=True)) == {
        "Sales"
    }
    head_of_sales = Employee.objects.get(job_title="Head of Sales Bangladesh")
    assert head_of_sales.dotted_line_manager == Employee.objects.get(
        job_title="International Sales Director"
    )
    for e in Employee.objects.filter(branch=ctg).filter(job_title="Sales Executive"):
        assert e.dotted_line_manager == head_of_sales
    finance_manager = Employee.objects.get(job_title="Finance Manager")
    assert finance_manager.dotted_line_manager == Employee.objects.get(
        job_title="Finance Controller"
    )
    everyone = list(Employee.objects.all())

    def sees(email: str) -> int:
        scope = resolve(User.objects.get(email=email), "people.employee.view")
        return sum(1 for e in everyone if scope.contains_employee(e))

    assert sees("ctg.manager@zoje.test") == Employee.objects.filter(branch=ctg).count()
    assert sees("ctg.sales@zoje.test") == 1
    assert sees("md@zoje.test") == len(everyone)
    assert sees("shamsul@zoje.test") == len(everyone)
    assert not User.objects.get(email="admin@zoje.test").employee_id
    assert not User.objects.get(email="shamsul@zoje.test").employee_id
    with pytest.raises(Exception, match="already has data"):
        call_command("seed_demo_company", passwords_file=str(tmp_path / "again.txt"))


def test_shamsul_is_the_owner_and_the_chairman_is_someone_else(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    shamsul = User.objects.get(email="shamsul@zoje.test")
    assert shamsul.display_name == "Shamsul"
    assert holds_owner(shamsul)
    assert [r.role.name for r in shamsul.role_assignments.select_related("role")] == ["Owner"]
    assert not holds_owner(User.objects.get(email="chairman@zoje.test"))
    assert not holds_owner(User.objects.get(email="admin@zoje.test"))
    chairman_user = User.objects.get(email="chairman@zoje.test")
    assert chairman_user.employee is not None and chairman_user.employee.full_name != "Shamsul"
    assert {u.email for u in User.objects.all()} >= {f"{local}@zoje.test" for local, *_ in ACCOUNTS}


def test_the_demo_company_can_test_escalation_and_leave_notices(tmp_path: Path) -> None:
    import datetime as dt

    from orgflow.modules.approvals import services as engine
    from orgflow.modules.approvals.models import ApprovalRequest, ApprovalWorkflow
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.leave import services as leave
    from orgflow.modules.leave.models import LeaveType
    from orgflow.modules.modules import services as module_services

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    lead = Employee.objects.get(job_title="Senior Service Engineer")
    assert not User.objects.filter(employee=lead).exists()  # no account on purpose
    ripon = User.objects.get(email="service.engineer@zoje.test")
    assert ripon.employee is not None and ripon.employee.manager == lead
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
    assert step.approver is not None and step.approver.email == "service.manager@zoje.test"
    assert step.escalated_from_id == lead.pk
    chairman = User.objects.get(email="chairman@zoje.test")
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
    assert {g.branch.code for g in BranchGeofence.objects.select_related("branch")} == {
        "DHK",
        "CTG",
    }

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
