"""Review round on the superior/notice decision: one level per click (B1), one level per superior
(B2), open requests only (B3), notices opt-in per subject (S1), no self-exempting notice roles
(S2), bypassed approvers told (S3).

World: Alice (top) manages Carol, who manages Dina. Bob (HR) has no manager. Dan administers.
"""

import threading
from typing import Any

import pytest
from django.db import connections

from orgflow.common.errors import FeatureDisabled, NotFound, StateInvalid, ValidationFailed
from orgflow.modules.approvals import handlers
from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave import policies as leave_policies
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.notifications.models import Notification
from tests.authz_world import give, make_role
from tests.leave_world import LeaveWorld, V
from tests.test_approvals import APPROVE, approvers, notified, request_of, set_levels, steps
from tests.test_superiors import WORKFLOW, add_person, deactivate, team

pytestmark = pytest.mark.django_db


def two_levels(lw: LeaveWorld) -> None:
    role = make_role("Second approvers", APPROVE)
    give(lw.w.users["bob"], role)
    set_levels(
        {"approver_rule": "line_manager"}, {"approver_rule": "role", "rule_param": str(role.pk)}
    )


# --- B1: a decision lands on the level the person saw --------------------------------------------


def test_a_decision_for_a_level_that_moved_on_is_refused(lw: LeaveWorld) -> None:
    two_levels(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("carol"), "approved", "", 1)
    with pytest.raises(StateInvalid, match="moved on"):
        engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.current_level == 2 and request.status == "pending"
    assert approvers(request, 2) == {"bob"}


