"""Chain of command (PO decision 2026-12-14 17:42): an approver on approved leave, or without an
account, hands the level to the next available person up the reporting line.

World: Alice > Carol > Dina > Zed (Zed asks). Bob (HR) is a peer without a manager.
"""

import datetime as dt
from io import StringIO
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.modules.approvals import availability
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules import services as module_services
from tests.leave_world import MONDAY, LeaveWorld, V
from tests.test_approvals import SUBJECT, approvers, notified, request_of, set_levels, steps
from tests.test_superiors import add_person, deactivate

pytestmark = pytest.mark.django_db
WORKFLOW = f"{V}approvals/workflows/{SUBJECT}"


def on_leave(lw: LeaveWorld, name: str, start: int = 0, end: int = 0, **extra: Any) -> Any:
    """An approved leave application for ``name`` (written directly)."""
    day = dt.timedelta
    return LeaveApplication.objects.create(
        employee_id=lw.emp(name),
        leave_type=lw.annual,
        start_date=MONDAY + day(days=start),
        end_date=MONDAY + day(days=end),
        days=1,
        status="approved",
        created_by=lw.user(name),
        **extra,
    )


def asks(lw: LeaveWorld) -> ApprovalRequest:
    add_person(lw, "zed", "dina")
    return request_of(lw.apply("zed", 7))


