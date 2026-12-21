"""Fixes from the Phase 3 review: the placement of a month, dead calculations, lock order, scoped
data, the PDF layout, finalized inputs, self-service pay work in the audit and run creation."""

from decimal import Decimal
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common.errors import Conflict
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.jobs.models import Job
from orgflow.modules.payroll import config, inputs, payslips, reports, runs
from orgflow.modules.payroll.models import PayrollPeriod, PayrollRun, RunLine
from orgflow.modules.people import interface as people
from tests.pay_world import FEB, PayWorld, V
from tests.test_payroll_api import outsider, post, run_jobs
from tests.test_pdf import strings

D = Decimal


# --- S4: where the person worked in the month ----------------------------------------------------


def test_reports_payslips_and_lines_keep_the_placement_of_the_month(pw: PayWorld) -> None:
    run = pw.new_run()
    runs.finalize_run(run.pk)
    dina = pw.emp("dina")
    assert pw.line(run, "dina").department_name == "Mobile"
    people.transfer_employee(
        dina.pk,
        department_id=pw.lw.w.departments["Finance"].pk,
        branch_id=pw.lw.w.branches["Plant"].pk,
    )
    from django.db.models import Q

    summary = reports.run_summary(run, Q(), "department")
    names = {row["department"]["name"] for row in summary["rows"]}
    assert "Mobile" in names and "Finance" in names  # Fin works in Finance; Dina is not added
    by_name = {r["department"]["name"]: r["employees"] for r in summary["rows"]}
    assert by_name["Mobile"] == 1 and by_name["Finance"] == 1  # Dina is counted in Mobile
    lines = reports.lines_report(run, Q())["rows"]
    row = next(r for r in lines if r["code"] == "E4")
    assert (row["department"], row["branch"]) == ("Mobile", "HQ")
    body = pw.officer().get(f"{V}payroll/runs/{run.pk}/lines?q=Dina").json()["results"][0]
    assert body["employee"]["department"]["name"] == "Mobile"
    assert body["employee"]["branch"]["name"] == "HQ"
    line = RunLine.objects.select_related("run__period", "employee").get(pk=pw.line(run, "dina").pk)
    text = strings(payslips.render_pdf(line))
    assert "Mobile" in text and "HQ" in text and "Finance" not in text


def test_a_filter_by_department_uses_the_placement_of_the_month(pw: PayWorld) -> None:
    run = pw.new_run()
    people.transfer_employee(pw.emp("dina").pk, department_id=pw.lw.w.departments["Finance"].pk)
    officer = pw.officer()
    mobile = pw.lw.w.departments["Mobile"].pk
    found = officer.get(f"{V}payroll/runs/{run.pk}/lines?department={mobile}").json()
    assert [r["employee"]["employee_code"] for r in found["results"]] == ["E4"]


# --- S9: a long name cannot run into the right-hand labels --------------------------------------


def test_long_values_wrap_inside_the_value_column(pw: PayWorld) -> None:
    from orgflow.common import pdf
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=pw.emp("dina").pk).update(
        first_name="W" * 100, last_name="", job_title="M" * 100
    )
    run = pw.new_run()
    line = RunLine.objects.select_related("run__period", "employee").get(pk=pw.line(run, "dina").pk)
    shown = [t for t in strings(payslips.render_pdf(line)) if t.startswith("WW")]
    assert len(shown) > 1 and "".join(shown) == "W" * 100
    # A4 less two 15 mm margins, two columns, a 95 pt label and an 8 pt gap.
    column = (pdf.A4[0] - 2 * 15 * pdf.MM) / 2 - 95 - 8
    assert all(pdf.text_width(t, 9, bold=True) <= column for t in shown)


# --- S5: a run never stays "calculating" for good ------------------------------------------------


