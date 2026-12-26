"""Permission audit 2026-12-26: F4 (rights that open personal data are Owner-only to give), F9
(the shipped levels hold what each role needs) and the leave slips of F13."""

import pytest

from orgflow.modules.accounts import templates
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.leave import policies as leave_policies
from orgflow.modules.messaging import policies as messaging_policies
from orgflow.modules.modules import interface as registry
from orgflow.modules.modules import services as module_services
from tests.authz_world import give, make_role
from tests.leave_world import LeaveWorld, V, day

pytestmark = pytest.mark.django_db
VIEW = ("leave.application.view", "organization")
DETAIL = ("leave.application.view_detail", "organization")


def specs() -> dict[str, registry.PermissionSpec]:
    return {p.code: p for m in registry.current().registry for p in m.permissions}


def test_the_rights_that_open_personal_data_are_sensitive() -> None:
    known = specs()
    for code in (
        "performance.review.view_all",
        "recruitment.hiring.manage",
        "hr.note.manage",
        "hr.document.manage",
        "leave.application.view_detail",
    ):
        assert known[code].sensitive, f"{code} must be Owner-only to give"


def test_every_right_is_held_by_a_shipped_level_or_is_for_the_installation_itself() -> None:
    held = {code for t in templates.TEMPLATES for code, _ in t.grants}
    left = {c for c in specs() if c not in held} - set(ADMINISTRATOR_BASELINE)
    assert left == {"accounts.role.grant_sensitive"}, "a right nobody can hold through a level"


def test_the_pay_approver_and_sales_setup_levels_exist() -> None:
    by = {t.key: t for t in templates.TEMPLATES}
    assert {"payroll.salary.approve", "payroll.salary.view"} <= {
        c for c, _ in by["payroll_approver"].grants
    }
    assert {"sales.item.manage", "sales.tax.manage", "sales.settings.manage"} <= {
        c for c, _ in by["sales_setup"].grants
    }
    known = specs()
    assert any(known[c].sensitive for c, _ in by["payroll_approver"].grants)  # Owner-only to give
    assert not any(known[c].sensitive for c, _ in by["sales_setup"].grants)


def test_a_new_installations_employee_level_can_start_a_direct_message(lw: LeaveWorld) -> None:
    module_services.set_module("messaging", True, actor=SYSTEM_ACTOR)
    employee = next(t for t in templates.TEMPLATES if t.key == "employee")
    role = make_role("Employee", *templates.grants_of(employee, specs()))
    give(lw.w.users["dina"], role)
    give(lw.w.users["bob"], role)
    assert messaging_policies.can_message(lw.user("dina"), lw.user("bob"))
    # The finder shows no employee record: the same account cannot read the directory.
    from orgflow.modules.accounts.authorization import resolve

    assert resolve(lw.user("dina"), "people.employee.view").all is False


# --- F4: the reason and documents of leave -----------------------------------------------------


def apply_with_reason(lw: LeaveWorld) -> str:
    lw.grant("dina", ("leave.application.apply", "own"))
    response = lw.client("dina").post(
        f"{V}leave/me/applications",
        {
            "leave_type_id": str(lw.annual.pk),
            "start_date": day(0),
            "end_date": day(0),
            "reason": "Surgery next week",
        },
        format="json",
    )
    assert response.status_code == 201, response.content
    return str(response.json()["id"])


def test_a_viewer_sees_that_someone_is_away_but_not_why(lw: LeaveWorld) -> None:
    apply_with_reason(lw)
    lw.grant("bob", VIEW)
    listed = lw.client("bob").get(f"{V}leave/applications").json()["results"]
    assert len(listed) == 1 and listed[0]["reason"] == "" and listed[0]["attachments"] == []
    lw.grant("bob", DETAIL)
    shown = lw.client("bob").get(f"{V}leave/applications").json()["results"][0]
    assert shown["reason"] == "Surgery next week"


def test_the_person_and_the_manager_asked_to_approve_still_see_the_reason(
    lw: LeaveWorld,
) -> None:
    application_id = apply_with_reason(lw)
    mine = lw.client("dina").get(f"{V}leave/me/applications").json()["results"][0]
    assert mine["reason"] == "Surgery next week"
    lw.grant("carol", VIEW)  # Carol is Dina's line manager: asked to approve
    seen = lw.client("carol").get(f"{V}leave/applications/{application_id}").json()
    assert seen["reason"] == "Surgery next week"
    lw.grant("fay", VIEW)
    stranger = lw.client("fay").get(f"{V}leave/applications/{application_id}").json()
    assert stranger["reason"] == ""


def test_a_manager_who_may_see_a_report_cannot_attach_a_file_to_it(lw: LeaveWorld) -> None:
    application_id = apply_with_reason(lw)
    from orgflow.modules.leave.models import LeaveApplication

    application = LeaveApplication.objects.get(pk=application_id)
    carol = lw.user("carol")
    lw.grant("carol", ("leave.application.view", "reports"))
    assert not leave_policies.can_attach_to(carol, "leave.application", application_id)
    assert leave_policies.can_attach_to(lw.user("dina"), "leave.application", application_id)
    # Reading an attachment follows the same rule as the reason.
    lw.grant("bob", VIEW)
    assert not leave_policies.can_read_attachment(
        lw.user("bob"), "leave.application", application_id
    )
    assert leave_policies.can_read_attachment(carol, "leave.application", application_id)
    _ = application


def test_a_change_of_the_reporting_line_is_a_security_audit_entry(lw: LeaveWorld) -> None:
    from orgflow.modules.audit.models import AuditEntry
    from orgflow.modules.people import interface as people

    people.update_employee(lw.emp("dina"), {"manager_id": str(lw.emp("alice"))}, actor=SYSTEM_ACTOR)
    entry = AuditEntry.objects.filter(action="employee.update", entity_id=str(lw.emp("dina")))
    assert entry.get().severity == "security"
    people.update_employee(lw.emp("dina"), {"job_title": "Lead"}, actor=SYSTEM_ACTOR)
    assert sorted(entry.values_list("severity", flat=True)) == ["info", "security"]


# --- F8: approval authority follows the reporting line ------------------------------------------


def test_the_approve_rights_say_that_the_reporting_line_needs_none() -> None:
    known = specs()
    approve = [c for c in known if c.endswith(".approve") and c != "payroll.salary.approve"]
    assert len(approve) >= 6
    for code in approve:
        assert "reporting line" in known[code].description, code


def test_a_line_manager_without_the_approve_right_decides_a_reports_leave(lw: LeaveWorld) -> None:
    from orgflow.modules.approvals import services as engine
    from orgflow.modules.approvals.models import ApprovalRequest

    application = lw.apply("dina", 0)
    request = ApprovalRequest.objects.get(pk=application.approval_request_id)
    done = engine.decide(request.pk, lw.user("carol"), "approved")  # Carol holds no leave right
    assert done.status == "approved"
