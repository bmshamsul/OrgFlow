"""The approval engine (BR-60 to BR-66) with Leave as the consuming module."""

import threading
from decimal import Decimal
from typing import Any

import pytest
from django.db import connections

from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid, ValidationFailed
from orgflow.modules.accounts import interface as accounts
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import (
    ApprovalComment,
    ApprovalRequest,
    ApprovalStep,
    HistoryError,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave import services as leave
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from tests.authz_world import give, make_role
from tests.leave_world import LeaveWorld

pytestmark = pytest.mark.django_db
SUBJECT = "leave.application"
APPROVE = ("leave.application.approve", "organization")


def set_levels(*levels: dict[str, Any]) -> None:
    engine.put_workflow(SUBJECT, {"levels": list(levels)}, actor=SYSTEM_ACTOR)


def steps(request: ApprovalRequest, level: int | None = None) -> list[ApprovalStep]:
    queryset = request.steps.all()
    return list(queryset if level is None else queryset.filter(level_order=level))


def approvers(request: ApprovalRequest, level: int) -> set[str]:
    return {s.approver.email.split("@")[0] for s in steps(request, level) if s.approver}


def request_of(app: Any) -> ApprovalRequest:
    return ApprovalRequest.objects.get(pk=app.approval_request_id)


def notified(user: Any, kind: str) -> int:
    return Notification.objects.filter(recipient_id=user.pk, kind=kind).count()


# --- default workflow --------------------------------------------------------------------------


def test_the_default_workflow_is_one_level_line_manager_created_on_first_use(
    lw: LeaveWorld,
) -> None:
    from orgflow.modules.approvals.models import ApprovalWorkflow

    assert not ApprovalWorkflow.objects.exists()
    body = engine.workflow_body(SUBJECT)
    assert body["is_default"] and [x["approver_rule"] for x in body["levels"]] == ["line_manager"]
    assert not ApprovalWorkflow.objects.exists()  # a read writes nothing
    app = lw.apply("dina", 0)
    workflow = ApprovalWorkflow.objects.get(subject_type=SUBJECT)
    assert [lv.approver_rule for lv in workflow.levels.all()] == ["line_manager"]
    assert approvers(request_of(app), 1) == {"carol"}
    assert AuditEntry.objects.filter(action="approval_workflow.create").count() == 1


# --- approver rules ----------------------------------------------------------------------------


def test_line_manager_rule_follows_the_requesters_manager(lw: LeaveWorld) -> None:
    assert approvers(request_of(lw.apply("dina", 0)), 1) == {"carol"}
    assert approvers(request_of(lw.apply("carol", 0)), 1) == {"alice"}


def test_department_head_rule(lw: LeaveWorld) -> None:
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["bob"].pk})
    set_levels({"approver_rule": "department_head"})
    assert approvers(request_of(lw.apply("dina", 0)), 1) == {"bob"}


def test_branch_head_rule(lw: LeaveWorld) -> None:
    org.update_branch(lw.w.branches["HQ"].pk, {"head_id": lw.w.employees["alice"].pk})
    set_levels({"approver_rule": "branch_head"})
    assert approvers(request_of(lw.apply("dina", 0)), 1) == {"alice"}


def test_user_rule(lw: LeaveWorld) -> None:
    lw.grant("bob", APPROVE)
    set_levels({"approver_rule": "user", "rule_param": str(lw.w.users["bob"].pk)})
    assert approvers(request_of(lw.apply("dina", 0)), 1) == {"bob"}


def test_role_rule_reaches_every_active_holder_and_any_one_may_decide(lw: LeaveWorld) -> None:
    role = make_role("Leave approvers", APPROVE)
    give(lw.w.users["alice"], role)
    give(lw.w.users["bob"], role)
    set_levels({"approver_rule": "role", "rule_param": str(role.pk)})
    request = request_of(lw.apply("dina", 0))
    assert approvers(request, 1) == {"alice", "bob"}
    engine.decide(request.pk, lw.user("bob"), "approved")
    request.refresh_from_db()
    assert request.status == "approved"
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("alice"), "approved")  # the other approver is too late


def test_unknown_rules_and_parameters_are_rejected(lw: LeaveWorld) -> None:
    for level in (
        {"approver_rule": "boss"},
        {"approver_rule": "user", "rule_param": "not-a-user"},
        {"approver_rule": "role", "rule_param": "00000000-0000-0000-0000-000000000000"},
    ):
        with pytest.raises(ValidationFailed):
            set_levels(level)
    with pytest.raises(ValidationFailed):
        engine.put_workflow(SUBJECT, {"levels": []}, actor=SYSTEM_ACTOR)
    with pytest.raises(ValidationFailed):
        engine.put_workflow(
            SUBJECT, {"levels": [{"approver_rule": "line_manager"}] * 6}, actor=SYSTEM_ACTOR
        )


