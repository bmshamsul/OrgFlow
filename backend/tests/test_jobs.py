"""The jobs platform service: background-jobs.md section 7, acceptance tests 2 to 8."""

import datetime as dt
import threading
from collections import Counter
from typing import Any

import pytest
from django.db import connection, connections, transaction
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.common.errors import ModuleDisabled, ValidationFailed
from orgflow.modules.accounts import sessions
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.jobs import registry, services
from orgflow.modules.jobs.interface import PermanentError, TransientError, enqueue, periodic, task
from orgflow.modules.jobs.models import Job, PeriodicRun
from orgflow.modules.jobs.worker import Worker
from orgflow.modules.modules import services as module_services
from tests.attendance_world import AttWorld
from tests.leave_world import LeaveWorld

V = "/api/v1/"
NOW = dt.datetime(2031, 3, 3, 8, 0, tzinfo=dt.UTC)
RAN: Counter[str] = Counter()
RAN_LOCK = threading.Lock()
BEHAVIOUR: dict[str, Any] = {}


@task("test.count", module="files", max_attempts=1)
def _count(n: str = "") -> None:
    with RAN_LOCK:
        RAN[n] += 1


@task("test.flaky", module="files", max_attempts=3, backoff=dt.timedelta(seconds=10))
def _flaky(n: str = "") -> None:
    RAN[f"flaky-{n}"] += 1
    raise TransientError("the gateway is down")


@task("test.invalid", module="files", max_attempts=5)
def _invalid(n: str = "") -> None:
    RAN[f"invalid-{n}"] += 1
    raise PermanentError("the record is invalid")


@task("test.crash", module="files", max_attempts=5)
def _crash(n: str = "") -> None:
    RAN[f"crash-{n}"] += 1
    raise RuntimeError("a bug")


@task("test.sick", module="attendance", feature="attendance.checkin", max_attempts=1)
def _sick(n: str = "") -> None:
    RAN[f"sick-{n}"] += 1


@periodic(every=dt.timedelta(hours=1))
@task("test.hourly", module="files", max_attempts=1)
def _hourly() -> int:
    RAN["hourly"] += 1
    return 1


@pytest.fixture(autouse=True)
def _reset() -> Any:
    RAN.clear()
    BEHAVIOUR.clear()
    yield


@pytest.fixture
def at(monkeypatch: pytest.MonkeyPatch) -> Any:
    def move(moment: dt.datetime) -> dt.datetime:
        monkeypatch.setattr(clock, "now", lambda: moment)
        return moment

    move(NOW)
    return move


def only_jobs_of(*names: str) -> None:
    """The test tasks only: periodic tasks of real modules stay out of the way."""
    Job.objects.exclude(task__in=names).delete()


# --- 2. enqueue joins the caller's transaction -------------------------------------------------


@pytest.mark.django_db
def test_enqueue_rolls_back_with_the_callers_transaction(at: Any) -> None:
    with pytest.raises(RuntimeError), transaction.atomic():
        enqueue("test.count", {"n": "a"}, module="files")
        raise RuntimeError("the business change failed")
    assert not Job.objects.filter(task="test.count").exists()
    with transaction.atomic():
        enqueue("test.count", {"n": "b"}, module="files")
    assert Job.objects.filter(task="test.count").count() == 1


@pytest.mark.django_db
def test_enqueue_refuses_unknown_tasks_secrets_and_the_wrong_module(at: Any) -> None:
    with pytest.raises(ValidationFailed):
        enqueue("no.such.task", module="files")
    with pytest.raises(ValidationFailed):
        enqueue("test.count", {"api_key": "abc"}, module="files")
    with pytest.raises(ValidationFailed):
        enqueue("test.count", {"blob": "x" * 5000}, module="files")
    with pytest.raises(ValidationFailed):
        enqueue("test.count", module="approvals")