def test_stepping_in_as_a_superior_needs_the_level(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    with pytest.raises(ValidationFailed):
        engine.decide(request.pk, lw.user("alice"), "approved")
    # An assigned approver may omit it (their step names the level).
    engine.decide(request.pk, lw.user("carol"), "approved")


@pytest.mark.django_db(transaction=True)
def test_the_assigned_approver_and_a_superior_clicking_together_decide_one_level(
    lw: LeaveWorld,
) -> None:
    two_levels(lw)
    request = request_of(lw.apply("dina", 0))
    outcomes: list[str] = []
    barrier = threading.Barrier(2)

    def decide(name: str) -> None:
        try:
            barrier.wait(timeout=10)
            engine.decide(request.pk, lw.user(name), "approved", "", 1)
            outcomes.append("decided")
        except StateInvalid:
            outcomes.append("late")
        finally:
            connections.close_all()

    threads = [threading.Thread(target=decide, args=(n,)) for n in ("carol", "alice")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(outcomes) == ["decided", "late"]
    request.refresh_from_db()
    assert request.status == "pending" and request.current_level == 2
    assert approvers(request, 2) == {"bob"}
    assert [s.level_order for s in steps(request) if s.decision == "approved"] == [1]


# --- B2: one person does not click through every level -------------------------------------------


def test_a_superior_who_decided_a_level_does_not_decide_the_next(lw: LeaveWorld) -> None:
    two_levels(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.current_level == 2
    with pytest.raises(StateInvalid, match="earlier level"):
        engine.decide(request.pk, lw.user("alice"), "approved", "", 2)
    detail = engine.detail(engine.request_for(lw.user("alice"), request.pk), lw.user("alice"))
    assert not detail["can_decide"]  # still sees it: they decided level 1
    assert team(lw, "alice")["count"] == 0
    engine.decide(request.pk, lw.user("bob"), "approved", "", 2)
    request.refresh_from_db()
    assert request.status == "approved"


def test_an_approver_of_level_one_cannot_also_step_in_at_level_two(lw: LeaveWorld) -> None:
    two_levels(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("carol"), "approved", "", 1)
    detail = engine.detail(engine.request_for(lw.user("carol"), request.pk), lw.user("carol"))
    assert not detail["can_decide"]
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("carol"), "approved", "", 2)
    # Alice has decided nothing yet, so she may still step in at level 2.
    assert team(lw, "alice")["count"] == 1
    engine.decide(request.pk, lw.user("alice"), "approved", "", 2)
    request.refresh_from_db()
    assert request.status == "approved"


# --- B3: closed requests are not a superior's business -------------------------------------------


def test_a_superior_does_not_see_a_closed_request_they_did_not_decide(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    request = request_of(app)
    engine.decide(request.pk, lw.user("carol"), "approved")
    with pytest.raises(NotFound):
        engine.request_for(lw.user("alice"), request.pk)
    assert not engine.is_approver(lw.user("alice"), "leave.application", app.pk)
    assert not engine.is_participant(lw.user("alice"), "leave.application", app.pk)
    assert not leave_policies.can_read_attachment(
        lw.user("alice"), "leave.application", str(app.pk)
    )
    url = f"{V}approvals/requests/{request.pk}"
    assert lw.client("alice").get(url).status_code == 404
    assert (
        lw.client("alice").post(f"{url}/comments", {"body": "late"}, format="json").status_code
        == 404
    )
    # The approver and the one who decided keep access.
    assert lw.client("carol").get(url).status_code == 200


def test_a_superior_who_decided_keeps_access_to_the_closed_request(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    assert lw.client("alice").get(f"{V}approvals/requests/{request.pk}").status_code == 200


def test_a_superior_does_not_see_a_withdrawn_request(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    request = request_of(app)
    assert lw.client("alice").get(f"{V}approvals/requests/{request.pk}").status_code == 200
    from orgflow.modules.leave import services as leave

    leave.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    assert lw.client("alice").get(f"{V}approvals/requests/{request.pk}").status_code == 404


# --- S1: notices are opt-in per subject type ------------------------------------------------------


def test_a_subject_without_a_notice_callback_is_never_a_notice(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = handlers._handlers["leave.application"]

    class NoNotice:
        def __getattr__(self, name: str) -> Any:
            if name == "on_notice":
                raise AttributeError(name)
            return getattr(real, name)

    assert engine.is_notice_only("leave.application", lw.emp("alice"))
    monkeypatch.setitem(handlers._handlers, "leave.application", NoNotice())
    assert not engine.is_notice_only("leave.application", lw.emp("alice"))


# --- S2: a workflow manager cannot exempt themselves ---------------------------------------------


def test_a_notice_role_the_saver_holds_is_refused(lw: LeaveWorld) -> None:
    management = make_role("Management")
    give(lw.w.users["dan"], management)
    refused = lw.client("dan").put(
        WORKFLOW,
        {
            "levels": [{"approver_rule": "line_manager"}],
            "notice_only_role_ids": [str(management.pk)],
        },
        format="json",
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "SELF_NOTICE"


def test_the_workflow_shows_how_many_people_hold_a_notice_role(lw: LeaveWorld) -> None:
    management = make_role("Management")
    give(lw.w.users["alice"], management)
    give(lw.w.users["bob"], management)
    saved = lw.client("dan").put(
        WORKFLOW,
        {
            "levels": [{"approver_rule": "line_manager"}],
            "notice_only_role_ids": [str(management.pk)],
        },
        format="json",
    )
    assert saved.status_code == 200, saved.content
    assert saved.json()["notice_only_roles"][0]["holders"] == 2


# --- S3: bypassed approvers are told ------------------------------------------


def test_the_assigned_approver_is_told_when_a_superior_decides(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    assert notified(lw.user("carol"), "approval.requested") == 1
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    assert notified(lw.user("carol"), "approval.superseded") == 1
    assert notified(lw.user("alice"), "approval.superseded") == 0


# --- notices: audit marker, switched-off notifications, manager without an account ---------------


def test_a_notice_is_marked_in_the_leave_audit_entry(lw: LeaveWorld) -> None:
    app = lw.apply("alice", 0)
    entry = AuditEntry.objects.get(action="leave_application.approve", entity_id=str(app.pk))
    assert entry.context["notice"] is True


def test_a_notice_is_recorded_while_notifications_are_off(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    def off(*args: Any, **kwargs: Any) -> None:
        raise FeatureDisabled("notifications")

    monkeypatch.setattr("orgflow.modules.approvals.services.notify", off)
    monkeypatch.setattr("orgflow.modules.leave.services.notify", off)
    app = lw.apply("alice", 0)
    assert request_of(app).status == "approved"
    assert LeaveApplication.objects.get(pk=app.pk).status == "approved"
    assert not Notification.objects.exists()


def test_the_notice_goes_to_the_next_manager_with_an_account(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    management = make_role("Management")
    give(lw.w.users["dina"], management)
    engine.put_workflow(
        "leave.application",
        {
            "levels": [{"approver_rule": "line_manager"}],
            "notice_only_role_ids": [str(management.pk)],
        },
        actor=SYSTEM_ACTOR,
    )
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    lw.apply("dina", 0)
    assert notified(lw.user("alice"), "leave.notice") == 1


def test_a_head_who_left_but_kept_an_account_is_labelled_inactive(lw: LeaveWorld) -> None:
    from orgflow.modules.organization import interface as org
    from orgflow.modules.people import interface as people

    add_person(lw, "erin", "carol")
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["dina"].pk})
    set_levels({"approver_rule": "department_head"})
    people.deactivate_employee(lw.emp("dina"))  # the account stays active
    request = request_of(lw.apply("erin", 0))
    step = steps(request, 1)[0]
    assert step.escalation_reason == "inactive_employee" and step.escalated_from_id == lw.emp(
        "dina"
    )
