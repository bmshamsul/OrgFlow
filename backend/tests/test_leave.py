"""Leave rules (BR-42, BR-43; DR-44 working assumptions): counting, balances, overlap, negative
balances, concurrency, cancellation, carry forward, reports."""

import datetime as dt
import io
import threading
from decimal import Decimal
from typing import Any

import pytest
from django.db import connection, connections
from django.db.models import QuerySet

from orgflow.common.errors import (
    DependencyViolation,
    ModuleDisabled,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave import reports, services
from orgflow.modules.leave.models import Holiday, LeaveApplication, LeaveLedgerEntry
from orgflow.modules.modules import services as module_services
from tests.leave_world import MONDAY, LeaveWorld, day

pytestmark = pytest.mark.django_db
D = Decimal


def codes(exc: pytest.ExceptionInfo[ValidationFailed]) -> set[str]:
    return {d["code"] for d in exc.value.details}


# --- counting ------------------------------------------------------------------------------------


def test_weekly_off_days_are_not_counted(lw: LeaveWorld) -> None:
    # Monday to Sunday: five working days.
    assert lw.apply("dina", 0, 6).days == D("5.00")
    # Saturday and Sunday only: nothing to count.
    with pytest.raises(ValidationFailed) as info:
        lw.apply("carol", 5, 6)
    assert codes(info) == {"NO_WORKING_DAYS"}


def test_holidays_are_not_counted(lw: LeaveWorld) -> None:
    services.create_holiday({"date": day(2), "name": "Founders day"})
    assert lw.apply("dina", 0, 4).days == D("4.00")


def test_a_holiday_inside_a_weekend_changes_nothing(lw: LeaveWorld) -> None:
    services.create_holiday({"date": day(5), "name": "Saturday fair"})
    assert lw.apply("dina", 0, 6).days == D("5.00")


def test_the_organizations_own_off_days_are_used(lw: LeaveWorld) -> None:
    from orgflow.modules.organization import interface as org

    org.update_organization({"weekly_off_days": ["friday"]})
    assert lw.apply("dina", 0, 6).days == D("6.00")


def test_half_day(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 1, half_day=True)
    assert app.days == D("0.50") and app.half_day


@pytest.mark.parametrize(
    ("end", "kind", "expected"),
    [(2, "annual", "HALF_DAY_NOT_ALLOWED"), (1, "sick", "HALF_DAY_NOT_ALLOWED")],
)
def test_half_day_needs_one_day_and_a_type_that_allows_it(
    lw: LeaveWorld, end: int, kind: str, expected: str
) -> None:
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 1, end, half_day=True, leave_type=getattr(lw, kind))
    assert codes(info) == {expected}


def test_a_half_day_on_a_weekend_is_rejected(lw: LeaveWorld) -> None:
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 5, half_day=True)
    assert codes(info) == {"NO_WORKING_DAYS"}


def test_bad_ranges_are_rejected(lw: LeaveWorld) -> None:
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 3, 1)
    assert codes(info) == {"INVALID_RANGE"}
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 0, 400)
    assert codes(info) == {"TOO_LONG"}


def test_preview_counts_and_shows_the_balance_after(lw: LeaveWorld) -> None:
    result = services.preview(
        lw.emp("dina"),
        {"leave_type_id": str(lw.annual.pk), "start_date": day(0), "end_date": day(4)},
    )
    assert result["ok"] and result["days"] == D("5.00")
    assert result["years"] == [
        {"year": 2031, "days": D("5.00"), "balance_before": D("18.00"), "balance_after": D("13.00")}
    ]
    assert not LeaveApplication.objects.exists()  # a preview saves no application


def test_preview_reports_every_problem(lw: LeaveWorld) -> None:
    lw.apply("dina", 0, 1)
    result = services.preview(
        lw.emp("dina"),
        {"leave_type_id": str(lw.sick.pk), "start_date": day(1), "end_date": day(2)},
    )
    assert not result["ok"] and {p["code"] for p in result["problems"]} == {"OVERLAP"}


