"""Final settlement (delivery B, PO decision 2026-12-25 00:34): every line and their combinations,
maker-checker, the frozen snapshot, providers (Leave balances, Finance advances), income tax, the
printable statement, the payment file and who may see what.

February 2031 (28 days, 20 working days) is the month of the last working day, 2031-02-14, in most
tests. Dina's basic is 40,000 and her structure adds house rent 50% of basic (20,000), medical
1,500, conveyance 1,000 and a 10% provident fund deduction (4,000). With the default day rule
(basic over a fixed 30 days) one day's pay is 1,333.33 and 14 days of 30 are due.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

import pytest

from orgflow.common.errors import PermissionDenied, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.finance.models import Advance
from orgflow.modules.hr import exits, onboarding
from orgflow.modules.leave.models import LeaveLedgerEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.payroll import (
    config,
    providers,
    runs,
    settlement_config,
    settlements,
    statutory_config,
)
from orgflow.modules.payroll.errors import SamePerson
from orgflow.modules.payroll.models import (
    EmployeePaymentMethod,
    FinalSettlement,
    PaymentInstitution,
    PayrollSettings,
)
from orgflow.modules.people.models import Employee
from tests.pay_world import PayWorld, V
from tests.test_payment_files import layout as make_layout
from tests.test_pdf import strings

D = Decimal
LWD = "2031-02-14"
MANAGE = ("payroll.settlement.manage", "organization")
APPROVE = ("payroll.salary.approve", "organization")


def set_joined(pw: PayWorld, who: str, day: dt.date | None) -> None:
    Employee.objects.filter(pk=pw.emp(who).pk).update(joined_on=day)


def start_exit(
    pw: PayWorld,
    who: str = "dina",
    lwd: str = LWD,
    exit_type: str = "resignation",
    notice: str | None = "2031-02-01",
) -> Any:
    return exits.start_exit(
        pw.emp(who).pk,
        {
            "exit_type": exit_type,
            "last_working_day": lwd,
            "notice_given_on": notice,
            "deactivate_account": False,
        },
    )


def prepare(pw: PayWorld, who: str = "dina", **exit_args: Any) -> FinalSettlement:
    start_exit(pw, who, **exit_args)
    return settlements.prepare(pw.emp(who).pk, user=pw.user("bob"))


def lines(found: FinalSettlement) -> dict[str, dict[str, Any]]:
    """The lines of a settlement by code (the first of each code)."""
    out: dict[str, dict[str, Any]] = {}
    for line in found.calculated["result"]["lines"]:
        out.setdefault(line["code"], line)
    return out


def amount(found: FinalSettlement, code: str) -> Decimal:
    return D(lines(found)[code]["amount"])


def quiet(**fields: Any) -> None:
    """Set the company's final settlement rules without ceremony."""
    settlement_config.update(fields)


@pytest.fixture(autouse=True)
def only_the_basics(pw: PayWorld) -> None:
    """Notice does not interfere with the arithmetic tests unless they ask for it."""
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    settlement_config.get_settings()
    quiet(notice_days=0, advances_deduct=True)


# --- (a) salary to the last working day ---------------------------------------------------------


def test_salary_is_prorated_to_the_last_working_day_and_every_line_shows_its_basis(
    pw: PayWorld,
) -> None:
    found = prepare(pw)
    assert amount(found, "BASIC") == D("18666.67")  # 40,000 x 14/30
    assert amount(found, "HRA") == D("9333.33")  # 20,000 x 14/30
    assert amount(found, "MED") == D("700.00")
    assert amount(found, "CONV") == D("466.67")
    assert amount(found, "PF") == D("1866.67")  # the structure's own deduction, shared the same way
    assert (
        lines(found)["BASIC"]["basis"]
        == "Basic 40,000.00 x 14/30 (14 days of 30 days, to 2031-02-14)"
    )
    assert (found.gross, found.deductions, found.net) == (
        D("29166.67"),
        D("1866.67"),
        D("27300.00"),
    )
    assert found.calculated["result"]["one_day"] == "1333.33"


def test_a_whole_month_is_exactly_one(pw: PayWorld) -> None:
    found = prepare(pw, lwd="2031-02-28", notice=None)
    assert amount(found, "BASIC") == D("40000.00")
    assert found.gross == D("62500.00")  # no rounding left over: 28 days of a 30-day rule are 1


