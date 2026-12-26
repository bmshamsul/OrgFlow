"""Permission audit 2026-12-26, F1 (a leaver keeps a working account) and F6 (an open approval step
survives the loss of the approver's role)."""

from typing import Any

import pytest

from orgflow.common.errors import NotFound
from orgflow.modules.accounts import interface as accounts
from orgflow.modules.accounts import roles, sessions
from orgflow.modules.accounts.authorization import forget
from orgflow.modules.accounts.models import AuthSession, User, UserRole
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalStep
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.people import interface as people
from tests.authz_world import add_owner, give, make_role
from tests.leave_world import LeaveWorld
from tests.test_approvals import request_of, set_levels, steps

pytestmark = pytest.mark.django_db
VIEW = ("people.employee.view", "organization")


def leave_employment(lw: LeaveWorld, name: str, run: Any, **kwargs: Any) -> None:
    with run(execute=True):
        people.deactivate_employee(
            lw.emp(name), replacement_manager_id=kwargs.pop("replacement", None), **kwargs
        )


def test_ending_an_employee_switches_the_account_off_and_revokes_sessions(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    lw.grant("bob", VIEW)
    sessions.start_token_family(lw.user("bob"))
    assert lw.w.scope("bob", VIEW[0]).all
    leave_employment(lw, "bob", django_capture_on_commit_callbacks)
    bob = lw.user("bob")
    assert not bob.is_active
    assert not AuthSession.objects.filter(user=bob, revoked_at__isnull=True).exists()
    assert not lw.w.scope("bob", VIEW[0]).all
    assert AuditEntry.objects.filter(action="user.deactivate", entity_id=str(bob.pk)).exists()


def test_an_account_kept_for_offboarding_holds_no_rights_through_its_levels(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    lw.grant("bob", VIEW)
    leave_employment(lw, "bob", django_capture_on_commit_callbacks, keep_account=True)
    assert lw.user("bob").is_active  # the exit switches it off the day after
    assert lw.w.scope("bob", VIEW[0]).empty
    role_id = UserRole.objects.get(user=lw.user("bob")).role_id
    assert not accounts.holders_reaching(role_id, VIEW[0], None)


def test_a_leaver_who_is_the_last_owner_is_kept_and_the_refusal_is_audited(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    owner = add_owner()
    User.objects.filter(pk=lw.w.users["bob"].pk).update(employee=None)
    owner.employee = lw.w.employees["bob"]
    owner.save()
    leave_employment(lw, "bob", django_capture_on_commit_callbacks)
    owner.refresh_from_db()
    assert owner.is_active
    assert AuditEntry.objects.filter(action="user.deactivate_refused", severity="security").exists()
    assert accounts.resolve(accounts.User.objects.get(pk=owner.pk), "people.employee.view").all


def test_open_steps_of_a_leaver_move_up_the_line(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = request_of(lw.apply("dina", 0))  # Carol decides
    leave_employment(lw, "carol", django_capture_on_commit_callbacks, replacement=lw.emp("alice"))
    request.refresh_from_db()
    open_steps = [s for s in steps(request) if s.decision is None]
    assert open_steps and {s.approver.email for s in open_steps if s.approver} == {
        "alice@example.invalid"
    }


# --- F6: the right is gone, the step is gone ----------------------------------------------------


def role_levels(role_id: Any) -> None:
    set_levels({"approver_rule": "role", "rule_param": str(role_id)})


def test_a_removed_role_assignment_takes_the_open_step_away(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    role = make_role("Leave approvers", ("leave.application.approve", "organization"))
    assignment = give(lw.w.users["bob"], role)
    role_levels(role.pk)
    request = request_of(lw.apply("dina", 0))
    assert {s.approver.email for s in steps(request) if s.approver} == {"bob@example.invalid"}
    with django_capture_on_commit_callbacks(execute=True):
        roles.remove_assignment(assignment.pk, actor=lw.user("dan"))
    request.refresh_from_db()
    assert request.status == "blocked"
    assert [s.decision for s in steps(request)] == ["skipped"]


def test_switching_a_role_off_takes_the_open_step_away(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    role = make_role("Leave approvers", ("leave.application.approve", "organization"))
    give(lw.w.users["bob"], role)
    role_levels(role.pk)
    request = request_of(lw.apply("dina", 0))
    with django_capture_on_commit_callbacks(execute=True):
        roles.set_role_active(role.pk, False, actor=add_owner())
    request.refresh_from_db()
    assert request.status == "blocked"


def test_a_step_is_refused_at_decision_time_when_the_right_is_gone(lw: LeaveWorld) -> None:
    role = make_role("Leave approvers", ("leave.application.approve", "organization"))
    assignment = give(lw.w.users["bob"], role)
    role_levels(role.pk)
    request = request_of(lw.apply("dina", 0))
    UserRole.objects.filter(pk=assignment.pk).delete()  # no event: the decision itself must check
    forget(lw.w.users["bob"])
    with pytest.raises(NotFound):
        engine.decide(request.pk, lw.user("bob"), "approved")
    assert ApprovalStep.objects.get(request=request).decision is None