def test_a_calculation_whose_job_ended_can_be_calculated_again_or_discarded(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runs, "SYNC_LIMIT", 2)
    clerk, _ = outsider(pw)
    run = post(clerk, "payroll/runs", {"year": 2031, "month": 2}).json()
    assert post(clerk, f"payroll/runs/{run['id']}/calculate").status_code == 202
    # The job is still queued: the run is busy.
    assert post(clerk, f"payroll/runs/{run['id']}/calculate").status_code == 409
    # The job ends without the task reporting back (recovered as failed, or skipped by a gate).
    Job.objects.filter(task="payroll.calculate_run").update(status="failed", last_error="gone")
    assert clerk.get(f"{V}payroll/runs/{run['id']}").json()["status"] == "calculating"
    assert runs.reconcile_calculating() == 1
    again = clerk.get(f"{V}payroll/runs/{run['id']}").json()
    assert again["status"] == "draft" and "did not finish" in again["calculation_error"]
    assert runs.reconcile_calculating() == 0
    # Without the periodic task, a recalculation request or a discard takes the run over by itself.
    assert post(clerk, f"payroll/runs/{run['id']}/calculate").status_code == 202
    Job.objects.filter(task="payroll.calculate_run").update(status="skipped")
    assert clerk.delete(f"{V}payroll/runs/{run['id']}").status_code == 204


def test_the_reconciler_is_a_periodic_task_of_payroll() -> None:
    from orgflow.modules.jobs import registry

    spec = registry.get("payroll.reconcile_runs")
    assert spec is not None and spec.module == "payroll" and spec.feature == "payroll.runs"


# --- S6: the lock order and runs that are still calculating -------------------------------------


def test_a_change_during_a_background_calculation_marks_the_run_stale(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runs, "SYNC_LIMIT", 2)
    run = runs.create_run(2031, 2)
    runs.request_calculation(run.pk)
    assert PayrollRun.objects.get(pk=run.pk).status == "calculating"
    inputs.save_manual(
        inputs.get_or_create_period(2031, 2),
        [{"employee_id": str(pw.emp("dina").pk), "absent_days": "1"}],
        allowed=lambda e: True,
    )
    assert PayrollRun.objects.get(pk=run.pk).stale is True
    # The calculation that reads the new input clears the mark when it finishes.
    assert run_jobs() >= 1
    done = PayrollRun.objects.get(pk=run.pk)
    assert done.status == "calculated" and done.stale is False
    assert pw.line(done, "dina").absent_days == D("1")


def test_every_path_locks_the_month_before_its_run() -> None:
    """``_locked`` (finalize, calculate, adjustments, discard) takes the period first, like the
    input and import paths that mark runs stale while holding the period."""
    import inspect

    source = inspect.getsource(runs._locked)
    assert source.index("PayrollPeriod") < source.index("PayrollRun.objects")


# --- S7, S8: scoped viewers and the run list ----------------------------------------------------


def test_a_scoped_viewer_does_not_see_skipped_people_outside_the_scope(pw: PayWorld) -> None:
    for code, name, dept in (("S1", "Inside", "Backend"), ("S2", "Outside", "Finance")):
        people.create_employee(
            {
                "employee_code": code,
                "first_name": name,
                "department_id": pw.lw.w.departments[dept].pk,
                "branch_id": pw.lw.w.branches["HQ"].pk,
                "manager_id": pw.emp("alice").pk if dept == "Backend" else None,
            }
        )
    run = pw.new_run()
    assert {s["code"] for s in run.snapshot["skipped"]} == {"S1", "S2"}
    full = pw.officer().get(f"{V}payroll/runs/{run.pk}").json()
    assert {s["code"] for s in full["skipped"]} == {"S1", "S2"}
    alice = pw.client("alice", ("payroll.run.view", "reports"))
    scoped = alice.get(f"{V}payroll/runs/{run.pk}").json()
    assert {s["code"] for s in scoped["skipped"]} == {"S1"}