def test_the_day_rule_of_the_attendance_effects_decides_the_share(pw: PayWorld) -> None:
    PayrollSettings.objects.update_or_create(key="main", defaults={"att_day_divisor": "working"})
    found = prepare(pw)  # Feb 3 to 14 are 10 of the month's 20 working days
    assert amount(found, "BASIC") == D("20000.00")
    assert "10/20" in lines(found)["BASIC"]["basis"]


def test_the_attendance_effects_of_the_month_come_off(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    PayrollSettings.objects.update_or_create(
        key="main", defaults={"att_half_day_enabled": True, "att_absence_enabled": True}
    )
    monkeypatch.setattr(
        providers,
        "attendance_values",
        lambda ids, start, end: (
            {i: {"half_days": "2", "absent_unapproved_days": "1"} for i in ids},
            ["attendance"],
        ),
    )
    found = prepare(pw)
    assert amount(found, "HALF_DAY") == D("1333.34")  # 2 x half of 1,333.33
    assert amount(found, "ABSENT_UNAPPR") == D("1333.33")
    assert lines(found)["ABSENT_UNAPPR"]["kind"] == "deduction"


def test_the_attendance_effects_can_be_left_out(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    PayrollSettings.objects.update_or_create(key="main", defaults={"att_absence_enabled": True})
    monkeypatch.setattr(
        providers,
        "attendance_values",
        lambda ids, start, end: ({i: {"absent_unapproved_days": "3"} for i in ids}, []),
    )
    quiet(apply_attendance_effects=False)
    assert "ABSENT_UNAPPR" not in lines(prepare(pw))


def test_unpaid_leave_of_the_month_is_deducted(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        providers,
        "unpaid_leave_days",
        lambda ids, start, end: ({i: D("2") for i in ids}, ["leave"]),
    )
    found = prepare(pw)
    assert amount(found, "UNPAID_LEAVE") == D("2666.66")  # 2 x 1,333.33


def test_a_month_already_paid_in_a_finalized_run_is_not_paid_again(pw: PayWorld) -> None:
    run = pw.new_run(2031, 2)
    runs.finalize_run(run.pk, confirm_own_line=True)
    found = prepare(pw)
    assert "BASIC" not in lines(found)
    assert lines(found)["SALARY"]["kind"] == "info"
    assert "Already paid in the payroll run 2031-02" in lines(found)["SALARY"]["basis"]
    assert found.net == D("0.00")


def test_somebody_without_a_salary_gets_a_warning(pw: PayWorld) -> None:
    from orgflow.modules.payroll.models import EmployeeSalary

    EmployeeSalary.objects.filter(employee=pw.emp("dina")).delete()
    found = prepare(pw)
    assert "no_salary" in found.calculated["result"]["warnings"]


# --- (b) leave encashment -----------------------------------------------------------------------


def test_leave_encashment_pays_the_balance_at_one_days_basic(pw: PayWorld) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)])
    found = prepare(pw)
    assert amount(found, "LEAVE_ENCASH") == D("23999.94")  # 18 days x 1,333.33
    assert lines(found)["LEAVE_ENCASH"]["basis"].startswith("18 of 18 days x 1,333.33")


def test_leave_encashment_cap_and_gross_rate(pw: PayWorld) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)], encash_cap_days=5, encash_basis="gross")
    found = prepare(pw)
    assert amount(found, "LEAVE_ENCASH") == D("10416.65")  # 5 x (62,500 / 30 = 2,083.33)
    assert "(capped)" in lines(found)["LEAVE_ENCASH"]["basis"]


def test_the_balance_is_taken_out_of_leave_only_when_the_settlement_is_paid(
    pw: PayWorld,
) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)])
    found = prepare(pw)
    assert not LeaveLedgerEntry.objects.filter(reason="adjustment").exists()
    run_through(pw, found)
    entry = LeaveLedgerEntry.objects.get(reason="adjustment", employee=pw.emp("dina"))
    assert entry.delta == D("-18.00") and entry.ref.startswith("final-settlement:")
    # repeating the provider call changes nothing
    providers.encash_leave(
        [
            providers.LeaveEncashment(
                pw.emp("dina").pk, pw.lw.annual.pk, D("18"), 2031, entry.ref, "again"
            )
        ]
    )
    assert LeaveLedgerEntry.objects.filter(reason="adjustment").count() == 1