# --- balances ------------------------------------------------------------------------------------


def balance(lw: LeaveWorld, who: str, leave_type: Any = None, year: int = 2031) -> Decimal:
    return services.balance(lw.user(who).employee_id, (leave_type or lw.annual).pk, year)


def test_entitlement_is_granted_once_on_first_use(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    assert not LeaveLedgerEntry.objects.filter(employee_id=employee).exists()
    rows = {b.leave_type.code: b for b in services.balances_for(employee, 2031)}
    assert rows["AL"].entitlement == D("18.00") and rows["AL"].available == D("18.00")
    services.balances_for(employee, 2031)
    services.balances_for(employee, 2031)
    assert LeaveLedgerEntry.objects.filter(employee_id=employee, reason="entitlement").count() == 2
    assert not LeaveLedgerEntry.objects.filter(employee_id=employee, leave_type=lw.unpaid).exists()


def test_applying_reserves_days_and_pending_counts_as_used(lw: LeaveWorld) -> None:
    lw.apply("dina", 0, 4)
    assert balance(lw, "dina") == D("13.00")
    row = next(b for b in services.balances_for(lw.emp("dina"), 2031) if b.leave_type == lw.annual)
    assert row.used == D("5.00") and row.available == D("13.00")


def test_balance_is_the_sum_of_the_ledger(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 1)
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    entries = list(
        LeaveLedgerEntry.objects.filter(employee_id=lw.emp("dina"), leave_type=lw.annual)
    )
    assert sorted(e.reason for e in entries) == ["cancelled", "entitlement", "taken"]
    assert sum(e.delta for e in entries) == balance(lw, "dina") == D("18.00")


def test_cannot_overspend_unless_the_type_allows_it(lw: LeaveWorld) -> None:
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 0, 28)  # 21 working days of 18
    assert codes(info) == {"INSUFFICIENT_BALANCE"}
    assert not LeaveApplication.objects.exists()
    services.balances_for(lw.emp("dina"), 2031)
    assert balance(lw, "dina") == D("18.00")
    assert lw.apply("dina", 0, 28, leave_type=lw.unpaid).days == D("21.00")  # allow_negative
    assert balance(lw, "dina", lw.unpaid) == D("-21.00")


def test_exactly_the_remaining_balance_is_allowed(lw: LeaveWorld) -> None:
    services.adjust_balance(
        lw.emp("dina"), lw.annual.pk, 2031, "-13", "Used elsewhere", actor=SYSTEM_ACTOR
    )
    assert lw.apply("dina", 0, 4).days == D("5.00")
    assert balance(lw, "dina") == D("0.00")
    with pytest.raises(ValidationFailed):
        lw.apply("dina", 7, half_day=True)


def test_overlapping_applications_are_rejected(lw: LeaveWorld) -> None:
    lw.apply("dina", 1, 2)
    for start, end in ((0, 1), (2, 3), (1, 2), (0, 4)):
        with pytest.raises(ValidationFailed) as info:
            lw.apply("dina", start, end, leave_type=lw.sick)
        assert codes(info) == {"OVERLAP"}
    lw.apply("dina", 3, 3)  # the next day is free
    lw.apply("carol", 1, 2)  # somebody else is not affected


def test_closed_applications_do_not_block_the_dates(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 1, 2)
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    assert lw.apply("dina", 1, 2).days == D("2.00")


def test_year_boundaries_are_charged_to_each_year(lw: LeaveWorld) -> None:
    user = lw.user("dina")
    # Monday 30 Dec 2030 to Friday 3 Jan 2031: Mon, Tue in 2030; Wed, Thu, Fri in 2031.
    app = services.apply(
        user.employee_id,
        {"leave_type_id": str(lw.annual.pk), "start_date": "2030-12-30", "end_date": "2031-01-03"},
        user=user,
    )
    assert app.days == D("5.00")
    assert balance(lw, "dina", year=2030) == D("16.00")
    # 18 + 5 carried forward (capped) - 3 days
    assert balance(lw, "dina", year=2031) == D("20.00")
    services.cancel(app.pk, user=user, as_owner=True, as_manager=False)
    assert balance(lw, "dina", year=2030) == D("18.00")
    assert balance(lw, "dina", year=2031) == D("23.00")