# --- 3. two workers, many jobs: each runs exactly once ------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_workers_run_each_of_1000_jobs_exactly_once(at: Any) -> None:
    only_jobs_of()
    Job.objects.bulk_create(
        [
            Job(task="test.count", module="files", args={"n": str(i)}, run_at=NOW, max_attempts=1)
            for i in range(1000)
        ]
    )
    errors: list[BaseException] = []

    def work() -> None:
        try:
            worker = Worker()
            while worker.run_one():
                pass
        except BaseException as exc:  # reported by the main thread
            errors.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=work) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=300)
    assert not errors, errors
    assert sum(RAN.values()) == 1000
    assert set(RAN.values()) == {1}, "a job ran twice"
    assert Job.objects.filter(status="succeeded").count() == 1000


@pytest.mark.django_db
def test_jobs_with_the_same_lock_never_run_together(at: Any) -> None:
    only_jobs_of()
    second_ = dt.timedelta(seconds=1)
    a = enqueue(
        "test.count", {"n": "1"}, module="files", lock="resource:1", run_at=NOW - 3 * second_
    )
    b = enqueue(
        "test.count", {"n": "2"}, module="files", lock="resource:1", run_at=NOW - 2 * second_
    )
    c = enqueue("test.count", {"n": "3"}, module="files", lock="resource:2", run_at=NOW - second_)
    first = services.claim()
    second = services.claim()
    third = services.claim()
    assert first is not None and first.pk == a.pk
    assert second is not None and second.pk == c.pk  # b waits for a: same lock
    assert third is None
    services.run(first)
    again = services.claim()
    assert again is not None and again.pk == b.pk


# --- 4. a killed worker: stale heartbeat recovery -----------------------------------------------


@pytest.mark.django_db
def test_a_job_left_running_by_a_killed_worker_is_retried(at: Any) -> None:
    only_jobs_of()
    job = enqueue("test.count", {"n": "k"}, module="files")
    Job.objects.filter(pk=job.pk).update(max_attempts=3)
    claimed = services.claim()
    assert claimed is not None  # the worker "dies" here: no result is written
    assert services.recover_stale(stale_after=dt.timedelta(minutes=2)) == 0  # heartbeat is fresh
    at(NOW + dt.timedelta(minutes=3))  # no heartbeat for 3 minutes
    assert services.recover_stale(stale_after=dt.timedelta(minutes=2)) == 1
    job.refresh_from_db()
    assert job.status == "queued" and job.attempts == 1
    assert services.run_next()
    job.refresh_from_db()
    assert job.status == "succeeded" and job.attempts == 2
    assert RAN["k"] == 1  # the task body ran once: the first run never got that far


@pytest.mark.django_db
def test_a_late_result_from_the_old_worker_cannot_overwrite_the_new_run(at: Any) -> None:
    only_jobs_of()
    job = enqueue("test.count", {"n": "late"}, module="files")
    Job.objects.filter(pk=job.pk).update(max_attempts=3)
    old = services.claim()
    assert old is not None
    at(NOW + dt.timedelta(minutes=5))
    services.recover_stale(stale_after=dt.timedelta(minutes=2))
    new = services.claim()
    assert new is not None and new.attempts == 2
    assert services.run(old) == "succeeded"  # reports, but the row now belongs to attempt 2
    job.refresh_from_db()
    assert job.status == "running" and job.attempts == 2
    services.run(new)
    job.refresh_from_db()
    assert job.status == "succeeded"


@pytest.mark.django_db
def test_a_job_that_keeps_killing_workers_ends_as_failed(at: Any) -> None:
    only_jobs_of()
    job = enqueue("test.count", {"n": "x"}, module="files")  # max_attempts = 1
    services.claim()
    at(NOW + dt.timedelta(minutes=10))
    services.recover_stale(stale_after=dt.timedelta(minutes=2))
    job.refresh_from_db()
    assert job.status == "failed" and "worker stopped" in job.last_error


# --- 5. retries and backoff ---------------------------------------------------------------------


@pytest.mark.django_db
def test_transient_failures_retry_with_backoff_and_stop_at_the_maximum(at: Any) -> None:
    only_jobs_of()
    job = enqueue("test.flaky", {"n": "1"}, module="files")
    delays = []
    for attempt in (1, 2):
        assert services.run_next()
        job.refresh_from_db()
        assert job.status == "queued" and job.attempts == attempt
        delays.append(job.run_at - NOW)
        assert not services.run_next()  # not due yet
        at(job.run_at)
    assert delays == [dt.timedelta(seconds=10), dt.timedelta(seconds=30)]  # relative to each run
    assert services.run_next()
    job.refresh_from_db()
    assert job.status == "failed" and job.attempts == 3
    assert "the gateway is down" in job.last_error
    assert RAN["flaky-1"] == 3