# --- levels ------------------------------------------------------------------------------------


def test_multi_level_approval_moves_through_each_level_in_order(lw: LeaveWorld) -> None:
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["bob"].pk})
    set_levels({"approver_rule": "line_manager"}, {"approver_rule": "department_head"})
    app = lw.apply("dina", 0)
    request = request_of(app)
    assert request.current_level == 1 and approvers(request, 1) == {"carol"}
    assert steps(request, 2) == []  # the second level is opened only when the first approves
    with pytest.raises(NotFound):
        engine.decide(request.pk, lw.user("bob"), "approved")  # not involved yet
    engine.decide(request.pk, lw.user("carol"), "approved", "ok")
    request.refresh_from_db()
    assert request.status == "pending" and request.current_level == 2
    assert approvers(request, 2) == {"bob"}
    assert notified(lw.user("bob"), "approval.requested") == 1
    app.refresh_from_db()
    assert app.status == "pending"
    engine.decide(request.pk, lw.user("bob"), "approved")
    request.refresh_from_db()
    app.refresh_from_db()
    assert request.status == "approved" and request.decided_at and app.status == "approved"
    assert notified(lw.user("dina"), "approval.approved") == 1


def test_a_workflow_change_does_not_affect_requests_already_submitted(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    set_levels({"approver_rule": "line_manager"}, {"approver_rule": "department_head"})
    assert [x["order"] for x in request.workflow["levels"]] == [1]
    engine.decide(request.pk, lw.user("carol"), "approved")
    request.refresh_from_db()
    assert request.status == "approved"


def test_an_inactive_workflow_refuses_new_requests(lw: LeaveWorld) -> None:
    engine.put_workflow(
        SUBJECT,
        {"is_active": False, "levels": [{"approver_rule": "line_manager"}]},
        actor=SYSTEM_ACTOR,
    )
    with pytest.raises(StateInvalid):
        lw.apply("dina", 0)
    assert not ApprovalRequest.objects.exists()


# --- BR-63 to BR-66 ----------------------------------------------------------------------------


def test_the_requester_never_approves_their_own_request(lw: LeaveWorld) -> None:
    # Dina heads Mobile and asks to be approved by the head of her own department: nobody else can.
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["dina"].pk})
    set_levels({"approver_rule": "department_head"})
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked" and steps(request) == []
    with pytest.raises(PermissionDenied):
        engine.decide(request.pk, lw.user("dina"), "approved")


def test_a_requester_who_is_also_a_listed_approver_is_skipped(lw: LeaveWorld) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["dina"], role)
    give(lw.w.users["bob"], role)
    set_levels({"approver_rule": "role", "rule_param": str(role.pk)})
    request = request_of(lw.apply("dina", 0))
    assert approvers(request, 1) == {"bob"}


def test_a_level_without_approver_blocks_and_tells_the_administrators(lw: LeaveWorld) -> None:
    nobody = make_role("Nobody approves", APPROVE)  # an access level with no holders
    set_levels({"approver_rule": "role", "rule_param": str(nobody.pk)})
    app = lw.apply("dina", 0)
    request = request_of(app)
    assert request.status == "blocked" and steps(request) == []
    app.refresh_from_db()
    assert app.status == "pending"  # never auto-approved
    for admin in ("dan", "fay"):
        assert notified(lw.user(admin), "approval.blocked") == 1
    assert notified(lw.user("dina"), "approval.waiting") == 1
    assert AuditEntry.objects.filter(action="approval.block", entity_id=str(request.pk)).exists()
    # The notification to administrators names no person.
    text = Notification.objects.get(recipient=lw.user("dan"), kind="approval.blocked")
    assert "Dina" not in text.title + text.body


def test_a_blocked_request_can_be_withdrawn_and_returns_the_days(lw: LeaveWorld) -> None:
    nobody = make_role("Nobody approves", APPROVE)
    set_levels({"approver_rule": "role", "rule_param": str(nobody.pk)})
    app = lw.apply("dina", 0, 1)
    assert request_of(app).status == "blocked"
    leave.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    assert request_of(app).status == "cancelled"
    assert leave.balance(lw.emp("dina"), lw.annual.pk, 2031) == Decimal("18.00")