def test_leave_off_gives_a_warning_not_a_line(pw: PayWorld) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)])
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    found = prepare(pw)
    assert "LEAVE_ENCASH" not in lines(found)
    assert "leave_unavailable" in found.calculated["result"]["warnings"]


# --- (c) gratuity -------------------------------------------------------------------------------


def gratuity_on() -> None:
    statutory_config.update_statutory(
        {"gratuity": {"enabled": True, "months_per_year": "1", "min_years": 5}}
    )


def test_gratuity_is_paid_for_a_chosen_exit_type_when_eligible(pw: PayWorld) -> None:
    gratuity_on()
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    found = prepare(pw)  # 11 completed years x 1 month of the 40,000 basic
    assert amount(found, "GRATUITY") == D("440000.00")
    assert lines(found)["GRATUITY"]["kind"] == "earning"


def test_gratuity_is_not_paid_for_other_exit_types_or_below_the_minimum(pw: PayWorld) -> None:
    gratuity_on()
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    found = prepare(pw, exit_type="end_of_contract")
    assert lines(found)["GRATUITY"]["kind"] == "info"
    assert "Not paid for this kind of exit" in lines(found)["GRATUITY"]["basis"]
    settlements.cancel(found.pk, user=pw.user("bob"))
    set_joined(pw, "carol", dt.date(2029, 1, 1))
    other = prepare(pw, "carol", exit_type="resignation")
    assert lines(other)["GRATUITY"]["kind"] == "info"
    assert "Not eligible" in lines(other)["GRATUITY"]["basis"]


def test_gratuity_follows_the_chosen_exit_types(pw: PayWorld) -> None:
    gratuity_on()
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    quiet(gratuity_exit_types=["end_of_contract"])
    found = prepare(pw, exit_type="end_of_contract")
    assert amount(found, "GRATUITY") == D("440000.00")


# --- (d) provident fund -------------------------------------------------------------------------


def pf_on(world: PayWorld) -> None:
    statutory_config.update_statutory(
        {
            "pf": {
                "enabled": True,
                "employee": {"mode": "percent", "value": "10"},
                "company": {"mode": "percent", "value": "10"},
                "eligible_months": 0,
                "vesting": [],
            }
        }
    )
    run = world.new_run(2031, 1)
    runs.finalize_run(run.pk, confirm_own_line=True)


def test_provident_fund_information_only_is_not_in_the_payment(pw: PayWorld) -> None:
    pf_on(pw)
    found = prepare(pw)
    assert lines(found)["PF_EMPLOYEE"]["kind"] == "info"
    assert lines(found)["PF_COMPANY"]["kind"] == "info"
    assert amount(found, "PF_EMPLOYEE") == D("4000.00") and amount(found, "PF_COMPANY") == D(
        "4000.00"
    )
    assert found.gross == D("29166.67")


def test_provident_fund_can_be_paid_with_the_settlement(pw: PayWorld) -> None:
    pf_on(pw)
    quiet(pf_mode="included")
    found = prepare(pw)
    assert lines(found)["PF_EMPLOYEE"]["kind"] == "earning"
    assert found.gross == D("37166.67")  # + 4,000 employee part + 4,000 vested company part


def test_the_company_part_follows_the_vesting_schedule(pw: PayWorld) -> None:
    pf_on(pw)
    statutory_config.update_statutory(
        {"pf": {"vesting": [{"years": 1, "percent": 50}, {"years": 3, "percent": 100}]}}
    )
    set_joined(pw, "dina", dt.date(2030, 1, 1))  # 13 months: 50%
    quiet(pf_mode="included")
    found = prepare(pw)
    assert amount(found, "PF_COMPANY") == D("2000.00")


# --- (e) notice ---------------------------------------------------------------------------------


def test_a_notice_shortfall_is_deducted_at_one_days_pay(pw: PayWorld) -> None:
    quiet(notice_days=30)
    found = prepare(pw)  # notice given Feb 1, last day Feb 14: 13 of 30 days
    assert lines(found)["NOTICE"]["kind"] == "deduction"
    assert amount(found, "NOTICE") == D("22666.61")  # 17 x 1,333.33
    assert "30 days required, 13 given, 17 short" in lines(found)["NOTICE"]["basis"]