@pytest.mark.django_db
def test_permanent_failures_do_not_retry(at: Any) -> None:
    only_jobs_of()
    for name in ("test.invalid", "test.crash"):
        enqueue(name, {"n": "1"}, module="files")
    assert services.run_next() and services.run_next()
    assert RAN["invalid-1"] == 1 and RAN["crash-1"] == 1
    assert set(Job.objects.values_list("status", flat=True)) == {"failed"}
    assert Job.objects.get(task="test.crash").attempts == 1


def test_backoff_doubles_and_is_capped() -> None:
    spec = registry.get("test.flaky")
    assert spec is not None
    assert registry.retry_delay(spec, 1) == dt.timedelta(seconds=10)
    assert registry.retry_delay(spec, 4) == dt.timedelta(seconds=80)
    assert registry.retry_delay(spec, 30) == registry.MAX_BACKOFF


# --- 6. periodic tasks catch up from data -------------------------------------------------------


@pytest.mark.django_db
def test_a_periodic_task_runs_once_per_interval_and_catches_up_once(at: Any) -> None:
    only_jobs_of()
    worker = Worker()
    worker.housekeeping()
    assert Job.objects.filter(task="test.hourly", status="queued").count() == 1
    worker.drain()
    assert RAN["hourly"] == 1
    worker.housekeeping()  # nothing is due yet
    assert Job.objects.filter(task="test.hourly").count() == 1
    at(NOW + dt.timedelta(minutes=59))
    worker.housekeeping()
    assert Job.objects.filter(task="test.hourly").count() == 1
    # The worker is stopped for a day and a bit, then restarted: one run, not twenty-five.
    at(NOW + dt.timedelta(hours=25))
    worker.housekeeping()
    worker.housekeeping()
    assert Job.objects.filter(task="test.hourly", status="queued").count() == 1
    worker.drain()
    assert RAN["hourly"] == 2
    assert PeriodicRun.objects.get(task="test.hourly").last_enqueued_at == NOW + dt.timedelta(
        hours=25
    )


@pytest.mark.django_db
def test_two_workers_do_not_schedule_the_same_period_twice(at: Any) -> None:
    only_jobs_of()
    services.schedule_due()
    services.schedule_due()
    assert Job.objects.filter(task="test.hourly").count() == 1


def test_every_periodic_task_is_declared_by_a_module_that_exists() -> None:
    names = {t.name for t in registry.periodic_tasks()}
    assert {
        "approvals.reroute_unavailable",
        "approvals.remind_waiting",
        "attendance.auto_close",
        "attendance.checkout_reminders",
        "files.purge_unlinked",
        "hr.onboarding_reminders",
        "hr.document_expiry_reminders",
        "jobs.prune",
    } <= names


# --- 7. a disabled module -----------------------------------------------------------------------


@pytest.mark.django_db
def test_disabled_module_refuses_enqueue_skips_queued_jobs_and_keeps_periodic_tasks_inert(
    aw: AttWorld,
) -> None:
    only_jobs_of()
    enqueue("test.sick", {"n": "1"}, module="attendance")
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    with pytest.raises(ModuleDisabled):
        enqueue("test.sick", {"n": "2"}, module="attendance")
    Worker().housekeeping()
    assert not Job.objects.filter(task__startswith="attendance.").exists()  # periodic is inert
    Worker().drain()
    job = Job.objects.get(task="test.sick")
    assert job.status == "skipped" and job.last_error == "MODULE_DISABLED"
    assert RAN["sick-1"] == 0
    # Re-enabling works; the skipped job is not replayed.
    module_services.set_module("attendance", True, actor=SYSTEM_ACTOR)
    enqueue("test.sick", {"n": "3"}, module="attendance")
    assert services.run_next()
    assert RAN["sick-3"] == 1 and RAN["sick-1"] == 0