def test_rejection_ends_the_workflow_and_needs_a_comment(lw: LeaveWorld) -> None:
    set_levels({"approver_rule": "line_manager"}, {"approver_rule": "department_head"})
    request = request_of(lw.apply("dina", 0))
    with pytest.raises(ValidationFailed):
        engine.decide(request.pk, lw.user("carol"), "rejected", "  ")
    engine.decide(request.pk, lw.user("carol"), "rejected", "Not now")
    request.refresh_from_db()
    assert request.status == "rejected" and request.decided_at
    assert steps(request, 2) == []
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("carol"), "approved")
    assert notified(lw.user("dina"), "approval.rejected") == 1


def test_only_one_open_request_per_subject(lw: LeaveWorld) -> None:
    from orgflow.common.errors import Conflict

    app = lw.apply("dina", 0)
    with pytest.raises(Conflict):
        engine.submit(SUBJECT, app.pk, requested_by=lw.user("dina"))
    assert ApprovalRequest.objects.filter(subject_id=str(app.pk)).count() == 1


def test_resubmission_only_for_a_rejected_request(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    with pytest.raises(ValidationFailed):
        engine.submit(
            SUBJECT, app.pk, requested_by=lw.user("dina"), resubmission_of=app.approval_request_id
        )


def test_a_deactivated_approver_is_replaced_when_another_approver_exists(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["alice"], role)
    give(lw.w.users["bob"], role)
    set_levels({"approver_rule": "role", "rule_param": str(role.pk)})
    request = request_of(lw.apply("dina", 0))
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["bob"].pk)
    request.refresh_from_db()
    assert request.status == "pending"
    by_user = {s.approver.email.split("@")[0]: s for s in steps(request, 1) if s.approver}
    assert by_user["bob"].decision == "skipped" and by_user["alice"].decision is None
    engine.decide(request.pk, lw.user("alice"), "approved")
    assert AuditEntry.objects.filter(action="approval.reroute").exists()


def test_a_deactivated_only_approver_is_re_resolved_up_the_line_else_the_request_is_blocked(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = request_of(lw.apply("dina", 0))  # carol is the only approver
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["carol"].pk)
    request.refresh_from_db()
    # Carol's account is gone: the request goes to her superior, Alice (BR-61, BR-66).
    assert request.status == "pending" and approvers(request, 1) == {"carol", "alice"}
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["alice"].pk)
    request.refresh_from_db()
    assert request.status == "blocked"  # nobody is left above (BR-64)
    assert notified(lw.user("dan"), "approval.blocked") == 1


def test_a_deactivated_approver_hands_over_to_the_new_manager(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    from orgflow.modules.people import interface as people

    request = request_of(lw.apply("dina", 0))
    people.update_employee(lw.w.employees["dina"].pk, {"manager_id": lw.w.employees["bob"].pk})
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["carol"].pk)
    request.refresh_from_db()
    assert request.status == "pending" and approvers(request, 1) == {"carol", "bob"}


# --- history -----------------------------------------------------------------------------------


def test_decided_steps_and_comments_cannot_be_changed(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("carol"), "approved", "fine")
    step = steps(request)[0]
    step.comment = "edited"
    with pytest.raises(HistoryError):
        step.save()
    with pytest.raises(HistoryError):
        step.delete()
    comment = engine.add_comment(request.pk, lw.user("dina"), "Thanks")
    comment.body = "changed"
    with pytest.raises(HistoryError):
        comment.save()
    with pytest.raises(HistoryError):
        comment.delete()
    with pytest.raises(HistoryError):
        ApprovalComment.objects.all().update(body="x")
    with pytest.raises(HistoryError):
        ApprovalComment.objects.all().delete()


def test_the_runtime_role_cannot_delete_history(lw: LeaveWorld) -> None:
    from django.conf import settings
    from django.db import connection

    with connection.cursor() as cursor:
        for table, privilege, expected in (
            ("approvals_approvalrequest", "DELETE", False),
            ("approvals_approvalstep", "DELETE", False),
            ("approvals_approvalcomment", "UPDATE", False),
            ("approvals_approvalcomment", "DELETE", False),
            ("approvals_approvalcomment", "INSERT", True),
        ):
            cursor.execute(
                "SELECT has_table_privilege(%s, %s, %s)",
                [settings.ORGFLOW_DB_APP_ROLE, table, privilege],
            )
            assert cursor.fetchone() == (expected,), (table, privilege)