def test_a_number_of_days_per_employment_type(pw: PayWorld) -> None:
    quiet(notice_days=30, notice_days_by_type={"Probation": 7})
    found = prepare(pw)  # HR's employment type is empty: the single number applies
    assert settlements.build_snapshot(found)["notice"]["required"] == 30
    found.employment_type = "probation"  # matched without regard to case
    notice = settlements.build_snapshot(found)["notice"]
    assert notice["required"] == 7 and notice["shortfall"] == 0  # 13 days given


def test_the_shortfall_can_be_waived_with_a_reason_and_switched_off(pw: PayWorld) -> None:
    quiet(notice_days=30)
    found = prepare(pw)
    with pytest.raises(ValidationFailed):
        settlements.set_notice_waiver(found.pk, {"waived": True}, user=pw.user("bob"))
    waived = settlements.set_notice_waiver(
        found.pk, {"waived": True, "reason": "Agreed with the manager"}, user=pw.user("bob")
    )
    assert lines(waived)["NOTICE"]["kind"] == "info" and amount(waived, "NOTICE") == D("0.00")
    assert "Waived: Agreed with the manager" in lines(waived)["NOTICE"]["basis"]
    again = settlements.set_notice_waiver(found.pk, {"waived": False}, user=pw.user("bob"))
    assert lines(again)["NOTICE"]["kind"] == "deduction"
    quiet(notice_deduct=False)
    assert lines(settlements.recalculate(found.pk, user=pw.user("bob")))["NOTICE"]["kind"] == "info"


def test_notice_does_not_apply_to_a_termination_by_the_company(pw: PayWorld) -> None:
    quiet(notice_days=30)
    assert "NOTICE" not in lines(prepare(pw, exit_type="termination"))


# --- (f) advances -------------------------------------------------------------------------------


def make_advance(pw: PayWorld, amount_: str = "5000") -> Advance:
    return Advance.objects.create(
        employee=pw.emp("dina"),
        number="ADV-2030-00001",
        purpose="Trade fair",
        amount=D(amount_),
        requested_on=dt.date(2030, 12, 1),
        expected_settlement_on=dt.date(2031, 3, 1),
        status="paid",
        paid_on=dt.date(2030, 12, 5),
        method="bank",
        created_by=pw.user("bob"),
    )


def test_outstanding_advances_are_deducted_and_booked_when_paid(pw: PayWorld) -> None:
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    advance = make_advance(pw)
    found = prepare(pw)
    assert (
        amount(found, "ADVANCE") == D("5000.00") and lines(found)["ADVANCE"]["kind"] == "deduction"
    )
    assert found.deductions == D("6866.67")
    run_through(pw, found)
    advance.refresh_from_db()
    assert advance.status == "settled"
    repayment = advance.repayments.get()
    assert repayment.amount == D("5000.00") and "final-settlement:" in repayment.note


def test_advances_can_be_shown_without_deducting(pw: PayWorld) -> None:
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    make_advance(pw)
    quiet(advances_deduct=False)
    found = prepare(pw)
    assert lines(found)["ADVANCE"]["kind"] == "info" and found.deductions == D("1866.67")


def test_finance_off_means_no_advance_lines(pw: PayWorld) -> None:
    make_advance(pw)  # Finance is not enabled: the provider is not asked
    assert "ADVANCE" not in lines(prepare(pw))


def test_payroll_still_imports_neither_finance_nor_leave() -> None:
    import re
    from pathlib import Path

    root = Path(settlements.__file__).parent
    pattern = re.compile(
        r"^\s*(?:from|import)\s+orgflow\.modules\.(attendance|leave|finance)\b", re.M
    )
    for path in root.rglob("*.py"):
        assert not pattern.search(path.read_text()), path.name


# --- (g) manual lines and (h) income tax --------------------------------------------------------


def test_manual_lines_need_a_reason_and_can_be_removed(pw: PayWorld) -> None:
    found = prepare(pw)
    user = pw.user("bob")
    with pytest.raises(ValidationFailed):
        settlements.add_manual(
            found.pk, {"kind": "earning", "label": "Bonus", "amount": "100"}, user=user
        )
    added = settlements.add_manual(
        found.pk,
        {"kind": "earning", "label": "Ex gratia", "amount": "1000", "reason": "Board decision"},
        user=user,
    )
    assert amount(added, "MANUAL") == D("1000.00") and added.net == D("28300.00")
    assert "Added by hand: Board decision" in lines(added)["MANUAL"]["basis"]
    removed = settlements.remove_manual(found.pk, added.manual[0]["id"], user=user)
    assert removed.net == D("27300.00")


