"""Salary increments proposed from a finished review go through Payroll's second-person approval.

Performance never writes a salary: it asks ``payroll.interface`` for a pending salary change."""

from decimal import Decimal
from typing import Any

import pytest

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.payroll.models import EmployeeSalary, SalaryChange
from tests.pay_world import PayWorld
from tests.perf_world import PerfWorld, V

pytestmark = pytest.mark.django_db
PROPOSE = ("performance.increment.propose", "organization")
APPROVE = ("payroll.salary.approve", "organization")


class Both:
    """Performance and Payroll worlds over the same people (the pay world builds on the leave
    world, so the performance world is made from the same one)."""

    def __init__(self, pw: PayWorld) -> None:
        module_services.set_module("performance", True, actor=SYSTEM_ACTOR)
        from orgflow.modules.accounts.models import User
        from orgflow.modules.accounts.passwords import hash_password

        self.pw = pw
        self.pf = PerfWorld(pw.lw)
        users = pw.lw.w.users
        users["fin"] = User.objects.create(
            email="fin@example.invalid",
            password=hash_password("x" * 20),
            employee=pw.lw.w.employees["fin"],
        )
        self.pf.grant(
            "bob",
            ("performance.cycle.manage", "organization"),
            ("performance.review.view_all", "organization"),
        )


@pytest.fixture
def both(pw: PayWorld) -> Both:
    return Both(pw)


def finish(b: Both, name: str = "dina", boss: str = "carol") -> Any:
    b.pf.cycle()
    b.pf.self_review(name)
    b.pf.manager_review(boss, name)
    return b.pf.review(name)


def propose(b: Both, who: str, review: Any, **extra: Any) -> Any:
    data = {"percent": "10", "effective_from": "2031-04-01", "reason": "Strong year", **extra}
    return b.pf.client(who).post(
        f"{V}performance/reviews/{review.pk}/increments", data, format="json"
    )