def test_comments_are_limited_to_people_who_may_see_the_request(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    engine.add_comment(request.pk, lw.user("carol"), "Question")
    assert notified(lw.user("dina"), "approval.comment") == 1
    with pytest.raises(NotFound):
        engine.add_comment(request.pk, lw.user("bob"), "I am nobody here")
    with pytest.raises(ValidationFailed):
        engine.add_comment(request.pk, lw.user("dina"), " ")


def test_every_transition_is_audited(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("carol"), "approved")
    actions = list(
        AuditEntry.objects.filter(entity_id=str(request.pk)).values_list("action", flat=True)
    )
    assert {"approval.submit", "approval.level_open", "approval.approve"} <= set(actions)
    decided = AuditEntry.objects.get(action="approval.approve", entity_id=str(request.pk))
    assert decided.actor_user_id == lw.w.users["carol"].pk


# --- concurrency -------------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_approvers_cannot_both_decide_the_same_level(lw: LeaveWorld) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["alice"], role)
    give(lw.w.users["bob"], role)
    set_levels({"approver_rule": "role", "rule_param": str(role.pk)})
    request = request_of(lw.apply("dina", 0))
    outcomes: list[str] = []
    barrier = threading.Barrier(2)

    def decide(name: str, decision: str) -> None:
        try:
            barrier.wait(timeout=10)
            engine.decide(request.pk, lw.user(name), decision, "because")
            outcomes.append("decided")
        except StateInvalid:
            outcomes.append("late")
        finally:
            connections.close_all()

    threads = [
        threading.Thread(target=decide, args=("alice", "approved")),
        threading.Thread(target=decide, args=("bob", "rejected")),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(outcomes) == ["decided", "late"]
    decided = [s for s in steps(request) if s.decision in ("approved", "rejected")]
    assert len(decided) == 1
    request.refresh_from_db()
    assert request.status in ("approved", "rejected")
    assert (
        Notification.objects.filter(
            recipient=lw.user("dina"), kind__in=["approval.approved", "approval.rejected"]
        ).count()
        == 1
    )


# --- consumer gate -----------------------------------------------------------------------------


def test_a_disabled_module_cannot_use_the_engine(lw: LeaveWorld) -> None:
    from orgflow.common.errors import ModuleDisabled

    request = request_of(lw.apply("dina", 0))
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        engine.decide(request.pk, lw.user("carol"), "approved")
    with pytest.raises(ModuleDisabled):
        engine.submit(SUBJECT, request.subject_id, requested_by=lw.user("dina"))
    assert not engine.inbox(lw.user("carol")).exists()  # hidden, not deleted
    assert not engine.history(lw.user("dina")).exists()
    assert engine.workflows_visible() == []
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    assert engine.inbox(lw.user("carol")).count() == 1


def test_inbox_lists_only_my_open_level(lw: LeaveWorld) -> None:
    set_levels({"approver_rule": "line_manager"}, {"approver_rule": "department_head"})
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["bob"].pk})
    request = request_of(lw.apply("dina", 0))
    assert engine.inbox(lw.user("carol")).count() == 1
    assert engine.inbox(lw.user("bob")).count() == 0  # level 2 is not open yet
    engine.decide(request.pk, lw.user("carol"), "approved")
    assert engine.inbox(lw.user("carol")).count() == 0
    assert engine.inbox(lw.user("bob")).count() == 1
    assert engine.history(lw.user("carol")).count() == 1  # decided
    assert engine.history(lw.user("dina")).count() == 1  # requested
    assert engine.history(lw.user("alice")).count() == 0


# --- who may configure ---------------------------------------------------------------------------


def test_workflow_management_is_a_reviewed_management_permission_and_no_leave_data_is() -> None:
    from orgflow.modules.accounts.baseline import (
        ADMINISTRATOR_BASELINE,
        MANAGEMENT_PERMISSIONS,
        ORGANIZATION_ONLY,
    )
    from orgflow.modules.modules.interface import current

    registry = current().registry
    spec = registry.permission("approvals.workflow.manage")[1]
    assert spec.category == "management" and not spec.sensitive
    assert "approvals.workflow.manage" in ADMINISTRATOR_BASELINE
    assert "approvals.workflow.manage" in MANAGEMENT_PERMISSIONS
    assert "approvals.workflow.manage" in ORGANIZATION_ONLY
    # Leave permissions are business data: never in the Administrator baseline.
    assert not [c for c in ADMINISTRATOR_BASELINE if c.startswith("leave.")]
    assert all(p.category == "business" for p in registry.get("leave").permissions)