def test_income_tax_settles_the_year_in_the_last_month(pw: PayWorld) -> None:
    for code in ("HRA", "MED", "CONV"):
        config.update_component(pw.components[code].pk, {"taxable": True})
    statutory_config.update_statutory({"tax_enabled": True})
    statutory_config.create_tax_year(
        {
            "label": "2030-31",
            "start_date": "2030-07-01",
            "end_date": "2031-06-30",
            "slabs": [{"up_to": "100000", "rate": "0"}, {"up_to": None, "rate": "10"}],
        }
    )
    small = prepare(pw)
    assert "INCOME_TAX" not in lines(small)  # 29,166.67 stays under the 100,000 threshold
    settlements.add_manual(
        small.pk,
        {"kind": "earning", "label": "Ex gratia", "amount": "200000", "reason": "Board"},
        user=pw.user("bob"),
    )
    found = settlements.recalculate(small.pk, user=pw.user("bob"))
    # (29,166.67 + 200,000 - 100,000) x 10%
    assert amount(found, "INCOME_TAX") == D("12916.67")
    assert lines(found)["INCOME_TAX"]["kind"] == "deduction"


# --- the steps: maker-checker, snapshot, HR checklist -----------------------------------------


def run_through(pw: PayWorld, found: FinalSettlement) -> FinalSettlement:
    settlements.submit(found.pk, user=pw.user("bob"))
    settlements.approve(found.pk, user=pw.user("carol"))
    return settlements.mark_paid(
        found.pk,
        {"method": "bank", "paid_on": "2031-03-03", "reference": "TRX-1"},
        user=pw.user("alice"),
    )


def test_a_second_person_approves_and_nobody_works_on_their_own(pw: PayWorld) -> None:
    found = prepare(pw)
    bob, carol, dina = pw.user("bob"), pw.user("carol"), pw.user("dina")
    with pytest.raises(PermissionDenied) as own:
        settlements.submit(found.pk, user=dina)
    assert own.value.code == "OWN_SETTLEMENT"
    settlements.submit(found.pk, user=bob)
    with pytest.raises(SamePerson):
        settlements.approve(found.pk, user=bob)  # the preparer and submitter cannot approve
    with pytest.raises(PermissionDenied):
        settlements.approve(found.pk, user=dina)
    approved = settlements.approve(found.pk, user=carol, note="Checked")
    assert approved.status == "approved" and approved.decided_by_id == carol.pk
    with pytest.raises(PermissionDenied):
        settlements.mark_paid(found.pk, {"method": "cash", "paid_on": "2031-03-03"}, user=dina)
    with pytest.raises(StateInvalid):
        settlements.recalculate(found.pk, user=bob)  # frozen


def test_nobody_prepares_their_own_settlement(pw: PayWorld) -> None:
    start_exit(pw)
    with pytest.raises(PermissionDenied) as own:
        settlements.prepare(pw.emp("dina").pk, user=pw.user("dina"))
    assert own.value.code == "OWN_SETTLEMENT"


def test_an_exit_is_needed_first(pw: PayWorld) -> None:
    with pytest.raises(ValidationFailed) as refused:
        settlements.prepare(pw.emp("dina").pk, user=pw.user("bob"))
    assert refused.value.details[0]["code"] == "NO_EXIT"


def test_a_rejected_settlement_goes_back_to_draft(pw: PayWorld) -> None:
    found = prepare(pw)
    settlements.submit(found.pk, user=pw.user("bob"))
    sent_back = settlements.reject(found.pk, user=pw.user("carol"), note="Check the notice")
    assert sent_back.status == "draft" and sent_back.decision_note == "Check the notice"
    settlements.submit(found.pk, user=pw.user("bob"))
    with pytest.raises(ValidationFailed):
        settlements.reject(found.pk, user=pw.user("carol"), note="")


def test_deductions_larger_than_the_payments_block_the_submit(pw: PayWorld) -> None:
    found = prepare(pw)
    settlements.add_manual(
        found.pk,
        {"kind": "deduction", "label": "Loan", "amount": "99999", "reason": "Staff loan"},
        user=pw.user("bob"),
    )
    with pytest.raises(ValidationFailed) as refused:
        settlements.submit(found.pk, user=pw.user("bob"))
    assert refused.value.details[0]["code"] == "NEGATIVE_NET"