def test_a_proposal_becomes_a_pending_salary_change_and_nothing_else(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    response = propose(both, "alice", review)
    assert response.status_code == 202, response.content
    row = response.json()["results"][0]
    assert row["status"] == "pending" and row["percent"] == "10.00"
    change = SalaryChange.objects.get()
    assert change.status == "pending" and change.employee_id == both.pf.emp("dina").pk
    assert change.requested_by_id == both.pf.user("alice").pk
    assert change.proposed["basic"] == "44000.00"  # 40000 + 10 %
    assert change.proposed["effective_from"] == "2031-04-01"
    # the salary is untouched until a second person approves
    assert [s.basic for s in EmployeeSalary.objects.filter(employee=both.pf.emp("dina"))] == [
        Decimal("40000.00")
    ]
    # the proposer cannot approve; a different approver can, in Payroll
    both.pf.grant("alice", APPROVE)
    assert (
        both.pf.client("alice")
        .post(f"{V}payroll/salary-changes/{change.pk}/approve", {}, format="json")
        .status_code
        == 409
    )
    both.pf.grant("fin", APPROVE)
    done = both.pf.client("fin").post(
        f"{V}payroll/salary-changes/{change.pk}/approve", {"note": "ok"}, format="json"
    )
    assert done.status_code == 200, done.content
    assert EmployeeSalary.objects.get(
        employee=both.pf.emp("dina"), effective_to=None
    ).basic == Decimal("44000.00")
    # after the decision only the person who asked is told
    decided = Notification.objects.filter(kind="payroll.salary_change_decided")
    assert [n.recipient_id for n in decided] == [both.pf.user("alice").pk]
    # the proposal now shows its outcome
    listed = both.pf.client("alice").get(f"{V}performance/reviews/{review.pk}/increments").json()
    assert listed["results"][0]["status"] == "approved"


def test_an_amount_can_be_proposed_instead_of_a_percentage(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    out = propose(both, "alice", review, percent=None, new_basic="50000")
    assert out.status_code == 202, out.content
    assert SalaryChange.objects.get().proposed["basic"] == "50000.00"


def test_the_amount_rules(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    for extra in (
        {"percent": None},  # neither
        {"percent": "10", "new_basic": "50000"},  # both
        {"percent": "0"},
        {"percent": "101"},
        {"percent": "abc"},
        {"effective_from": "2029-01-01"},  # before the salary in force
        {"effective_from": ""},
        {"reason": ""},
        {"extra": "x"},
    ):
        assert propose(both, "alice", review, **extra).status_code == 400, extra
    assert not SalaryChange.objects.exists()


def test_an_amount_below_the_basic_is_not_answered_to_a_proposer_without_payroll_rights(
    both: Both,
) -> None:
    """F2: refusing "not above the basic" would let the proposer find the basic by bisection; the
    approver, who sees both figures, rejects it instead."""
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    out = propose(both, "alice", review, percent=None, new_basic="39000")
    assert out.status_code == 202
    assert SalaryChange.objects.get().status == "pending"


def test_permission_scope_and_the_review_state(both: Both) -> None:
    review = finish(both)
    # without the permission: 403; with it, only for people in its scope: 404 outside
    assert propose(both, "alice", review).status_code == 403
    both.pf.grant(
        "fin", ("performance.increment.propose", "branch")
    )  # Plant: Carol and Fin, not Dina
    assert propose(both, "fin", review).status_code == 404
    assert (
        both.pf.client("fin").get(f"{V}performance/reviews/{review.pk}/increments").status_code
        == 404
    )
    # nobody proposes for themselves
    both.pf.grant("dina", PROPOSE)
    assert propose(both, "dina", review).status_code == 403
    # an unfinished review is refused
    other = both.pf.review("carol")
    both.pf.grant("bob", PROPOSE)
    assert propose(both, "bob", other).status_code == 409
    assert not SalaryChange.objects.exists()
    # the Administrator gets nothing
    assert (
        both.pf.client("dan").get(f"{V}performance/reviews/{review.pk}/increments").status_code
        == 403
    )


def test_one_open_proposal_per_review_and_a_rejected_one_can_be_replaced(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    assert propose(both, "alice", review).status_code == 202
    assert propose(both, "alice", review).status_code == 409
    change = SalaryChange.objects.get()
    both.pf.grant("fin", APPROVE)
    both.pf.client("fin").post(
        f"{V}payroll/salary-changes/{change.pk}/reject", {"note": "later"}, format="json"
    )
    again = propose(both, "alice", review, percent="5")
    assert again.status_code == 202, again.content
    rows = again.json()["results"]
    assert len(rows) == 2 and {r["status"] for r in rows} == {"rejected", "pending"}


def test_the_second_approver_is_told_and_the_audit_never_holds_the_amount(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    both.pf.grant("fin", APPROVE)
    propose(both, "alice", review, percent="12.5")
    waiting = Notification.objects.filter(kind="payroll.salary_change_waiting")
    assert {n.recipient_id for n in waiting} == {both.pf.user("fin").pk}
    entry = AuditEntry.objects.get(action="increment.propose")
    assert entry.severity == "security"
    assert "12.5" not in str(entry.__dict__) and "44000" not in str(entry.__dict__)
    assert "percent" in entry.changes and "12.5" not in str(entry.changes)  # recorded as changed
    assert str(both.pf.emp("dina").pk) in str(entry.changes)


def test_a_person_without_a_salary_or_with_payroll_off_cannot_be_proposed_for(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    module_services.set_module("payroll", False, actor=SYSTEM_ACTOR)
    assert propose(both, "alice", review).status_code == 403  # Payroll is off
    assert not SalaryChange.objects.exists()
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    EmployeeSalary.objects.filter(employee=both.pf.emp("dina")).delete()
    out = propose(both, "alice", review)
    assert out.status_code == 400 and out.json()["error"]["details"][0]["code"] == "NO_SALARY"


def test_the_increments_feature_is_a_separate_switch(both: Both) -> None:
    review = finish(both)
    both.pf.grant("alice", PROPOSE)
    module_services.set_feature("performance.increments", False, actor=SYSTEM_ACTOR)
    assert propose(both, "alice", review).status_code == 403
    # the review itself still works
    assert both.pf.client("dina").get(f"{V}performance/reviews/{review.pk}").status_code == 200
    body = both.pf.client("alice").get(f"{V}performance/reviews/{review.pk}")
    assert body.status_code == 404  # alice is not in the chain of Dina's review (carol is)


def test_the_review_tells_the_page_whether_to_offer_the_proposal(both: Both) -> None:
    review = finish(both)
    both.pf.grant("bob", PROPOSE)
    can = both.pf.client("bob").get(f"{V}performance/reviews/{review.pk}").json()["can"]
    assert can["propose_increment"] is True
    # the manager has no such right, the employee neither
    assert (
        both.pf.client("carol")
        .get(f"{V}performance/reviews/{review.pk}")
        .json()["can"]["propose_increment"]
        is False
    )
    assert (
        both.pf.client("dina")
        .get(f"{V}performance/reviews/{review.pk}")
        .json()["can"]["propose_increment"]
        is False
    )
    module_services.set_feature("performance.increments", False, actor=SYSTEM_ACTOR)
    assert (
        both.pf.client("bob")
        .get(f"{V}performance/reviews/{review.pk}")
        .json()["can"]["propose_increment"]
        is False
    )
