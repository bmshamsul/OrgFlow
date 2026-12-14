"""Third review round: a superior who decided does not decide again (BR-61 c), the late superior
hears "decided" (409), saving a workflow keeps notice roles the saver already holds, stale steps
are not re-routed, notice links go only to people who can open them.

World: dina reports to carol, carol to alice, alice to zed, zed to bob (Mobile department).
"""

import threading
from typing import Any

import pytest
from django.db import connections

from orgflow.common.errors import NotFound, StateInvalid
from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave import policies as leave_policies
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.leave_world import LeaveWorld, V
from tests.test_approvals import APPROVE, approvers, request_of, set_levels, steps
from tests.test_superiors import WORKFLOW, add_person, deactivate

pytestmark = pytest.mark.django_db


def alice_heads_mobile(lw: LeaveWorld) -> None:
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": lw.w.employees["alice"].pk})
    set_levels({"approver_rule": "line_manager"}, {"approver_rule": "department_head"})


def put_zed_above_alice(lw: LeaveWorld) -> None:
    add_person(lw, "zed", "bob")
    people.update_employee(lw.emp("alice"), {"manager_id": lw.emp("zed")})


# --- BR-61 c: a superior who decided a level never decides the next one ----


def test_a_superior_who_decided_level_one_is_passed_over_at_level_two(lw: LeaveWorld) -> None:
    put_zed_above_alice(lw)
    alice_heads_mobile(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "pending" and request.current_level == 2
    assert approvers(request, 2) == {"zed"}  # the head rule points at Alice; the line goes on
    step = steps(request, 2)[0]
    assert step.escalated_from_id == lw.emp("alice") and step.escalation_reason == "decided_earlier"
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("alice"), "approved", "", 2)
    detail = engine.detail(engine.request_for(lw.user("alice"), request.pk), lw.user("alice"))
    assert not detail["can_decide"]
    engine.decide(request.pk, lw.user("zed"), "approved", "", 2)
    request.refresh_from_db()
    assert request.status == "approved"


def test_nobody_left_above_a_superior_who_decided_blocks_the_next_level(lw: LeaveWorld) -> None:
    alice_heads_mobile(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "blocked" and request.current_level == 2
    detail = engine.detail(engine.request_for(lw.user("alice"), request.pk), lw.user("alice"))
    assert not detail["can_decide"]
    with pytest.raises(StateInvalid):
        engine.decide(request.pk, lw.user("alice"), "approved", "", 2)


def test_a_named_user_who_decided_as_superior_is_not_asked_again(lw: LeaveWorld) -> None:
    give(lw.w.users["alice"], make_role("Final approvers", APPROVE))
    set_levels(
        {"approver_rule": "line_manager"},
        {"approver_rule": "user", "rule_param": str(lw.user("alice").pk)},
    )
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "blocked"


# --- the loser of a single-level race hears "decided", not "not found" ----


def test_a_superior_clicking_after_the_request_closed_gets_409(lw: LeaveWorld) -> None:
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("carol"), "approved", "", 1)
    with pytest.raises(StateInvalid, match="just decided"):
        engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    url = f"{V}approvals/requests/{request.pk}/approve"
    assert lw.client("alice").post(url, {"level": 1}, format="json").status_code == 409
    # Someone outside the line still learns nothing.
    with pytest.raises(NotFound):
        engine.decide(request.pk, lw.user("bob"), "approved", "", 1)


@pytest.mark.django_db(transaction=True)
def test_a_single_level_race_leaves_one_decision_and_one_409(lw: LeaveWorld) -> None:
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
    assert request.status == "approved"


# --- saving a workflow with a notice role the saver already holds ----


def test_resaving_a_listed_notice_role_the_saver_holds_is_allowed(lw: LeaveWorld) -> None:
    management = make_role("Management")
    engine.put_workflow(
        "leave.application",
        {
            "levels": [{"approver_rule": "line_manager"}],
            "notice_only_role_ids": [str(management.pk)],
        },
        actor=SYSTEM_ACTOR,
    )
    give(lw.w.users["dan"], management)
    levels = [{"approver_rule": "line_manager"}, {"approver_rule": "department_head"}]
    saved = lw.client("dan").put(
        WORKFLOW,
        {"levels": levels, "notice_only_role_ids": [str(management.pk)]},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    other = make_role("Directors")
    give(lw.w.users["dan"], other)
    refused = lw.client("dan").put(
        WORKFLOW,
        {"levels": levels, "notice_only_role_ids": [str(management.pk), str(other.pk)]},
        format="json",
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "SELF_NOTICE"


# --- stale steps are not re-routed ----


def test_deactivating_a_bypassed_approver_leaves_a_later_level_alone(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    put_zed_above_alice(lw)
    alice_heads_mobile(lw)
    request = request_of(lw.apply("dina", 0))
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)  # Carol's step stays open
    before = AuditEntry.objects.filter(action="approval.reroute").count()
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)
    assert AuditEntry.objects.filter(action="approval.reroute").count() == before
    request.refresh_from_db()
    assert request.status == "pending" and approvers(request, 2) == {"zed"}


# --- demo seed helper ----


def test_the_demo_seed_refuses_the_administrator_level(lw: LeaveWorld) -> None:
    from orgflow.modules.accounts.models import Role

    administrator = Role.objects.get(name="Administrator")
    with pytest.raises(ValueError, match="Administrator"):
        engine.seed_notice_only_roles("leave.application", [administrator.pk])


# --- the notice link goes only to people who can open the application ----


def test_the_notice_link_goes_only_to_people_who_can_open_it(lw: LeaveWorld) -> None:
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
    app = lw.apply("dina", 0)
    seen = 0
    for notification in Notification.objects.filter(kind="leave.notice"):
        user = notification.recipient
        can = leave_policies.may_view(user, app)
        assert bool(notification.link) == can
        seen += 1
    assert seen >= 1
    carol = Notification.objects.get(kind="leave.notice", recipient=lw.user("carol"))
    assert carol.link == ""  # Carol cannot open leave applications, but she is told