def test_the_run_list_runs_the_same_queries_for_any_number_of_runs(pw: PayWorld) -> None:
    officer = pw.officer()
    alice = pw.client("alice", ("payroll.run.view", "reports"))
    pw.new_run()

    def count(client: Any) -> int:
        with CaptureQueriesContext(connection) as captured:
            assert client.get(f"{V}payroll/runs").status_code == 200
        return len(captured)

    small = (count(officer), count(alice))
    for month in (3, 4, 5, 6):
        runs.calculate_now(runs.create_run(2031, month).pk)
    assert (count(officer), count(alice)) == small
    body = alice.get(f"{V}payroll/runs").json()["results"]
    assert len(body) == 5 and all(r["employee_count"] == 2 for r in body)  # Alice and Carol


def test_the_run_list_reports_payslip_progress_per_run(pw: PayWorld) -> None:
    run = pw.new_run()
    runs.finalize_run(run.pk)
    runs.request_publish(run.pk, user=pw.user("bob"))
    pw.officer("bob")
    run_jobs()
    row = pw.officer().get(f"{V}payroll/runs").json()["results"][0]
    assert row["payslips"] == {"total": 5, "published": 5, "pending": 0}


# --- S10: a finalized month shows what its run used ---------------------------------------------


def test_a_finalized_months_input_grid_shows_the_values_the_run_used(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.test_payroll_inputs import fake_attendance

    fake_attendance(monkeypatch, {"dina": {"absent_days": 3}}, pw)
    run = pw.new_run()
    runs.finalize_run(run.pk)
    from orgflow.modules.payroll import providers

    later = {pw.emp("dina").pk: {"absent_days": 9}}  # the module changes its mind
    monkeypatch.setitem(
        providers._attendance,
        "attendance",
        providers._Registered("attendance", None, lambda ids, start, end: later),
    )
    row = pw.officer().get(f"{V}payroll/periods/{FEB}/inputs?q=Dina").json()["results"][0]
    assert row["values"] == {"absent_days": "3.00"} and row["sources"] == {
        "absent_days": "attendance"
    }
    assert row["by_source"]["attendance"] == {"absent_days": "3.00"}


# --- S11, S1: pay inputs are masked, own-pay work is a security entry ---------------------------


def test_pay_inputs_are_masked_in_the_audit_log(pw: PayWorld) -> None:
    inputs.save_manual(
        inputs.get_or_create_period(2031, 2),
        [{"employee_id": str(pw.emp("dina").pk), "absent_days": "7.5", "overtime_hours": "13"}],
        allowed=lambda e: True,
    )
    entry = AuditEntry.objects.filter(action="payroll_input.update").latest("at")
    assert "7.5" not in str(entry.changes) and "13" not in str(entry.changes)
    assert entry.changes["absent_days"]["masked"] is True


def test_work_on_your_own_pay_is_recorded_as_a_security_entry(pw: PayWorld) -> None:
    clerk, user = outsider(pw)
    own = user.employee
    config.assign_salary(
        own.pk,
        {
            "structure_id": str(pw.structure.pk),
            "basic": "50000",
            "effective_from": "2030-01-01",
        },
        user=user,
    )
    run = runs.create_run(2031, 2)
    runs.calculate_now(run.pk)
    runs.add_adjustment(
        run.pk,
        {"employee_id": str(own.pk), "kind": "earning", "label": "Bonus", "amount": "10"},
        user=user,
    )
    runs.add_adjustment(
        run.pk,
        {
            "employee_id": str(pw.emp("dina").pk),
            "kind": "earning",
            "label": "Bonus",
            "amount": "10",
        },
        user=user,
    )
    own_salary = AuditEntry.objects.get(action="employee_salary.assign", context__own_record=True)
    assert own_salary.severity == "security"
    adds = AuditEntry.objects.filter(action="payroll_adjustment.add")
    assert {a.severity for a in adds} == {"info", "security"}
    # Work on somebody else's pay stays an ordinary entry.
    other = AuditEntry.objects.filter(action="employee_salary.assign").exclude(pk=own_salary.pk)
    assert other.exists() and all(e.severity != "security" for e in other)


# --- S14 ----------------------------------------------------------------------------------------


def test_two_requests_starting_the_same_month_get_a_conflict_not_a_crash(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    runs.create_run(2031, 2)
    # The second request passed the existence check before the first one committed.
    real = PayrollRun.objects.filter
    state = {"first": True}

    class Racy:
        def exists(self) -> bool:
            return False

    def filter_(*args: Any, **kwargs: Any) -> Any:
        if state["first"] and kwargs.keys() == {"period"}:
            state["first"] = False
            return Racy()
        return real(*args, **kwargs)

    monkeypatch.setattr(PayrollRun.objects, "filter", filter_)
    with pytest.raises(Conflict):
        runs.create_run(2031, 2)


def test_month_over_month_percentages_round_half_up() -> None:
    assert reports.change_percent(D("200.01"), D("200.00")) == D("0.01")  # 0.005 -> 0.01
    assert reports.change_percent(D("199.99"), D("200.00")) == D("-0.01")
    assert reports.change_percent(D("200.03"), D("200.00")) == D("0.02")  # 0.015 -> 0.02
    assert reports.change_percent(D("10"), D("0")) is None


def test_the_period_of_a_new_run_is_open_and_discarding_reopens_it(pw: PayWorld) -> None:
    run = pw.new_run()
    assert PayrollPeriod.objects.get(year=2031, month=2).status == "calculated"
    runs.discard_run(run.pk)
    assert PayrollPeriod.objects.get(year=2031, month=2).status == "open"


# --- SF-1: a change made while a run is being calculated is never lost ---------------------------


@pytest.mark.django_db(transaction=True)
def test_a_salary_change_waits_for_a_calculation_in_progress_and_marks_the_result_stale(
    pw: PayWorld,
) -> None:
    """The first calculation of a draft run clears ``stale`` when it commits. A change made
    meanwhile must wait for it and then mark the finished run, or the old pay could be final."""
    import threading

    from django.db import connections, transaction

    run = runs.create_run(2031, 2)
    holding, release = threading.Event(), threading.Event()
    marked = threading.Event()
    errors: list[BaseException] = []

    def calculation() -> None:
        try:
            with transaction.atomic():
                locked = PayrollRun.objects.select_for_update().get(pk=run.pk)
                holding.set()
                assert release.wait(timeout=10)
                locked.status = PayrollRun.Status.CALCULATED
                locked.stale = False
                locked.save()
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connections.close_all()

    def change() -> None:
        try:
            with transaction.atomic():
                config.mark_stale()
            marked.set()
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connections.close_all()

    first = threading.Thread(target=calculation)
    first.start()
    assert holding.wait(timeout=10)
    second = threading.Thread(target=change)
    second.start()
    assert not marked.wait(timeout=1.0)  # it waits for the calculation's lock
    release.set()
    first.join(timeout=15)
    second.join(timeout=15)
    assert not errors
    done = PayrollRun.objects.get(pk=run.pk)
    assert done.status == "calculated" and done.stale is True


def test_marking_stale_covers_calculated_and_calculating_runs_and_skips_final_ones(
    pw: PayWorld,
) -> None:
    calculated = pw.new_run()
    PayrollRun.objects.filter(pk=calculated.pk).update(stale=True)  # already stale: stays stale
    other = runs.create_run(2031, 3)
    config.mark_stale()
    assert PayrollRun.objects.get(pk=calculated.pk).stale is True
    assert PayrollRun.objects.get(pk=other.pk).stale is False  # a draft has nothing to go stale
    PayrollRun.objects.filter(pk=other.pk).update(status="calculating")
    config.mark_stale()
    assert PayrollRun.objects.get(pk=other.pk).stale is True
    PayrollRun.objects.filter(pk=other.pk).update(status="draft", stale=False)
    PayrollRun.objects.filter(pk=calculated.pk).update(stale=False)
    runs.finalize_run(calculated.pk)
    config.mark_stale()
    assert PayrollRun.objects.get(pk=calculated.pk).stale is False