@pytest.mark.django_db
def test_a_disabled_feature_skips_with_its_reason(aw: AttWorld) -> None:
    only_jobs_of()
    enqueue("test.sick", {"n": "f"}, module="attendance")
    module_services.set_feature("attendance.checkin", False, actor=SYSTEM_ACTOR)
    services.run_next()
    job = Job.objects.get(task="test.sick")
    assert job.status == "skipped" and job.last_error == "FEATURE_DISABLED"


# --- 8. failed jobs: list and retry -------------------------------------------------------------


def client_for(lw: LeaveWorld, name: str, *grants: tuple[str, str]) -> APIClient:
    lw.grant(name, *grants)
    client = APIClient()
    pair = sessions.start_token_family(lw.user(name))
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return client


@pytest.mark.django_db
def test_a_failed_job_is_listed_with_its_error_and_can_be_retried(lw: LeaveWorld) -> None:
    only_jobs_of()
    enqueue("test.crash", {"n": "7"}, module="files")
    services.run_next()
    admin = client_for(lw, "alice", ("jobs.failed.view", "organization"))
    body = admin.get(f"{V}jobs/failed").json()
    assert body["count"] == 1
    item = body["results"][0]
    assert item["task"] == "test.crash" and "a bug" in item["last_error"]
    assert item["args"] == {"n": "7"}
    # Viewing is not retrying.
    assert admin.post(f"{V}jobs/failed/{item['id']}/retry").status_code == 403
    both = client_for(
        lw, "bob", ("jobs.failed.view", "organization"), ("jobs.failed.retry", "organization")
    )
    reply = both.post(f"{V}jobs/failed/{item['id']}/retry")
    assert reply.status_code == 200
    job = Job.objects.get(pk=item["id"])
    assert job.status == "queued" and job.attempts == 0
    assert AuditEntry.objects.filter(action="job.retry", entity_id=str(job.pk)).exists()
    # Not failed any more: a second retry is a 404, and so is an unknown id.
    assert both.post(f"{V}jobs/failed/{item['id']}/retry").status_code == 404
    assert both.post(f"{V}jobs/failed/not-a-uuid/retry").status_code == 404
    assert both.get(f"{V}jobs/failed").json()["count"] == 0


@pytest.mark.django_db
def test_failed_jobs_need_the_permission(lw: LeaveWorld) -> None:
    nobody = client_for(lw, "dina", ("people.employee.view", "own"))
    assert nobody.get(f"{V}jobs/failed").status_code == 403
    assert APIClient().get(f"{V}jobs/failed").status_code == 401


def test_the_administrator_baseline_holds_both_jobs_permissions() -> None:
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE

    assert {"jobs.failed.view", "jobs.failed.retry"} <= set(ADMINISTRATOR_BASELINE)


# --- housekeeping -------------------------------------------------------------------------------


@pytest.mark.django_db
def test_prune_removes_old_finished_jobs_only(at: Any) -> None:
    only_jobs_of()
    old = NOW - dt.timedelta(days=30)
    Job.objects.bulk_create(
        [
            Job(task="test.count", module="files", status="succeeded", finished_at=old),
            Job(task="test.count", module="files", status="succeeded", finished_at=NOW),
            Job(task="test.count", module="files", status="failed", finished_at=old),
            Job(task="test.count", module="files", status="queued"),
        ]
    )
    assert services.prune() == 1
    assert Job.objects.count() == 3


@pytest.mark.django_db
def test_jobs_worker_once_runs_what_is_due(at: Any) -> None:
    from django.core.management import call_command

    only_jobs_of()
    enqueue("test.count", {"n": "cmd"}, module="files")
    call_command("jobs_worker", "--once")
    assert RAN["cmd"] == 1


@pytest.mark.django_db(transaction=True)
def test_the_database_allows_one_running_job_per_lock(at: Any) -> None:
    from django.db import IntegrityError

    only_jobs_of()
    Job.objects.create(task="test.count", module="files", status="running", lock="L")
    with pytest.raises(IntegrityError), transaction.atomic():
        Job.objects.create(task="test.count", module="files", status="running", lock="L")
    assert connection.is_usable()