def test_the_inputs_are_frozen_at_approval(pw: PayWorld) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)])
    found = prepare(pw)
    settlements.submit(found.pk, user=pw.user("bob"))
    settlements.approve(found.pk, user=pw.user("carol"))
    frozen = FinalSettlement.objects.get(pk=found.pk)
    before = (frozen.net, frozen.snapshot["salary"]["basic"], frozen.snapshot["leave"]["balances"])
    quiet(leave_type_ids=[], encash_cap_days=1)
    after = FinalSettlement.objects.get(pk=found.pk)
    assert (
        after.net,
        after.snapshot["salary"]["basic"],
        after.snapshot["leave"]["balances"],
    ) == before
    assert settlements.body(after)["net"] == before[0]


def test_hr_sees_the_task_finish_when_the_settlement_is_approved(pw: PayWorld) -> None:
    found = prepare(pw)

    def done() -> bool:
        checklist = onboarding.checklists_of(pw.emp("dina").pk).get(purpose="offboarding")
        return bool(checklist.tasks.get(title="Final settlement approved").done_at)

    assert not done()
    settlements.submit(found.pk, user=pw.user("bob"))
    assert not done()
    settlements.approve(found.pk, user=pw.user("carol"))
    assert done()


def test_the_audit_trail_never_holds_an_amount(pw: PayWorld) -> None:
    found = prepare(pw)
    settlements.add_manual(
        found.pk,
        {"kind": "earning", "label": "Ex gratia", "amount": "123456.78", "reason": "Board"},
        user=pw.user("bob"),
    )
    run_through(pw, found)
    dump = " ".join(
        str(e.changes) + str(e.context)
        for e in AuditEntry.objects.filter(action__startswith="final_settlement.")
    )
    for secret in ("123456.78", "18666.67", "27300.00", "40000"):
        assert secret not in dump
    assert AuditEntry.objects.filter(action="final_settlement.pay").exists()


# --- the API: who sees what, the statement, the payment file -----------------------------------


def test_the_administrator_and_the_unprivileged_are_refused(pw: PayWorld) -> None:
    found = prepare(pw)
    assert pw.lw.client("dan").get(f"{V}payroll/settlements").status_code == 403
    assert pw.lw.client("dan").get(f"{V}payroll/settlements/{found.pk}").status_code == 404
    assert pw.lw.client("carol").get(f"{V}payroll/settlements").status_code == 403
    assert pw.lw.client("carol").get(f"{V}payroll/settlements/{found.pk}").status_code == 404
    assert pw.lw.client("dan").get(f"{V}payroll/settlement-settings").status_code == 403
    listed = pw.client("carol", APPROVE).get(f"{V}payroll/settlements")  # an approver may list
    assert listed.status_code == 200 and len(listed.json()) == 1


def test_the_employee_sees_only_an_approved_statement(pw: PayWorld) -> None:
    found = prepare(pw)
    employee = pw.lw.client("dina")
    assert employee.get(f"{V}payroll/me/settlement").status_code == 404
    assert employee.get(f"{V}payroll/settlements/{found.pk}").status_code == 404
    settlements.submit(found.pk, user=pw.user("bob"))
    assert employee.get(f"{V}payroll/me/settlement").status_code == 404
    settlements.approve(found.pk, user=pw.user("carol"))
    mine = employee.get(f"{V}payroll/me/settlement")
    assert mine.status_code == 200 and mine.json()["net"] == "27300.00"
    assert employee.get(f"{V}payroll/settlements/{found.pk}").status_code == 200
    assert pw.lw.client("alice").get(f"{V}payroll/settlements/{found.pk}").status_code == 404
    assert employee.get(f"{V}payroll/me/settlement/pdf").status_code == 200