def test_carry_forward_is_capped_and_granted_once(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    services.balances_for(employee, 2030)  # 18 days unused in 2030
    rows = {b.leave_type.code: b for b in services.balances_for(employee, 2031)}
    assert rows["AL"].carried == D("5.00") and rows["AL"].available == D("23.00")  # cap is 5
    services.balances_for(employee, 2031)
    assert (
        LeaveLedgerEntry.objects.filter(employee_id=employee, reason="carry_forward").count() == 1
    )
    assert rows["SL"].carried == D("0.00")  # Sick has no carry-forward


def test_carry_forward_takes_less_when_less_is_left(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    services.balances_for(employee, 2030)
    services.adjust_balance(employee, lw.annual.pk, 2030, "-16", "Used", actor=SYSTEM_ACTOR)
    rows = {b.leave_type.code: b for b in services.balances_for(employee, 2031)}
    assert rows["AL"].carried == D("2.00")


def test_no_carry_forward_without_a_previous_year_ledger(lw: LeaveWorld) -> None:
    rows = {b.leave_type.code: b for b in services.balances_for(lw.emp("dina"), 2031)}
    assert rows["AL"].carried == D("0.00")


def test_adjustments_need_a_reason_and_keep_the_balance_valid(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    entry = services.adjust_balance(
        employee, lw.annual.pk, 2031, "2.5", "Long service", actor=Actor()
    )
    assert entry.delta == D("2.50") and balance(lw, "dina") == D("20.50")
    for days, note in (("0", "x"), ("abc", "x"), ("1", ""), ("1.234", "x"), ("-99", "x")):
        with pytest.raises(ValidationFailed):
            services.adjust_balance(employee, lw.annual.pk, 2031, days, note, actor=SYSTEM_ACTOR)
    audit = AuditEntry.objects.get(action="leave_balance.adjust")
    assert audit.context["note"] == "Long service"


def test_ledger_entries_cannot_be_changed_by_the_runtime_role(lw: LeaveWorld) -> None:
    from django.conf import settings

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT has_table_privilege(%s, 'leave_leaveledgerentry', 'UPDATE'), "
            "has_table_privilege(%s, 'leave_leaveledgerentry', 'DELETE'), "
            "has_table_privilege(%s, 'leave_leaveledgerentry', 'INSERT')",
            [settings.ORGFLOW_DB_APP_ROLE] * 3,
        )
        assert cursor.fetchone() == (False, False, True)


# --- cancellation --------------------------------------------------------------------------------


def test_cancelling_a_pending_application_returns_the_days(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 4)
    assert balance(lw, "dina") == D("13.00")
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    app.refresh_from_db()
    assert app.status == "cancelled" and balance(lw, "dina") == D("18.00")
    request = ApprovalRequest.objects.get(pk=str(app.approval_request_id))
    assert request.status == "cancelled"
    assert AuditEntry.objects.filter(action="leave_application.cancel").exists()


def test_an_application_cannot_be_cancelled_twice(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    with pytest.raises(StateInvalid):
        services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    assert balance(lw, "dina") == D("18.00")  # returned once


def approve(app: LeaveApplication, approver: object) -> None:
    from orgflow.modules.approvals import services as approvals

    assert app.approval_request_id is not None
    approvals.decide(app.approval_request_id, approver, "approved")


def test_approved_future_leave_can_be_cancelled_by_the_employee_before_it_starts(
    lw: LeaveWorld,
) -> None:
    app = lw.apply("dina", 7, 8)  # next week
    approve(app, lw.user("carol"))
    app.refresh_from_db()
    assert app.status == "approved"
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    app.refresh_from_db()
    assert app.status == "cancelled" and balance(lw, "dina") == D("18.00")
    assert (
        ApprovalRequest.objects.get(pk=str(app.approval_request_id)).status == "approved"
    )  # history stays


def test_approved_leave_that_has_started_is_cut_short_by_hr_only(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 2)  # Mon-Wed, starts today
    approve(app, lw.user("carol"))
    with pytest.raises(PermissionDenied):
        services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    services.cancel(app.pk, user=lw.user("bob"), as_owner=False, as_manager=True)
    app.refresh_from_db()
    # It started today, so today stays taken and the two later days come back.
    assert app.status == "approved" and app.end_date == MONDAY and app.days == D("1.00")
    assert balance(lw, "dina") == D("17.00")
    assert AuditEntry.objects.filter(action="leave_application.shorten").count() == 1


def test_leave_that_started_earlier_ends_the_day_before_the_cancellation(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.common import clock

    app = lw.apply("dina", 0, 4)  # Mon-Fri, 5 days
    approve(app, lw.user("carol"))
    assert balance(lw, "dina") == D("13.00")
    on_wednesday = clock.now() + dt.timedelta(days=2)
    monkeypatch.setattr(clock, "now", lambda: on_wednesday)
    services.cancel(app.pk, user=lw.user("bob"), as_owner=False, as_manager=True)
    app.refresh_from_db()
    assert app.status == "approved" and app.end_date == MONDAY + dt.timedelta(days=1)
    assert app.days == D("2.00")  # Monday and Tuesday were taken
    assert balance(lw, "dina") == D("16.00")  # Wednesday to Friday come back
    # Cancelling again is refused: a single remaining day that already started has nothing to give.
    on_tuesday_end = on_wednesday  # still Wednesday: the leave ended Tuesday
    monkeypatch.setattr(clock, "now", lambda: on_tuesday_end)
    with pytest.raises(PermissionDenied):
        services.cancel(app.pk, user=lw.user("bob"), as_owner=False, as_manager=True)


def test_a_single_day_that_has_started_cannot_be_cancelled(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    approve(app, lw.user("carol"))
    with pytest.raises(StateInvalid):
        services.cancel(app.pk, user=lw.user("bob"), as_owner=False, as_manager=True)
    assert balance(lw, "dina") == D("17.00")


def test_approved_leave_that_is_over_cannot_be_cancelled(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.common import clock

    app = lw.apply("dina", 0, 1)
    approve(app, lw.user("carol"))
    later = clock.now() + dt.timedelta(days=10)
    monkeypatch.setattr(clock, "now", lambda: later)
    with pytest.raises(PermissionDenied):
        services.cancel(app.pk, user=lw.user("bob"), as_owner=False, as_manager=True)


def test_rejection_returns_the_days_and_resubmission_links_the_new_application(
    lw: LeaveWorld,
) -> None:
    from orgflow.modules.approvals import services as approvals

    app = lw.apply("dina", 0, 4)
    approvals.decide(app.approval_request_id, lw.user("carol"), "rejected", "Busy week")
    app.refresh_from_db()
    assert app.status == "rejected" and balance(lw, "dina") == D("18.00")
    new = services.resubmit(
        app.pk, {"start_date": day(7), "end_date": day(9)}, user=lw.user("dina")
    )
    assert new.resubmission_of_id == app.pk and new.days == D("3.00") and new.status == "pending"
    assert (
        ApprovalRequest.objects.get(pk=str(new.approval_request_id)).resubmission_of_id
        == app.approval_request_id
    )
    with pytest.raises(StateInvalid):
        services.resubmit(new.pk, {}, user=lw.user("dina"))  # only a rejected one


def test_approval_marks_the_application_approved_and_keeps_the_days(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 1)
    approve(app, lw.user("carol"))
    app.refresh_from_db()
    assert app.status == "approved" and balance(lw, "dina") == D("16.00")


# --- concurrency ---------------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_requests_cannot_both_spend_the_last_days(lw: LeaveWorld) -> None:
    services.adjust_balance(
        lw.emp("dina"), lw.annual.pk, 2031, "-13", "Used", actor=SYSTEM_ACTOR
    )  # 5 days left
    results: list[object] = []
    barrier = threading.Barrier(2)

    def attempt(start: int) -> None:
        try:
            barrier.wait(timeout=10)
            user = lw.user("dina")
            results.append(
                services.apply(
                    user.employee_id,
                    {
                        "leave_type_id": str(lw.annual.pk),
                        "start_date": day(start),
                        "end_date": day(start + 4),
                    },
                    user=user,
                )
            )
        except ValidationFailed as exc:
            results.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=attempt, args=(n,)) for n in (7, 14)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(type(r).__name__ for r in results) == ["LeaveApplication", "ValidationFailed"]
    assert balance(lw, "dina") == D("0.00")


# --- types, holidays and the module gate ---------------------------------------------------------


def test_leave_types_validate_and_stay_unique(lw: LeaveWorld) -> None:
    from orgflow.common.errors import Conflict

    with pytest.raises(Conflict):
        services.create_type({"name": "annual", "code": "ZZ"})
    with pytest.raises(Conflict):
        services.create_type({"name": "Other", "code": "al"})
    for bad in (
        {"name": ""},
        {"name": "X", "code": "X", "annual_days": "-1"},
        {"name": "X", "code": "X", "color": 9},
    ):
        with pytest.raises(ValidationFailed):
            services.create_type(bad)


def test_a_used_type_cannot_be_deleted_but_can_be_made_inactive(lw: LeaveWorld) -> None:
    lw.apply("dina", 0)
    with pytest.raises(DependencyViolation):
        services.delete_type(lw.annual.pk)
    services.update_type(lw.annual.pk, {"is_active": False})
    with pytest.raises(ValidationFailed) as info:
        lw.apply("carol", 1)
    assert codes(info) == {"TYPE_INACTIVE"}
    spare = services.create_type({"name": "Spare", "code": "SP"})
    services.delete_type(spare.pk)


def test_holidays_are_unique_per_date(lw: LeaveWorld) -> None:
    from orgflow.common.errors import Conflict

    holiday = services.create_holiday({"date": "2031-05-01", "name": "Labour day"})
    with pytest.raises(Conflict):
        services.create_holiday({"date": "2031-05-01", "name": "Again"})
    services.update_holiday(holiday.pk, {"name": "May day"})
    services.delete_holiday(holiday.pk)
    assert not Holiday.objects.filter(date="2031-05-01").exists()


def test_services_refuse_to_run_when_leave_is_disabled(lw: LeaveWorld) -> None:
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    user = lw.user("dina")
    with pytest.raises(ModuleDisabled):
        services.apply(
            user.employee_id,
            {"leave_type_id": str(lw.annual.pk), "start_date": day(0), "end_date": day(0)},
            user=user,
        )
    with pytest.raises(ModuleDisabled):
        services.create_type({"name": "X", "code": "X"})


def test_every_write_is_audited(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    services.cancel(app.pk, user=lw.user("dina"), as_owner=True, as_manager=False)
    actions = set(AuditEntry.objects.values_list("action", flat=True))
    assert {
        "leave_type.create",
        "leave_application.create",
        "leave_application.cancel",
        "approval.submit",
        "approval.cancel",
    } <= actions


# --- reports -------------------------------------------------------------------------------------


def test_report_counts_days_per_department_and_type(lw: LeaveWorld) -> None:
    approve(lw.apply("dina", 0, 1), lw.user("carol"))  # Mobile, 2 days
    approve(lw.apply("carol", 0), lw.user("alice"))  # Backend, 1 day
    lw.apply("dina", 14, 14, leave_type=lw.unpaid)  # still pending
    report = reports.summary(
        services_queryset(), dt.date(2031, 3, 1), dt.date(2031, 3, 31), "approved"
    )
    rows = {(r["department"]["name"], r["leave_type"]["name"]): r["days"] for r in report["rows"]}
    assert rows == {("Mobile", "Annual"): D("2.00"), ("Backend", "Annual"): D("1.00")}
    assert report["total_days"] == D("3.00")
    everything = reports.summary(
        services_queryset(), dt.date(2031, 3, 1), dt.date(2031, 3, 31), "all"
    )
    assert everything["total_days"] == D("4.00")


def services_queryset() -> QuerySet[LeaveApplication]:
    from orgflow.modules.leave import selectors

    return selectors.applications()


def test_report_counts_only_the_days_inside_the_period(lw: LeaveWorld) -> None:
    approve(lw.apply("dina", 0, 4), lw.user("carol"))  # Mon 3 .. Fri 7 March
    report = reports.summary(
        services_queryset(), dt.date(2031, 3, 5), dt.date(2031, 3, 31), "approved"
    )
    assert report["total_days"] == D("3.00")


def test_csv_export_neutralizes_formulas(lw: LeaveWorld) -> None:
    from orgflow.modules.organization import interface as org

    org.update_department(lw.w.departments["Mobile"].pk, {"name": "=HYPERLINK(1)"})
    approve(lw.apply("dina", 0), lw.user("carol"))
    report = reports.summary(
        services_queryset(), dt.date(2031, 3, 1), dt.date(2031, 3, 31), "approved"
    )
    text = reports.to_csv(report)
    assert text.splitlines()[0] == "Department,Leave type,Days,Applications"
    assert "'=HYPERLINK(1)" in text and ",=HYPERLINK" not in text
    assert text.splitlines()[-1].startswith("Total,,1.00")


# --- demo data -----------------------------------------------------------------------------------


def test_seed_demo_leave_creates_types_and_holidays_once_and_enables_nothing(db: None) -> None:
    from django.core.management import call_command

    from orgflow.modules.leave.models import LeaveType
    from orgflow.modules.modules.interface import current

    out = io.StringIO()
    call_command("seed_demo_leave", stdout=out)
    types = {t.name: t for t in LeaveType.objects.all()}
    assert set(types) == {"Annual", "Sick", "Casual", "Unpaid"}
    assert types["Annual"].annual_days == D("18") and types["Annual"].carry_forward_max == D("5")
    assert types["Sick"].annual_days == D("14") and types["Casual"].allows_half_day
    assert not types["Unpaid"].paid
    year = dt.date.today().year
    # The Bangladesh public holidays of this and of next year.
    assert {h.date.year for h in Holiday.objects.all()} == {year, year + 1}
    names = set(Holiday.objects.values_list("name", flat=True))
    assert {
        "Independence Day",
        "Victory Day",
        "May Day",
        "Pohela Boishakh (Bengali New Year)",
    } <= names
    assert Holiday.objects.filter(date=dt.date(year + 1, 3, 26)).exists()
    holidays = Holiday.objects.count()
    assert holidays >= 12
    assert not current().state.is_module_enabled("leave")
    call_command("seed_demo_leave", stdout=out)  # tables are not empty: nothing more is created
    assert LeaveType.objects.count() == 4 and Holiday.objects.count() == holidays
    assert "Created 0 leave types and 0 holidays" in out.getvalue()


def test_seed_demo_data_runs_the_leave_seed(db: None) -> None:
    from django.core.management import call_command

    from orgflow.modules.leave.models import LeaveType

    call_command("seed_demo_data", employees=12, stdout=io.StringIO())
    assert LeaveType.objects.count() == 4


def test_seed_demo_leave_refuses_to_run_in_production(db: None, settings: Any) -> None:
    from django.core.management import CommandError, call_command

    settings.ORGFLOW_ENV = "production"
    with pytest.raises(CommandError):
        call_command("seed_demo_leave")
