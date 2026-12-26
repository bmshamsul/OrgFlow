"""Permission audit 2026-12-26: F2 (a salary change shows amounts only to a person who may see
the salary, and the requester cannot find the basic by proposing figures) and F5 (maker-checker:
reject follows the own-record rule, the calculator of a settlement does not reject it, nobody
finalizes a run that holds their own pay)."""

import pytest

from orgflow.common.errors import PermissionDenied
from orgflow.modules.accounts.authorization import forget
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.payroll import runs, salary_changes, settlements
from orgflow.modules.payroll.models import FinalSettlement, SalaryChange
from tests.pay_world import PayWorld, V
from tests.test_payment_files import make_world, method_body
from tests.test_payroll_settlement import prepare
from tests.test_salary_changes import APPROVE, MANAGE, VIEW, ask, body, post

# --- F2 ----------------------------------------------------------------------------------------


def test_a_requester_without_the_salary_view_right_sees_the_status_but_no_amounts(
    pw: PayWorld,
) -> None:
    maker = pw.client("alice", MANAGE)  # may ask, may not see salaries
    change = ask(pw, maker)
    assert change["status"] == "pending" and change["amounts_visible"] is False
    assert change["current"] == {} and change["proposed"]["basic"] == ""
    assert change["proposed"]["overrides"] == []
    listed = maker.get(f"{V}payroll/salary-changes").json()["results"]
    assert [row["id"] for row in listed] == [change["id"]]
    assert listed[0]["current"] == {} and listed[0]["proposed"]["basic"] == ""
    assert "45000" not in maker.get(f"{V}payroll/salary-changes?status=all").content.decode()
    # The approver, and a viewer, see the figures.
    seen = pw.client("carol", APPROVE).get(f"{V}payroll/salary-changes").json()["results"][0]
    assert seen["amounts_visible"] is True and seen["proposed"]["basic"] == "45000.00"
    assert seen["current"]["basic"] == "40000.00"
    viewer = pw.client("bob", VIEW).get(f"{V}payroll/salary-changes").json()["results"][0]
    assert viewer["amounts_visible"] is True


def test_a_former_payroll_officer_keeps_the_status_of_their_requests_but_not_the_figures(
    pw: PayWorld,
) -> None:
    both = pw.client("alice", MANAGE, VIEW)
    change = ask(pw, both)
    assert change["amounts_visible"] is True
    UserRole.objects.filter(user=pw.user("alice")).delete()
    forget(pw.user("alice"))
    again = pw.lw.client("alice").get(f"{V}payroll/salary-changes?mine=true").json()["results"]
    assert [r["id"] for r in again] == [change["id"]]
    assert again[0]["amounts_visible"] is False and again[0]["current"] == {}


def test_an_increment_does_not_tell_the_proposer_whether_it_is_above_the_basic(
    pw: PayWorld,
) -> None:
    alice = pw.user("alice")  # the HR level: the increment right, no payroll right
    below = "39999.00"  # Dina's basic is 40,000
    saved = salary_changes.propose_increment(
        pw.emp("dina").pk, new_basic=below, effective_from="2031-02-01", reason="Test", user=alice
    )
    assert saved.status == "pending"  # no answer about the basic: the approver rejects it
    SalaryChange.objects.all().delete()
    same_answer = salary_changes.propose_increment(
        pw.emp("dina").pk, new_basic="90000", effective_from="2031-02-01", reason="Test", user=alice
    )
    assert same_answer.status == "pending"


def test_a_person_who_may_see_the_salary_is_told_when_an_increment_is_not_one(
    pw: PayWorld,
) -> None:
    pw.client("alice", MANAGE, VIEW)  # grants VIEW to alice
    with pytest.raises(Exception) as refused:
        salary_changes.propose_increment(
            pw.emp("dina").pk,
            new_basic="39000",
            effective_from="2031-02-01",
            reason="Test",
            user=pw.user("alice"),
        )
    assert "must raise the basic" in str(refused.value.details)  # type: ignore[attr-defined]


def test_the_date_of_the_salary_in_force_is_not_given_to_a_person_without_the_view_right(
    pw: PayWorld,
) -> None:
    maker = pw.client("alice", MANAGE)
    early = post(
        maker, f"payroll/employees/{pw.emp('dina').pk}/salary", body(pw, start="2020-01-01")
    )
    assert early.status_code == 400
    text = early.content.decode()
    assert "DATE_ORDER" in text and "20" not in text.split("after")[-1][:12]


# --- F5 ----------------------------------------------------------------------------------------


def test_the_subject_of_a_salary_change_cannot_reject_it(pw: PayWorld) -> None:
    carol = pw.client("carol", APPROVE)
    change = ask(pw, pw.client("alice", MANAGE, VIEW), "carol")
    refused = post(carol, f"payroll/salary-changes/{change['id']}/reject", {"note": "no"})
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "OWN_SALARY"
    assert SalaryChange.objects.get(pk=change["id"]).status == "pending"
    shown = carol.get(f"{V}payroll/salary-changes").json()["results"][0]
    assert shown["can"]["reject"] is False and shown["can"]["approve"] is False


def test_the_subject_of_a_payment_method_change_cannot_reject_it(pw: PayWorld) -> None:
    _, org = make_world(pw)
    change = (
        pw.client("alice", MANAGE)
        .post(
            f"{V}payroll/employees/{pw.emp('carol').pk}/payment-method",
            method_body(org, kind="cash", institution_id=""),
            format="json",
        )
        .json()
    )
    carol = pw.client("carol", APPROVE)
    refused = carol.post(
        f"{V}payroll/payment-method-changes/{change['id']}/reject", {"note": "no"}, format="json"
    )
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "OWN_PAYMENT_METHOD"


def test_a_salary_change_is_not_applied_for_a_requester_who_no_longer_has_an_account(
    pw: PayWorld,
) -> None:
    change = ask(pw, pw.client("alice", MANAGE, VIEW))
    User.objects.filter(pk=pw.user("alice").pk).update(is_active=False)
    response = post(pw.client("carol", APPROVE), f"payroll/salary-changes/{change['id']}/approve")
    assert response.status_code == 409
    assert SalaryChange.objects.get(pk=change["id"]).status == "pending"


def test_the_calculator_of_a_settlement_cannot_send_it_back(pw: PayWorld) -> None:
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    found = prepare(pw)  # prepared and calculated by bob
    settlements.submit(found.pk, user=pw.user("bob"))
    # A figure calculated by somebody else after the submit (a job, a recalculation).
    FinalSettlement.objects.filter(pk=found.pk).update(calculated_by=pw.user("carol"))
    with pytest.raises(Exception) as refused:
        settlements.reject(found.pk, user=pw.user("carol"), note="No")
    assert getattr(refused.value, "code", "") == "SAME_PERSON"


def test_nobody_finalizes_a_run_that_holds_their_own_pay_not_even_with_the_flag(
    pw: PayWorld,
) -> None:
    run = pw.new_run(2031, 3)  # calculated by someone else; Bob has a line in it
    bob = pw.officer("bob")
    for extra in ({}, {"confirm_own_line": True}):
        refused = post(bob, f"payroll/runs/{run.pk}/finalize", extra)
        assert refused.status_code == 403 and refused.json()["error"]["code"] == "SELF_PAYROLL"
    with pytest.raises(PermissionDenied):
        runs.finalize_run(run.pk, user=pw.user("bob"), confirm_own_line=True)
    assert run.__class__.objects.get(pk=run.pk).status == "calculated"
    other = pw.officer("fay")  # a person with no line in the run finalizes it
    assert post(other, f"payroll/runs/{run.pk}/finalize").status_code == 200
