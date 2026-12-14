"""PO decision 2026-12-14: escalation past people without an account (BR-61), superiors who may
decide (BR-61), and leave notices for top management (BR-64).

World: Alice (top, no manager) manages Carol, who manages Dina. Bob (HR) has no manager.
"""

from typing import Any

import pytest

from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid
from orgflow.modules.accounts import interface as accounts
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest, ApprovalStep
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave import services as leave
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.leave_world import LeaveWorld, V, day
from tests.test_approvals import APPROVE, approvers, notified, request_of, set_levels, steps

pytestmark = pytest.mark.django_db
WORKFLOW = f"{V}approvals/workflows/leave.application"


def add_person(lw: LeaveWorld, name: str, manager: str, *, account: bool = True) -> Any:
    employee = people.create_employee(
        {
            "employee_code": f"X-{name}",
            "first_name": name.title(),
            "department_id": lw.w.departments["Mobile"].pk,
            "branch_id": lw.w.branches["HQ"].pk,
            "manager_id": lw.w.employees[manager].pk,
        }
    )
    lw.w.employees[name] = employee
    if account:
        lw.w.users[name] = User.objects.create(
            email=f"{name}@example.invalid",
            password=hash_password("x" * 20),
            employee=employee,
        )
    return employee


def deactivate(lw: LeaveWorld, *names: str, run: Any) -> None:
    with run(execute=True):
        for name in names:
            accounts.deactivate_user(lw.w.users[name].pk)


# --- 1. escalation -----------------------------------------------------------------------------


def test_a_manager_without_an_account_hands_the_request_to_the_next_superior(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("dina", 0))
    assert request.status == "pending" and approvers(request, 1) == {"alice"}
    step = steps(request, 1)[0]
    assert step.escalated_from_id == lw.emp("carol") and step.escalation_reason == "no_account"
    assert step.decided_as == "approver"
    opened = AuditEntry.objects.get(action="approval.level_open", entity_id=str(request.pk))
    assert opened.context["escalation_reason"] == "no_account"


def test_a_request_is_not_escalated_when_the_approver_has_an_account(lw: LeaveWorld) -> None:
    step = steps(request_of(lw.apply("dina", 0)), 1)[0]
    assert step.escalated_from_id is None and step.escalation_reason == ""


def test_escalation_skips_two_people_without_accounts(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    add_person(lw, "erin", "dina")  # Alice > Carol > Dina > Erin
    deactivate(lw, "carol", "dina", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("erin", 0))
    assert approvers(request, 1) == {"alice"}
    # The step records the person the rule first pointed at: Erin's line manager.
    assert steps(request, 1)[0].escalated_from_id == lw.emp("dina")


def test_the_department_head_rule_escalates_too(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    from orgflow.modules.organization import interface as org

    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["carol"].pk})
    set_levels({"approver_rule": "department_head"})
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("dina", 0))
    assert approvers(request, 1) == {"alice"}
    assert steps(request, 1)[0].escalated_from_id == lw.emp("carol")