def test_a_manager_on_leave_passes_the_request_up_past_a_manager_without_an_account(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    add_person(lw, "zed", "dina")
    on_leave(lw, "dina")  # A is away today
    deactivate(lw, "carol", run=django_capture_on_commit_callbacks)  # B has no account
    request = request_of(lw.apply("zed", 7))
    assert request.status == "pending" and approvers(request, 1) == {"alice"}  # C
    step = steps(request, 1)[0]
    assert step.escalated_from_id == lw.emp("dina") and step.escalation_reason == "on_leave"
    opened = AuditEntry.objects.get(action="approval.level_open", entity_id=str(request.pk))
    assert opened.context["escalation_reason"] == "on_leave"
    assert notified(lw.user("alice"), "approval.requested") == 1
    assert notified(lw.user("dina"), "approval.requested") == 0


def test_a_manager_without_an_account_then_one_on_leave_then_the_next(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    add_person(lw, "zed", "dina")
    deactivate(lw, "dina", run=django_capture_on_commit_callbacks)  # A has no account
    on_leave(lw, "carol")  # B is away
    request = request_of(lw.apply("zed", 7))
    assert approvers(request, 1) == {"alice"}
    step = steps(request, 1)[0]
    assert step.escalated_from_id == lw.emp("dina") and step.escalation_reason == "no_account"


def test_wait_keeps_the_approver_on_leave(lw: LeaveWorld) -> None:
    set_levels({"approver_rule": "line_manager", "when_unavailable": "wait"})
    add_person(lw, "zed", "dina")
    on_leave(lw, "dina")
    request = request_of(lw.apply("zed", 7))
    assert approvers(request, 1) == {"dina"}
    assert steps(request, 1)[0].escalation_reason == ""


def test_wait_still_escalates_past_a_missing_account(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    set_levels({"approver_rule": "line_manager", "when_unavailable": "wait"})
    add_person(lw, "zed", "dina")
    deactivate(lw, "dina", run=django_capture_on_commit_callbacks)
    on_leave(lw, "carol")  # away, but this level waits for people who are away
    request = request_of(lw.apply("zed", 7))
    assert approvers(request, 1) == {"carol"}
    assert steps(request, 1)[0].escalation_reason == "no_account"


def test_the_default_is_pass_up_and_it_is_stored(lw: LeaveWorld) -> None:
    body = engine.workflow_body(SUBJECT)
    assert [x["when_unavailable"] for x in body["levels"]] == ["pass_up"]
    set_levels({"approver_rule": "line_manager"})
    assert engine.workflow_body(SUBJECT)["levels"][0]["when_unavailable"] == "pass_up"


def test_nobody_counts_as_on_leave_when_leave_is_switched_off(lw: LeaveWorld) -> None:
    request = asks(lw)  # Dina holds it
    assert approvers(request, 1) == {"dina"}
    on_leave(lw, "dina")
    level = dict(engine._level(request, 1))
    assert [r.user.email.split("@")[0] for r in engine.resolve_levels(level, request)] == ["carol"]
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert availability.unavailable_employees([lw.emp("dina")]) == frozenset()
    assert [r.user.email.split("@")[0] for r in engine.resolve_levels(level, request)] == ["dina"]
    assert engine.reroute_unavailable() == 0


def test_a_half_day_does_not_make_the_approver_unavailable(lw: LeaveWorld) -> None:
    add_person(lw, "zed", "dina")
    on_leave(lw, "dina", half_day=True)
    assert approvers(request_of(lw.apply("zed", 7)), 1) == {"dina"}


def test_leave_that_does_not_cover_today_does_not_count(lw: LeaveWorld) -> None:
    add_person(lw, "zed", "dina")
    on_leave(lw, "dina", 1, 3)
    assert approvers(request_of(lw.apply("zed", 7)), 1) == {"dina"}


def test_the_level_stays_when_everybody_above_is_away_too(lw: LeaveWorld) -> None:
    add_person(lw, "zed", "dina")
    for name in ("dina", "carol", "alice"):
        on_leave(lw, name)
    request = request_of(lw.apply("zed", 7))
    assert request.status == "pending" and approvers(request, 1) == {"dina"}


def test_the_requester_never_receives_their_own_request(lw: LeaveWorld) -> None:
    on_leave(lw, "alice")
    request = request_of(lw.apply("carol", 7))  # Alice is Carol's manager and the top
    assert request.status == "pending" and approvers(request, 1) == {"alice"}  # nobody above


def test_a_named_user_on_leave_passes_to_their_manager(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.approve", "organization"))
    set_levels({"approver_rule": "user", "rule_param": str(lw.user("dina").pk)})
    add_person(lw, "zed", "dina")
    on_leave(lw, "dina")
    request = request_of(lw.apply("zed", 7))
    assert approvers(request, 1) == {"carol"}
    assert steps(request, 1)[0].escalation_reason == "on_leave"


def test_access_level_holders_who_are_away_are_dropped_while_others_remain(
    lw: LeaveWorld,
) -> None:
    from tests.authz_world import give, make_role

    role = make_role("Approvers", ("leave.application.approve", "organization"))
    give(lw.user("carol"), role)
    give(lw.user("dina"), role)
    set_levels({"approver_rule": "role", "rule_param": str(role.pk)})
    add_person(lw, "zed", "dina")
    on_leave(lw, "carol")
    request = request_of(lw.apply("zed", 7))
    assert approvers(request, 1) == {"dina"}


# --- the daily command and the leave event -----------------------------------------------------


def run_command() -> str:
    out = StringIO()
    call_command("approvals_reroute_unavailable", stdout=out)
    return out.getvalue().strip()


def test_the_command_moves_an_open_step_when_the_approvers_leave_starts(lw: LeaveWorld) -> None:
    request = asks(lw)
    assert approvers(request, 1) == {"dina"}
    on_leave(lw, "dina")
    assert run_command() == "Re-routed 1 request(s)."
    request.refresh_from_db()
    assert request.status == "pending"
    both = steps(request, 1)
    old = next(x for x in both if x.decision == "skipped")
    new = next(x for x in both if x.decision is None)
    assert old.decision == "skipped" and old.comment == "The approver is on leave."
    assert new.approver is not None and new.approver.email.startswith("carol")
    assert new.escalated_from_id == lw.emp("dina") and new.escalation_reason == "on_leave"
    assert (
        AuditEntry.objects.filter(action="approval.reroute", entity_id=str(request.pk)).count() == 1
    )
    assert notified(lw.user("carol"), "approval.requested") == 1


def test_the_command_is_idempotent(lw: LeaveWorld) -> None:
    request = asks(lw)
    on_leave(lw, "dina")
    run_command()
    assert run_command() == "Re-routed 0 request(s)."
    assert len(steps(request, 1)) == 2
    assert AuditEntry.objects.filter(action="approval.reroute").count() == 1


def test_the_command_leaves_levels_that_wait(lw: LeaveWorld) -> None:
    set_levels({"approver_rule": "line_manager", "when_unavailable": "wait"})
    request = asks(lw)
    on_leave(lw, "dina")
    assert run_command() == "Re-routed 0 request(s)."
    assert approvers(request, 1) == {"dina"} and steps(request, 1)[0].decision is None


def test_the_command_keeps_the_approver_when_nobody_above_is_available(lw: LeaveWorld) -> None:
    request = asks(lw)
    for name in ("dina", "carol", "alice"):
        on_leave(lw, name)
    assert run_command() == "Re-routed 0 request(s)."  # stays with Dina
    request.refresh_from_db()
    assert request.status == "pending" and len(steps(request, 1)) == 1


def test_a_decision_after_a_reroute_goes_to_the_new_approver(lw: LeaveWorld) -> None:
    request = asks(lw)
    on_leave(lw, "dina")
    run_command()
    engine.decide(request.pk, lw.user("carol"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "approved"


def test_approving_leave_for_an_approver_re_routes_what_waits_for_them(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = asks(lw)  # waits for Dina
    app = lw.apply("dina", 0)  # Dina asks for leave today; Carol decides it
    with django_capture_on_commit_callbacks(execute=True):
        engine.decide(request_of(app).pk, lw.user("carol"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "pending"
    assert approvers(request, 1) == {"dina", "carol"}
    by = {s.approver.email.split("@")[0]: s.decision for s in steps(request, 1) if s.approver}
    assert by == {"dina": "skipped", "carol": None}


def test_leave_that_starts_later_is_left_for_the_daily_command(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = asks(lw)
    app = lw.apply("dina", 3)
    with django_capture_on_commit_callbacks(execute=True):
        engine.decide(request_of(app).pk, lw.user("carol"), "approved", "", 1)
    assert approvers(request, 1) == {"dina"}


# --- superiors are not notified ----------------------------------------------------------------


def test_superiors_can_act_but_are_not_notified(lw: LeaveWorld) -> None:
    request = asks(lw)  # Dina is asked; Carol and Alice are above her
    for name in ("carol", "alice"):
        assert notified(lw.user(name), "approval.requested") == 0
    team = lw.client("alice").get(f"{V}approvals/inbox?scope=team").json()
    assert [r["id"] for r in team["results"]] == [str(request.pk)]
    engine.decide(request.pk, lw.user("alice"), "approved", "", 1)
    request.refresh_from_db()
    assert request.status == "approved"


# --- API ---------------------------------------------------------------------------------------


def test_the_workflow_api_accepts_and_returns_when_unavailable(lw: LeaveWorld) -> None:
    client = lw.client("dan")
    body = {"levels": [{"approver_rule": "line_manager", "when_unavailable": "wait"}]}
    response = client.put(WORKFLOW, body, format="json")
    assert response.status_code == 200, response.content
    assert response.json()["levels"][0]["when_unavailable"] == "wait"
    assert client.get(WORKFLOW).json()["levels"][0]["when_unavailable"] == "wait"
    bad = {"levels": [{"approver_rule": "line_manager", "when_unavailable": "never"}]}
    assert client.put(WORKFLOW, bad, format="json").status_code == 400


def test_a_request_keeps_the_choice_it_was_submitted_with(lw: LeaveWorld) -> None:
    set_levels({"approver_rule": "line_manager", "when_unavailable": "wait"})
    request = asks(lw)
    set_levels({"approver_rule": "line_manager", "when_unavailable": "pass_up"})
    on_leave(lw, "dina")
    assert run_command() == "Re-routed 0 request(s)."  # this request was submitted with wait
    assert approvers(request, 1) == {"dina"}