def test_the_api_flow_and_the_printable_statement(pw: PayWorld) -> None:
    quiet(leave_type_ids=[str(pw.lw.annual.pk)])
    start_exit(pw)
    preparer = pw.client("bob", MANAGE)
    approver = pw.client("carol", APPROVE)
    created = preparer.post(
        f"{V}payroll/settlements", {"employee_id": str(pw.emp("dina").pk)}, format="json"
    )
    assert created.status_code == 201, created.content
    sid = created.json()["id"]
    assert created.json()["can_approve"] is False
    assert preparer.post(f"{V}payroll/settlements/{sid}/submit").status_code == 200
    assert (
        preparer.post(f"{V}payroll/settlements/{sid}/approve").status_code == 403
    )  # no approve right
    same = pw.client("bob", APPROVE).post(f"{V}payroll/settlements/{sid}/approve")
    assert same.status_code == 409 and same.json()["error"]["code"] == "SAME_PERSON"
    seen = approver.get(f"{V}payroll/settlements/{sid}")
    assert seen.json()["can_approve"] is True and seen.json()["status"] == "submitted"
    approved = approver.post(f"{V}payroll/settlements/{sid}/approve", {"note": "ok"}, format="json")
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    paid = preparer.post(
        f"{V}payroll/settlements/{sid}/pay",
        {"method": "bank", "paid_on": "2031-03-03", "reference": "TRX-9"},
        format="json",
    )
    assert paid.status_code == 200 and paid.json()["status"] == "paid"
    pdf = preparer.get(f"{V}payroll/settlements/{sid}/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-1.4")
    text = " | ".join(strings(pdf.content))
    for expected in (
        "FINAL SETTLEMENT",
        "Dina",
        "Basic salary",
        "Leave encashment: Annual",
        "Net payable",
        "Resignation",
        "Prepared by",
    ):
        assert expected in text, expected


def test_the_settings_are_read_and_changed_by_component_managers(pw: PayWorld) -> None:
    client = pw.client("bob", ("payroll.component.manage", "organization"))
    current = client.get(f"{V}payroll/settlement-settings").json()
    assert current["notice_exit_types"] == ["resignation"] and current["pf_mode"] == "information"
    assert "gratuity_exit_types" in current["to_confirm"]
    changed = client.patch(
        f"{V}payroll/settlement-settings",
        {"pf_mode": "included", "notice_days_by_type": {"Probation": 7}},
        format="json",
    )
    assert changed.status_code == 200 and changed.json()["pf_mode"] == "included"
    bad = client.patch(f"{V}payroll/settlement-settings", {"pf_mode": "x"}, format="json")
    assert bad.status_code == 400
    unknown = client.patch(f"{V}payroll/settlement-settings", {"nope": 1}, format="json")
    assert unknown.status_code == 400
    assert pw.lw.client("carol").get(f"{V}payroll/settlement-settings").status_code == 403


def test_a_settlement_goes_into_a_payment_file(pw: PayWorld) -> None:
    bank = PaymentInstitution.objects.create(
        kind="bank", name="Demo Bank", routing_number="123456789"
    )
    EmployeePaymentMethod.objects.create(
        employee=pw.emp("dina"),
        kind="bank",
        institution=bank,
        account_name="Dina D",
        account_number="0000-DEMO-1111",
        effective_from=dt.date(2030, 1, 1),
    )
    found = prepare(pw)
    exporter = pw.client(
        "bob",
        MANAGE,
        ("payroll.payment_file.export", "organization"),
        ("payroll.component.manage", "organization"),
    )
    spec = make_layout(exporter, "Bank CSV", "bank")
    refused = exporter.post(
        f"{V}payroll/settlements/{found.pk}/payment-files", {"layout_id": spec["id"]}, format="json"
    )
    assert refused.status_code == 400  # not approved yet
    settlements.submit(found.pk, user=pw.user("bob"))
    settlements.approve(found.pk, user=pw.user("carol"))
    made = exporter.post(
        f"{V}payroll/settlements/{found.pk}/payment-files", {"layout_id": spec["id"]}, format="json"
    )
    assert made.status_code == 201, made.content
    assert made.json()["included_count"] == 1 and D(made.json()["total"]) == D("27300.00")
    download = exporter.get(
        f"{V}payroll/settlements/{found.pk}/payment-files/{made.json()['id']}/download"
    )
    assert download.status_code == 200
    body = (
        b"".join(download.streaming_content).decode()
        if download.streaming
        else download.content.decode()
    )
    assert "0000-DEMO-1111" in body and "27300.00" in body
    listed = exporter.get(f"{V}payroll/settlements/{found.pk}/payment-files").json()
    assert len(listed) == 1


def test_payroll_runs_still_ignore_settlements(pw: PayWorld) -> None:
    prepare(pw)
    run = pw.new_run(2031, 1)
    assert run.lines.count() == 5