# --- a broken periodic task does not stop the others; declarations are checked -------------------


def _broken_spec() -> registry.TaskSpec:
    return registry.TaskSpec(
        name="a.broken",
        module="leave",  # an optional module that does not declare that it consumes "jobs"
        feature=None,
        func=lambda: None,
        max_attempts=1,
        backoff=dt.timedelta(seconds=1),
        every=dt.timedelta(hours=1),
    )


@pytest.mark.django_db
def test_one_broken_periodic_task_does_not_stop_the_ones_after_it(
    lw: LeaveWorld, at: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    only_jobs_of()
    monkeypatch.setitem(registry._tasks, "a.broken", _broken_spec())
    queued = services.schedule_due()
    assert queued >= 1
    assert Job.objects.filter(task="test.hourly").exists()
    assert not Job.objects.filter(task="a.broken").exists()


def test_the_system_check_finds_tasks_whose_module_did_not_declare_jobs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from orgflow.modules.jobs.apps import check_task_declarations

    assert check_task_declarations() == []  # the real tasks are all declared correctly
    monkeypatch.setitem(registry._tasks, "a.broken", _broken_spec())
    wrong_feature = registry.TaskSpec(
        **{
            **_broken_spec().__dict__,
            "name": "a.wrong",
            "module": "files",
            "feature": "leave.types",
        }
    )
    monkeypatch.setitem(registry._tasks, "a.wrong", wrong_feature)
    ids = sorted(str(m.id) for m in check_task_declarations())
    assert ids == ["orgflow.E003", "orgflow.E004"]


@pytest.mark.django_db
def test_secret_looking_names_are_refused_at_any_depth(at: Any) -> None:
    with pytest.raises(ValidationFailed):
        enqueue("test.count", {"n": {"inner": {"api_key": "x"}}}, module="files")
    with pytest.raises(ValidationFailed):
        enqueue("test.count", {"n": [{"password": "x"}]}, module="files")


@pytest.mark.django_db
def test_a_database_error_keeps_only_its_type_on_the_job(at: Any) -> None:
    from django.db import IntegrityError

    text = services._short(IntegrityError("Key (email)=(a@b.example) already exists."))
    assert "a@b.example" not in text and text.startswith("IntegrityError")
    assert "a bug" in services._short(RuntimeError("a bug"))


# --- health report ------------------------------------------------------------------------------


@pytest.mark.django_db
def test_health_reports_a_stuck_queue_a_dead_heartbeat_and_recent_failures(at: Any) -> None:
    from django.core.management import call_command

    only_jobs_of()
    quiet = services.health()
    assert quiet["problems"] == [] and quiet["queued"] == 0
    # A job due 20 minutes ago that nobody takes: no worker is running.
    Job.objects.create(
        task="test.count", module="files", run_at=NOW - dt.timedelta(minutes=20), max_attempts=1
    )
    # A running job whose heartbeat stopped 10 minutes ago.
    Job.objects.create(
        task="test.count",
        module="files",
        status="running",
        attempts=1,
        started_at=NOW - dt.timedelta(minutes=30),
        heartbeat_at=NOW - dt.timedelta(minutes=10),
    )
    Job.objects.create(
        task="test.crash",
        module="files",
        status="failed",
        finished_at=NOW - dt.timedelta(hours=2),
    )
    Job.objects.create(  # failed two days ago: no longer counted
        task="test.crash",
        module="files",
        status="failed",
        finished_at=NOW - dt.timedelta(days=2),
    )
    report = services.health()
    assert report["queued"] == 1 and report["running"] == 1 and report["failed_24h"] == 1
    assert report["stale_running"] == 1 and report["oldest_due_seconds"] == 20 * 60
    assert len(report["problems"]) == 3
    with pytest.raises(SystemExit) as stopped:
        call_command("jobs_health")
    assert stopped.value.code == 1


@pytest.mark.django_db
def test_a_job_due_a_moment_ago_is_not_a_problem(at: Any) -> None:
    only_jobs_of()
    Job.objects.create(
        task="test.count", module="files", run_at=NOW - dt.timedelta(minutes=2), max_attempts=1
    )
    assert services.health()["problems"] == []
