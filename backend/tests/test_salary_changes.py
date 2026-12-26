"""Access step 1 (2026-12-22): a salary changes only when a second person approves it; nobody
asks for or approves a change to their own salary; the person who calculated a run cannot
finalize it. Sensitive levels are Owner-only (tests/test_authorization.py, test_owner_level.py)."""

import json
from decimal import Decimal
from typing import Any

import pytest

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.notifications.models import Notification
from orgflow.modules.payroll import config, runs, salary_changes
from orgflow.modules.payroll.models import EmployeeSalary, SalaryChange
from tests.pay_world import PayWorld, V

D = Decimal
APPROVE = ("payroll.salary.approve", "organization")
MANAGE = ("payroll.salary.manage", "organization")
VIEW = ("payroll.salary.view", "organization")


def post(client: Any, path: str, data: Any = None) -> Any:
    return client.post(f"{V}{path}", data or {}, format="json")


def body(pw: PayWorld, basic: str = "45000", start: str = "2031-02-01", **extra: Any) -> Any:
    return {
        "structure_id": str(pw.structure.pk),
        "basic": basic,
        "effective_from": start,
        "reason": "Annual review",
        **extra,
    }


def ask(pw: PayWorld, maker: Any, who: str = "dina", **extra: Any) -> Any:
    response = post(maker, f"payroll/employees/{pw.emp(who).pk}/salary", body(pw, **extra))
    assert response.status_code == 202, response.content
    return response.json()


def test_a_request_is_pending_and_no_run_uses_it_until_approved(pw: PayWorld) -> None:
    maker = pw.client("alice", MANAGE, VIEW)
    approver = pw.client("carol", APPROVE)
    run = pw.new_run()
    assert pw.items(run, "dina")["BASIC"] == D("40000.00")
    change = ask(pw, maker)
    assert change["status"] == "pending" and change["can"]["cancel"] is True
    assert change["proposed"]["basic"] == "45000.00"
    assert change["current"]["basic"] == "40000.00"
    # Nothing changed yet: the history, a new calculation and the stored salary are the same.
    assert [s.basic for s in EmployeeSalary.objects.filter(employee=pw.emp("dina"))] == [
        D("40000.00")
    ]
    runs.calculate_now(run.pk)
    assert pw.items(run, "dina")["BASIC"] == D("40000.00")
    approved = post(approver, f"payroll/salary-changes/{change['id']}/approve", {"note": "ok"})
    assert approved.status_code == 200, approved.content
    assert approved.json()["status"] == "approved"
    assert approved.json()["decided_by"]["name"]
    history = list(
        EmployeeSalary.objects.filter(employee=pw.emp("dina")).order_by("-effective_from")
    )
    assert [s.basic for s in history] == [D("45000.00"), D("40000.00")]
    assert history[1].effective_to is not None
    runs.calculate_now(run.pk)
    assert pw.items(run, "dina")["BASIC"] == D("45000.00")


def test_the_requester_cannot_approve_and_a_second_pending_change_is_refused(
    pw: PayWorld,
) -> None:
    both = pw.client("alice", MANAGE, VIEW, APPROVE)
    change = ask(pw, both)
    refused = post(both, f"payroll/salary-changes/{change['id']}/approve")
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "SAME_PERSON"
    again = post(
        both, f"payroll/employees/{pw.emp('dina').pk}/salary", body(pw, start="2031-03-01")
    )
    assert again.status_code == 409
    assert SalaryChange.objects.get(pk=change["id"]).status == "pending"
    assert EmployeeSalary.objects.filter(employee=pw.emp("dina")).count() == 1
    # The requester may withdraw it; then a new one can be asked for.
    withdrawn = post(both, f"payroll/salary-changes/{change['id']}/cancel")
    assert withdrawn.status_code == 200 and withdrawn.json()["status"] == "cancelled"
    assert post(both, f"payroll/salary-changes/{change['id']}/cancel").status_code == 409
    ask(pw, both, start="2031-03-01")


def test_nobody_asks_for_or_approves_a_change_to_their_own_salary(pw: PayWorld) -> None:
    carol = pw.client("carol", MANAGE, VIEW, APPROVE)
    refused = post(carol, f"payroll/employees/{pw.emp('carol').pk}/salary", body(pw))
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "OWN_SALARY"
    assert SalaryChange.objects.count() == 0
    # Somebody else asks for Carol's change; Carol holds the approve right but may not decide.
    change = ask(pw, pw.client("alice", MANAGE, VIEW), "carol")
    own = post(carol, f"payroll/salary-changes/{change['id']}/approve")
    assert own.status_code == 403 and own.json()["error"]["code"] == "OWN_SALARY"
    assert SalaryChange.objects.get(pk=change["id"]).status == "pending"
    # Another approver can.
    other = pw.client("bob", APPROVE)
    assert post(other, f"payroll/salary-changes/{change['id']}/approve").status_code == 200