def test_nobody_found_blocks_the_request(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    deactivate(lw, "carol", "alice", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked" and steps(request) == []
    assert notified(lw.user("dan"), "approval.blocked") == 1


def test_a_deactivated_approver_goes_up_the_line_not_to_the_requester(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = request_of(lw.apply("carol", 0))  # Alice is Carol's only approver
    deactivate(lw, "alice", run=django_capture_on_commit_callbacks)
    request.refresh_from_db()
    assert request.status == "blocked"  # nobody above Alice
    skipped = steps(request, 1)[0]
    assert skipped.decision == "skipped"


def test_deactivating_an_escalated_approver_escalates_again(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    add_person(lw, "erin", "dina")
    deactivate(lw, "dina", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("erin", 0))
    assert approvers(request, 1) == {"carol"}
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    request.refresh_from_db()
    assert request.status == "pending"
    open_steps = [s for s in steps(request, 1) if s.decision is None]
    assert {s.approver.email.split("@")[0] for s in open_steps if s.approver} == {"alice"}
    assert open_steps[0].escalated_from_id == lw.emp("dina")


def test_saving_the_workflow_retries_blocked_requests_with_escalation(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    deactivate(lw, "carol", "alice", run=django_capture_on_commit_callbacks)
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked"
    accounts.reactivate_user(lw.w.users["alice"].pk)
    engine.put_workflow(
        "leave.application", {"levels": [{"approver_rule": "line_manager"}]}, actor=SYSTEM_ACTOR
    )
    request.refresh_from_db()
    assert request.status == "pending" and approvers(request, 1) == {"alice"}
    assert steps(request, 1)[0].escalated_from_id == lw.emp("carol")


# --- 2. superiors ------------------------------------------------------------------------------


def team(lw: LeaveWorld, name: str) -> dict[str, Any]:
    response = lw.client(name).get(f"{V}approvals/inbox?scope=team")
    assert response.status_code == 200, response.content
    return dict(response.json())


def test_the_team_inbox_lists_only_requests_from_below_that_are_not_assigned_to_me(
    lw: LeaveWorld,
) -> None:
    lw.apply("dina", 0)  # asks Carol; Alice is two levels above
    lw.apply("carol", 7)  # asks Alice
    alice, carol = team(lw, "alice"), team(lw, "carol")
    assert [r["requester"]["name"] for r in alice["results"]] == ["Dina"]
    assert alice["results"][0]["requested_by"]["name"] == "Dina"
    assert alice["team_count"] == 1 and alice["count"] == 1
    assert carol["count"] == 0  # Dina's request is assigned to Carol, Carol's own is above her
    assert team(lw, "dina")["count"] == 0  # nobody is below Dina
    assert team(lw, "bob")["count"] == 0  # a peer sees nothing
    assigned = lw.client("alice").get(f"{V}approvals/inbox").json()
    assert [r["requester"]["name"] for r in assigned["results"]] == ["Carol"]
    assert assigned["team_count"] == 1  # the assigned list carries the team count


def test_the_team_inbox_follows_the_consumer_gate(lw: LeaveWorld) -> None:
    lw.apply("dina", 0)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert team(lw, "alice")["count"] == 0


def test_the_team_inbox_rejects_an_unknown_scope(lw: LeaveWorld) -> None:
    assert lw.client("alice").get(f"{V}approvals/inbox?scope=all").status_code == 400


def test_a_superior_two_levels_up_decides_and_the_assigned_approver_sees_it_closed(
    lw: LeaveWorld,
) -> None:
    app = lw.apply("dina", 0, 1)
    request = request_of(app)
    engine.decide(request.pk, lw.user("alice"), "approved", "Go ahead", 1)
    request.refresh_from_db()
    assert request.status == "approved"
    decided = request.steps.get(approver=lw.w.users["alice"])
    assert decided.decided_as == "superior" and decided.decision == "approved"
    assert request.steps.get(approver=lw.w.users["carol"]).decided_as == "approver"
    assert LeaveApplication.objects.get(pk=app.pk).status == "approved"
    entry = AuditEntry.objects.get(action="approval.approve", entity_id=str(request.pk))
    assert entry.actor_user_id == lw.w.users["alice"].pk and entry.context["as"] == "superior"
    assert notified(lw.user("dina"), "approval.approved") == 1
    # Carol was asked too: her item is closed now, she cannot decide it any more.
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("carol"), "approved")
    detail = engine.detail(engine.request_for(lw.user("carol"), request.pk), lw.user("carol"))
    carol_step = next(s for s in detail["steps"] if s["approver"]["name"] == "Carol")
    assert carol_step["closed"] and not detail["can_decide"]
    inbox = lw.client("carol").get(f"{V}approvals/inbox").json()
    assert inbox["count"] == 0


def test_a_superior_may_reject_too(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    request = request_of(app)
    engine.decide(request.pk, lw.user("alice"), "rejected", "Not this week", 1)
    request.refresh_from_db()
    assert request.status == "rejected"
    assert LeaveApplication.objects.get(pk=app.pk).status == "rejected"
    assert notified(lw.user("dina"), "approval.rejected") == 1


def test_a_superior_decides_only_the_current_level_of_a_multi_level_request(
    lw: LeaveWorld,
) -> None:
    role = make_role("Second approvers", APPROVE)
    give(lw.w.users["bob"], role)
    set_levels(
        {"approver_rule": "line_manager"}, {"approver_rule": "role", "rule_param": str(role.pk)}
    )
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "pending" and request.current_level == 2
    assert approvers(request, 2) == {"bob"}
    assert [s.level_order for s in steps(request) if s.decision] == [1]
    # Bob decides level 2.
    engine.decide(request.pk, lw.user("bob"), "approved")
    request.refresh_from_db()
    assert request.status == "approved"


def test_a_superior_does_not_decide_a_request_from_a_peer_or_a_superior(
    lw: LeaveWorld,
) -> None:
    carol_request = request_of(lw.apply("carol", 0))
    with pytest.raises(NotFound):
        engine.decide(carol_request.pk, lw.user("dina"), "approved")  # below, not above
    dina_request = request_of(lw.apply("dina", 7))
    with pytest.raises(NotFound):
        engine.decide(dina_request.pk, lw.user("bob"), "approved")  # a peer of Alice
    with pytest.raises(NotFound):
        engine.request_for(lw.user("bob"), dina_request.pk)


def test_nobody_decides_their_own_request_even_as_a_superior(lw: LeaveWorld) -> None:
    own = request_of(lw.apply("carol", 0))
    with pytest.raises(PermissionDenied):
        engine.decide(own.pk, lw.user("carol"), "approved")
    # Alice records Dina's leave for her: Alice submitted it, so she cannot decide it either.
    user = lw.user("alice")
    on_behalf = leave.apply(
        lw.emp("dina"),
        {
            "leave_type_id": str(lw.annual.pk),
            "start_date": day(14),
            "end_date": day(14),
        },
        user=user,
    )
    request = request_of(on_behalf)
    with pytest.raises(PermissionDenied):
        engine.decide(request.pk, lw.user("alice"), "approved")
    assert approvers(request, 1) == {"carol"}  # Carol decides, the requester excluded


def test_the_api_shows_a_superior_the_request_and_lets_them_decide(lw: LeaveWorld) -> None:
    lw.grant("carol", ("leave.balance.view", "own"))
    app = lw.apply("dina", 0)
    url = f"{V}approvals/requests/{app.approval_request_id}"
    alice = lw.client("alice")
    detail = alice.get(url).json()
    assert detail["can_decide"] and detail["decide_as"] == "superior"
    assert detail["requester"]["name"] == "Dina"
    fields = {f["key"]: f["value"] for f in detail["subject"]["fields"]}
    assert fields["employee"] == "Dina" and "balance" in fields  # the handler's approver rule
    carol_detail = lw.client("carol").get(url).json()
    assert carol_detail["decide_as"] == "approver"
    assert lw.client("bob").get(url).status_code == 404
    assert lw.client("bob").post(f"{url}/approve", {}, format="json").status_code == 404
    approved = alice.post(f"{url}/approve", {"comment": "ok", "level": 1}, format="json")
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    steps_ = approved.json()["steps"]
    assert {(s["approver"]["name"], s["decided_as"]) for s in steps_} == {
        ("Carol", "approver"),
        ("Alice", "superior"),
    }
    # Seeing the request is not seeing the employee.
    assert alice.get(f"{V}employees/{lw.w.employees['dina'].pk}").status_code in (403, 404)


def test_the_detail_names_the_escalation(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    app = lw.apply("dina", 0)
    detail = lw.client("alice").get(f"{V}approvals/requests/{app.approval_request_id}").json()
    step = detail["steps"][0]
    assert step["escalated_from"]["name"] == "Carol" and step["escalation_reason"] == "no_account"
    assert detail["decide_as"] == "approver"


def test_a_superior_can_decide_a_blocked_request(lw: LeaveWorld) -> None:
    nobody = make_role("Nobody approves", APPROVE)
    set_levels({"approver_rule": "role", "rule_param": str(nobody.pk)})
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked"
    assert team(lw, "alice")["count"] == 1
    engine.decide(request.pk, lw.user("carol"), "approved", "", 1)  # Carol is Dina's superior too
    request.refresh_from_db()
    assert request.status == "approved"


def test_a_superior_comment_is_allowed(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    response = lw.client("alice").post(
        f"{V}approvals/requests/{app.approval_request_id}/comments",
        {"body": "Please check the cover."},
        format="json",
    )
    assert response.status_code == 200
    assert notified(lw.user("dina"), "approval.comment") == 1


# --- 3. notices --------------------------------------------------------------------------------


def test_leave_of_a_person_without_a_line_manager_is_a_notice(lw: LeaveWorld) -> None:
    lw.grant("bob", ("leave.application.manage", "organization"))
    app = lw.apply("alice", 0, 1)
    request = request_of(app)
    assert request.status == "approved" and request.is_notice and request.decided_at
    only = steps(request)
    assert len(only) == 1 and only[0].approver is None and only[0].decided_as == "notice"
    assert LeaveApplication.objects.get(pk=app.pk).status == "approved"
    assert leave.balance(lw.emp("alice"), lw.annual.pk, 2031) == 16  # booked at once
    assert AuditEntry.objects.filter(
        action="approval_request.notice", entity_id=str(request.pk)
    ).exists()
    # HR (leave.application.manage reaching Alice) is told; Alice is not told about herself.
    told = Notification.objects.get(recipient=lw.w.users["bob"], kind="leave.notice")
    assert told.title == "Alice will be on leave" and told.link == f"/leave/applications/{app.pk}"
    assert not Notification.objects.filter(recipient=lw.w.users["alice"], kind="leave.notice")
    assert notified(lw.user("alice"), "approval.notice") == 1
    assert not Notification.objects.filter(kind="approval.requested").exists()


def test_leave_of_a_management_role_holder_is_a_notice_and_the_manager_is_told(
    lw: LeaveWorld,
) -> None:
    management = make_role("Management")
    give(lw.w.users["carol"], management)
    engine.put_workflow(
        "leave.application",
        {
            "levels": [{"approver_rule": "line_manager"}],
            "notice_only_role_ids": [str(management.pk)],
        },
        actor=SYSTEM_ACTOR,
    )
    notice = request_of(lw.apply("carol", 0))
    assert notice.status == "approved" and notice.is_notice
    assert notified(lw.user("alice"), "leave.notice") == 1  # the line manager
    asked = request_of(lw.apply("dina", 7))  # not a holder: asks as before
    assert asked.status == "pending" and not asked.is_notice


def test_a_notice_for_someone_with_a_manager_but_no_notice_role_still_asks(
    lw: LeaveWorld,
) -> None:
    assert request_of(lw.apply("carol", 0)).status == "pending"


def test_a_cancelled_notice_does_not_fail_on_the_missing_approver(lw: LeaveWorld) -> None:
    app = lw.apply("alice", 14)
    leave.cancel(app.pk, user=lw.user("alice"), as_owner=True, as_manager=False)
    assert LeaveApplication.objects.get(pk=app.pk).status == "cancelled"


def test_the_workflow_api_edits_the_notice_roles(lw: LeaveWorld) -> None:
    admin = lw.client("dan")
    management = make_role("Management")
    levels = [{"approver_rule": "line_manager"}]
    saved = admin.put(
        WORKFLOW,
        {"levels": levels, "notice_only_role_ids": [str(management.pk), str(management.pk)]},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    assert saved.json()["notice_only_role_ids"] == [str(management.pk)]
    assert saved.json()["notice_only_roles"] == [
        {"id": str(management.pk), "name": "Management", "holders": 0}
    ]
    assert admin.get(WORKFLOW).json()["notice_only_role_ids"] == [str(management.pk)]
    entry = AuditEntry.objects.filter(action="approval_workflow.update").latest("at")
    assert str(management.pk) in str(entry.changes)
    # Leaving the field out keeps it; an empty list clears it.
    assert admin.put(WORKFLOW, {"levels": levels}, format="json").json()["notice_only_role_ids"]
    cleared = admin.put(WORKFLOW, {"levels": levels, "notice_only_role_ids": []}, format="json")
    assert cleared.json()["notice_only_role_ids"] == []


def test_the_administrator_access_level_cannot_be_a_notice_role(lw: LeaveWorld) -> None:
    from orgflow.modules.accounts.authorization import administrator_role

    admin = lw.client("dan")
    levels = [{"approver_rule": "line_manager"}]
    refused = admin.put(
        WORKFLOW,
        {"levels": levels, "notice_only_role_ids": [str(administrator_role().pk)]},
        format="json",
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "ADMINISTRATOR_ROLE"
    unknown = admin.put(
        WORKFLOW,
        {"levels": levels, "notice_only_role_ids": ["00000000-0000-0000-0000-000000000000"]},
        format="json",
    )
    assert unknown.status_code == 400
    assert (
        admin.put(
            WORKFLOW, {"levels": levels, "notice_only_role_ids": "x"}, format="json"
        ).status_code
        == 400
    )


def test_the_leave_api_marks_notices_and_previews_them(lw: LeaveWorld) -> None:
    lw.grant("alice", ("leave.application.apply", "own"))
    lw.grant("dina", ("leave.application.apply", "own"))
    data = {"leave_type_id": str(lw.annual.pk), "start_date": day(0), "end_date": day(0)}
    alice, dina = lw.client("alice"), lw.client("dina")
    assert alice.post(f"{V}leave/me/applications/preview", data, format="json").json()[
        "notice_only"
    ]
    assert not dina.post(f"{V}leave/me/applications/preview", data, format="json").json()[
        "notice_only"
    ]
    created = alice.post(f"{V}leave/me/applications", data, format="json").json()
    assert created["is_notice"] and created["status"] == "approved"
    assert not dina.post(f"{V}leave/me/applications", data, format="json").json()["is_notice"]
    listing = alice.get(f"{V}leave/me/applications").json()["results"]
    assert listing[0]["is_notice"] is True


def test_approval_summaries_flag_notices(lw: LeaveWorld) -> None:
    lw.apply("alice", 0)
    history = lw.client("alice").get(f"{V}approvals/history").json()["results"]
    assert history[0]["is_notice"] is True and history[0]["status"] == "approved"
    detail = lw.client("alice").get(f"{V}approvals/requests/{history[0]['id']}").json()
    assert detail["is_notice"] and detail["steps"][0]["approver"] is None
    assert detail["steps"][0]["decided_as"] == "notice"


def test_a_notice_leaves_no_open_step(lw: LeaveWorld) -> None:
    lw.apply("alice", 0)
    assert not ApprovalStep.objects.filter(decision__isnull=True).exists()
    assert ApprovalRequest.objects.filter(status="pending").count() == 0


# --- authorization of the changed routes -------------------------------------------------------


def test_the_team_inbox_needs_a_sign_in_and_an_employee_to_have_a_team(lw: LeaveWorld) -> None:
    from rest_framework.test import APIClient

    anonymous = APIClient().get(f"{V}approvals/inbox?scope=team")
    assert anonymous.status_code == 401
    # The Administrator account is not linked to an employee: it has no team.
    assert team(lw, "dan")["count"] == 0
    # Writing the workflow still needs approvals.workflow.manage.
    assert lw.client("carol").put(WORKFLOW, {"levels": []}, format="json").status_code == 403


def test_cancelling_a_notice_tells_the_people_who_were_told_of_it(lw: LeaveWorld) -> None:
    lw.grant("bob", ("leave.application.manage", "organization"))
    app = lw.apply("alice", 14)  # no line manager: a notice
    assert Notification.objects.filter(kind="leave.notice", recipient=lw.user("bob")).exists()
    leave.cancel(app.pk, user=lw.user("alice"), as_owner=True, as_manager=False)
    told = Notification.objects.filter(kind="leave.cancelled", recipient=lw.user("bob"))
    assert told.exists() and "Alice" in told.get().title


def test_nobody_changes_their_own_reporting_line(lw: LeaveWorld) -> None:
    """With no manager your leave is only a notice, so clearing your own manager is refused."""
    dina = lw.user("dina")
    lw.grant("dina", ("people.employee.update", "organization"), ("people.employee.view", "own"))
    url = f"{V}employees/{dina.employee_id}"
    refused = lw.client("dina").patch(url, {"manager_id": None}, format="json")
    assert refused.status_code == 403
    assert AuditEntry.objects.filter(
        action="employee.update", context__reason="own_reporting_line"
    ).exists()
    assert lw.client("dina").patch(url, {"job_title": "Engineer"}, format="json").status_code == 200
    lw.grant(
        "bob", ("people.employee.update", "organization"), ("people.employee.view", "organization")
    )
    assert lw.client("bob").patch(url, {"manager_id": None}, format="json").status_code == 200