def test_approving_needs_the_permission_and_the_administrator_has_none(pw: PayWorld) -> None:
    change = ask(pw, pw.client("alice", MANAGE, VIEW))
    for name in ("dina", "bob"):
        assert (
            post(pw.lw.client(name), f"payroll/salary-changes/{change['id']}/approve").status_code
            == 403
        )
    admin = pw.lw.client("dan")
    assert post(admin, f"payroll/salary-changes/{change['id']}/approve").status_code == 403
    assert admin.get(f"{V}payroll/salary-changes").json()["results"] == []
    assert SalaryChange.objects.get(pk=change["id"]).status == "pending"


def test_reject_needs_a_note_and_leaves_the_salary_as_it_was(pw: PayWorld) -> None:
    change = ask(pw, pw.client("alice", MANAGE, VIEW))
    approver = pw.client("carol", APPROVE)
    missing = post(approver, f"payroll/salary-changes/{change['id']}/reject", {})
    assert missing.status_code == 400
    rejected = post(
        approver, f"payroll/salary-changes/{change['id']}/reject", {"note": "Not in budget"}
    )
    assert rejected.status_code == 200 and rejected.json()["status"] == "rejected"
    assert rejected.json()["decision_note"] == "Not in budget"
    assert [s.basic for s in EmployeeSalary.objects.filter(employee=pw.emp("dina"))] == [
        D("40000.00")
    ]
    assert post(approver, f"payroll/salary-changes/{change['id']}/approve").status_code == 409
    # The requester was told.
    titles = Notification.objects.filter(
        recipient=pw.user("alice"), kind="payroll.salary_change_decided"
    ).values_list("title", flat=True)
    assert list(titles) == ["Salary change rejected"]


def test_approvers_are_told_and_the_list_shows_each_person_their_own(pw: PayWorld) -> None:
    approver = pw.client("carol", APPROVE)
    maker = pw.client("alice", MANAGE, VIEW)
    change = ask(pw, maker)
    told = Notification.objects.filter(kind="payroll.salary_change_waiting")
    assert [n.recipient_id for n in told] == [pw.user("carol").pk]
    assert told[0].title == "Salary change waiting for approval"
    assert post(approver, f"payroll/salary-changes/{change['id']}/approve").status_code == 200
    assert Notification.objects.filter(
        recipient=pw.user("alice"), title="Salary change approved"
    ).exists()
    # Lists: the requester and the approver see it, a stranger does not.
    ask(pw, maker, start="2031-04-01")
    assert [r["id"] for r in maker.get(f"{V}payroll/salary-changes").json()["results"]] != []
    assert approver.get(f"{V}payroll/salary-changes").json()["count"] == 1
    assert approver.get(f"{V}payroll/salary-changes?status=all").json()["count"] == 2
    assert pw.lw.client("dina").get(f"{V}payroll/salary-changes?status=all").json()["count"] == 0
    assert approver.get(f"{V}payroll/salary-changes?status=bogus").status_code == 400


def test_the_audit_log_records_the_steps_without_the_amounts(pw: PayWorld) -> None:
    maker = pw.client("alice", MANAGE, VIEW)
    change = ask(pw, maker, basic="87654.32")
    post(pw.client("carol", APPROVE), f"payroll/salary-changes/{change['id']}/approve")
    entries = AuditEntry.objects.filter(action__startswith="salary_change.")
    assert {e.action for e in entries} == {"salary_change.request", "salary_change.approve"}
    assert all(e.severity == "security" for e in entries)
    text = json.dumps([[e.changes, e.context] for e in AuditEntry.objects.all()], default=str)
    assert "87654" not in text and "40000" not in text
    request = AuditEntry.objects.get(action="salary_change.request")
    assert request.changes["basic"]["masked"] is True


def test_a_request_that_could_never_apply_is_refused_at_once(pw: PayWorld) -> None:
    maker = pw.client("alice", MANAGE, VIEW)
    path = f"payroll/employees/{pw.emp('dina').pk}/salary"
    no_reason = {k: v for k, v in body(pw).items() if k != "reason"}
    assert post(maker, path, no_reason).status_code == 400
    assert post(maker, path, body(pw, start="2029-01-01")).status_code == 400  # not later
    assert post(maker, path, body(pw, basic="0")).status_code == 400
    assert post(maker, path, {**body(pw), "x": 1}).status_code == 400
    assert SalaryChange.objects.count() == 0


def test_the_person_who_calculated_a_run_cannot_finalize_it(pw: PayWorld) -> None:
    first, second = pw.user("alice"), pw.user("fay")  # fay has no pay line in the run
    run = runs.create_run(2031, 2)
    runs.calculate_now(run.pk, user=first)
    with pytest.raises(Exception) as caught:
        runs.finalize_run(run.pk, user=first)
    assert getattr(caught.value, "code", "") == "SAME_PERSON"
    done = runs.finalize_run(run.pk, user=second)
    assert done.status == "finalized" and done.finalized_by_id == second.pk


def test_seeds_and_the_service_still_write_salaries_directly(pw: PayWorld) -> None:
    config.assign_salary(
        pw.emp("fin").pk,
        {
            "structure_id": str(pw.structure.pk),
            "basic": "21000",
            "effective_from": "2031-03-01",
        },
    )
    assert EmployeeSalary.objects.filter(employee=pw.emp("fin")).count() == 2
    assert salary_changes.changes_queryset().count() == 0
