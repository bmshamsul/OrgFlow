"""Enqueue, claim, run, recover and retry jobs.

``enqueue`` only inserts a row, so it joins the caller's transaction and disappears with a
rollback. Workers claim a due job with ``SELECT ... FOR UPDATE SKIP LOCKED`` and mark it running in
a short transaction of its own; the task then runs outside any transaction. A running job that
stops sending heartbeats (a killed worker) is put back on the queue by ``recover_stale``.
"""

import datetime as dt
import logging
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import DatabaseError, IntegrityError, OperationalError, transaction
from django.db.models import Exists, OuterRef, Q

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled, NotFound, ValidationFailed
from orgflow.common.request_context import current_request_id
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.jobs import registry
from orgflow.modules.jobs.models import Job, PeriodicRun
from orgflow.modules.modules.interface import (
    ConsumerNotDeclared,
    JobSkipped,
    current,
    ensure_enabled,
)

logger = logging.getLogger("orgflow.jobs")

MAX_ARGS_BYTES = 4096
MAX_ERROR = 500
SECRET_WORDS = ("password", "secret", "token", "credential", "api_key", "apikey")
STALE_MESSAGE = "The worker stopped while running this job."


def _check_names(value: Any, depth: int = 0) -> None:
    """No argument name, at any depth, may look like a secret."""
    if depth > 8:
        return
    if isinstance(value, Mapping):
        for key, inner in value.items():
            if any(word in str(key).lower() for word in SECRET_WORDS):
                raise ValidationFailed(
                    f"Job argument {key!r} looks like a secret; pass an ID instead."
                )
            _check_names(inner, depth + 1)
    elif isinstance(value, list | tuple):
        for inner in value:
            _check_names(inner, depth + 1)


def _check_args(args: Mapping[str, Any]) -> dict[str, Any]:
    import json

    _check_names(args)
    try:
        text = json.dumps(dict(args), sort_keys=True)
    except (TypeError, ValueError):
        raise ValidationFailed("Job arguments must be JSON (IDs, numbers, strings).") from None
    if len(text.encode()) > MAX_ARGS_BYTES:
        raise ValidationFailed("Job arguments are too large; store the data and pass its ID.")
    return json.loads(text)  # type: ignore[no-any-return]


def enqueue(
    task: str,
    args: Mapping[str, Any] | None = None,
    *,
    module: str,
    run_at: dt.datetime | None = None,
    lock: str | None = None,
) -> Job:
    """Put a job on the queue inside the caller's transaction (it is gone if that rolls back).

    Refused while the module or the task's feature is off (the first of three gates); the worker
    checks again when the job starts."""
    spec = registry.get(task)
    if spec is None:
        raise ValidationFailed(f"Unknown task {task!r}.")
    if spec.module != module:
        raise ValidationFailed(f"Task {task!r} belongs to module {spec.module!r}, not {module!r}.")
    manifest = current().registry.get(module)
    if manifest.kind == "optional" and "jobs" not in manifest.consumes:
        raise ConsumerNotDeclared(f"module {module!r} does not declare that it consumes 'jobs'")
    ensure_enabled(module, spec.feature)
    if lock is not None and len(lock) > 150:
        raise ValidationFailed("A job lock is at most 150 characters.")
    return Job.objects.create(
        task=task,
        module=module,
        args=_check_args(args or {}),
        run_at=run_at or clock.now(),
        lock=lock or "",
        max_attempts=spec.max_attempts,
        request_id=(current_request_id() or "")[:64],
    )


# --- claiming and running -----------------------------------------------------------------------


def has_open_job(lock: str) -> bool:
    """Whether a job with this lock is still queued or running (a finished, failed or skipped job
    is not). Lets a module notice that the work it waits for will never complete."""
    return Job.objects.filter(
        lock=lock, status__in=[Job.Status.QUEUED, Job.Status.RUNNING]
    ).exists()


def claim(*, now: dt.datetime | None = None) -> Job | None:
    """Mark the oldest due job running and return it, or ``None`` when nothing is due.

    ``SKIP LOCKED`` lets several workers claim different jobs at once. A job whose lock is held by a
    running job is passed over; the unique index on running locks settles a race between workers."""
    moment = now or clock.now()
    held = Job.objects.filter(status=Job.Status.RUNNING, lock=OuterRef("lock"))
    skip: set[Any] = set()
    for _ in range(25):
        candidate: Job | None = None
        try:
            with transaction.atomic():
                candidate = (
                    Job.objects.select_for_update(skip_locked=True)
                    .filter(status=Job.Status.QUEUED, run_at__lte=moment)
                    .exclude(pk__in=skip)
                    .exclude(~Q(lock="") & Exists(held))
                    .order_by("run_at", "id")
                    .first()
                )
                if candidate is None:
                    return None
                candidate.status = Job.Status.RUNNING
                candidate.attempts += 1
                candidate.started_at = moment
                candidate.heartbeat_at = moment
                candidate.save(update_fields=["status", "attempts", "started_at", "heartbeat_at"])
                return candidate
        except IntegrityError:
            # Another worker started a job with the same lock a moment ago.
            if candidate is not None:
                skip.add(candidate.pk)
    return None


def _short(exc: BaseException) -> str:
    """The error text kept on the job (shown to administrators). A database error can quote the
    data of a row, so only its type is kept; the full text is in the server log."""
    if isinstance(exc, DatabaseError):
        return f"{type(exc).__name__}: database error (details are in the server log)"
    return f"{type(exc).__name__}: {exc}"[:MAX_ERROR]


def is_transient(exc: BaseException) -> bool:
    return isinstance(
        exc,
        (registry.TransientError, ConnectionError, TimeoutError, OperationalError),
    ) and not isinstance(exc, registry.PermanentError)


def _finish(job: Job, **fields: Any) -> bool:
    """Write the outcome unless the job was taken over meanwhile (stale recovery)."""
    return bool(
        Job.objects.filter(pk=job.pk, status=Job.Status.RUNNING, attempts=job.attempts).update(
            updated_at=clock.now(), **fields
        )
    )


def run(job: Job) -> str:
    """Run a claimed job and record the outcome. Returns the job's new status."""
    spec = registry.get(job.task)
    now = clock.now
    if spec is None:
        _finish(job, status=Job.Status.FAILED, finished_at=now(), last_error="Unknown task.")
        logger.error("unknown job task", extra={"job": job.task, "job_id": str(job.pk)})
        return Job.Status.FAILED
    try:
        outcome = spec.func(**job.args)
    except Exception as exc:
        # Not a bare except: the worker itself must still stop on KeyboardInterrupt/SystemExit.
        close_failed_connection(exc)
        if is_transient(exc) and job.attempts < job.max_attempts:
            delay = registry.retry_delay(spec, job.attempts)
            asked = getattr(exc, "retry_after", None)
            if isinstance(asked, int | float) and asked > 0:
                delay = max(delay, min(dt.timedelta(seconds=asked), registry.MAX_BACKOFF))
            _finish(
                job,
                status=Job.Status.QUEUED,
                run_at=now() + delay,
                last_error=_short(exc),
                heartbeat_at=None,
            )
            logger.warning(
                "job will be retried",
                extra={"job": job.task, "job_id": str(job.pk), "attempts": job.attempts},
            )
            return Job.Status.QUEUED
        _finish(job, status=Job.Status.FAILED, finished_at=now(), last_error=_short(exc))
        logger.error(
            "job failed",
            extra={"job": job.task, "job_id": str(job.pk), "attempts": job.attempts},
            exc_info=True,
        )
        return Job.Status.FAILED
    if isinstance(outcome, JobSkipped):
        _finish(job, status=Job.Status.SKIPPED, finished_at=now(), last_error=outcome.reason)
        return Job.Status.SKIPPED
    _finish(job, status=Job.Status.SUCCEEDED, finished_at=now(), last_error="")
    return Job.Status.SUCCEEDED


def close_failed_connection(exc: BaseException) -> None:
    """After a database error the connection may be unusable; drop it so the next query works."""
    if isinstance(exc, DatabaseError):
        from django.db import connection

        if connection.in_atomic_block:
            return
        connection.close()


def run_next(*, now: dt.datetime | None = None) -> bool:
    """Claim and run one due job. Returns False when nothing was due."""
    job = claim(now=now)
    if job is None:
        return False
    run(job)
    return True


# --- recovery and scheduling --------------------------------------------------------------------


def recover_stale(*, stale_after: dt.timedelta, now: dt.datetime | None = None) -> int:
    """Take back running jobs whose worker stopped sending heartbeats (for example after
    ``kill -9``). The job is queued again, or failed when it has used all its attempts. A task
    must be idempotent, so a second execution is harmless."""
    moment = now or clock.now()
    cutoff = moment - stale_after
    recovered = 0
    with transaction.atomic():
        rows = list(
            Job.objects.select_for_update(skip_locked=True).filter(
                status=Job.Status.RUNNING, heartbeat_at__lt=cutoff
            )
        )
        for job in rows:
            spec = registry.get(job.task)
            if job.attempts < job.max_attempts and spec is not None:
                job.status = Job.Status.QUEUED
                job.run_at = moment
                job.heartbeat_at = None
            else:
                job.status = Job.Status.FAILED
                job.finished_at = moment
            job.last_error = STALE_MESSAGE
            job.save(
                update_fields=["status", "run_at", "heartbeat_at", "finished_at", "last_error"]
            )
            logger.warning(
                "stale job recovered",
                extra={"job": job.task, "job_id": str(job.pk), "status": job.status},
            )
            recovered += 1
    return recovered


def schedule_due(*, now: dt.datetime | None = None) -> int:
    """Put every periodic task whose interval has passed on the queue (once, however long the
    worker was down). A task of a module or feature that is off is left alone."""
    moment = now or clock.now()
    queued = 0
    for spec in registry.periodic_tasks():
        every = spec.every
        if every is None:
            continue
        try:
            ensure_enabled(spec.module, spec.feature)
        except (ModuleDisabled, FeatureDisabled):
            logger.debug("periodic task is inert", extra={"job": spec.name})
            continue
        try:
            queued += _schedule_one(spec, every, moment)
        except Exception:
            # one broken task (a module that did not declare "jobs", say) must not stop the rest
            logger.exception("periodic task could not be scheduled", extra={"job": spec.name})
    return queued


def _schedule_one(spec: registry.TaskSpec, every: dt.timedelta, moment: dt.datetime) -> int:
    with transaction.atomic():
        row, created = PeriodicRun.objects.get_or_create(
            task=spec.name, defaults={"last_enqueued_at": moment}
        )
        if created:
            due = True
        else:
            due = bool(
                PeriodicRun.objects.filter(pk=row.pk, last_enqueued_at__lte=moment - every).update(
                    last_enqueued_at=moment, updated_at=moment
                )
            )
        if not due:
            return 0
        already = Job.objects.filter(
            task=spec.name, status__in=[Job.Status.QUEUED, Job.Status.RUNNING]
        ).exists()
        if already:
            return 0
        enqueue(spec.name, {}, module=spec.module, run_at=moment, lock=f"periodic:{spec.name}")
        return 1


# --- health -------------------------------------------------------------------------------------

DUE_TOO_LONG = dt.timedelta(minutes=10)
HEARTBEAT_TOO_OLD = dt.timedelta(minutes=5)


def _active_periodic() -> list[registry.TaskSpec]:
    """Periodic tasks of modules and features that are on (the others are left inert)."""
    found = []
    for spec in registry.periodic_tasks():
        try:
            ensure_enabled(spec.module, spec.feature)
        except (ModuleDisabled, FeatureDisabled):
            continue
        found.append(spec)
    return found


def health(*, now: dt.datetime | None = None) -> dict[str, Any]:
    """Counts for the health report (background-jobs.md section 3) and what looks wrong: a job
    that was due long ago and still waits (no worker is taking jobs), a running job whose
    heartbeat stopped (a worker died and no other one recovered it), and failed jobs of the last
    24 hours."""
    moment = now or clock.now()
    queued = Job.objects.filter(status=Job.Status.QUEUED)
    oldest = queued.filter(run_at__lte=moment).order_by("run_at").values_list("run_at", flat=True)
    oldest_due = oldest.first()
    running = Job.objects.filter(status=Job.Status.RUNNING)
    stale = running.filter(
        Q(heartbeat_at__lt=moment - HEARTBEAT_TOO_OLD)
        | Q(heartbeat_at__isnull=True, started_at__lt=moment - HEARTBEAT_TOO_OLD)
    ).count()
    failed = Job.objects.filter(
        status=Job.Status.FAILED, finished_at__gte=moment - dt.timedelta(hours=24)
    ).count()
    waiting_for = (moment - oldest_due) if oldest_due is not None else None
    # The worker schedules every periodic task when it is due, so a recent scheduling time shows a
    # live worker even when no job waits. ``scheduled_ago_seconds`` is None before the first run.
    periodic = _active_periodic()
    last = (
        PeriodicRun.objects.order_by("-last_enqueued_at")
        .values_list("last_enqueued_at", flat=True)
        .first()
    )
    shortest = min((t.every for t in periodic if t.every), default=None)
    problems: list[str] = []
    if waiting_for is not None and waiting_for > DUE_TOO_LONG:
        problems.append(
            f"the oldest due job has waited {int(waiting_for.total_seconds() // 60)} minutes "
            "(is orgflow-worker running?)"
        )
    if stale:
        problems.append(f"{stale} running job(s) have not sent a heartbeat for 5 minutes")
    if failed:
        problems.append(f"{failed} job(s) failed in the last 24 hours (see Background jobs)")
    scheduled_ago = int((moment - last).total_seconds()) if last else None
    expected = max(shortest * 3, dt.timedelta(minutes=15)) if shortest else None
    worker_problem = ""
    if (
        periodic
        and expected
        and (scheduled_ago is None or scheduled_ago > expected.total_seconds())
    ):
        worker_problem = (
            "the worker has not scheduled its periodic tasks "
            + ("yet" if scheduled_ago is None else f"for {scheduled_ago // 60} minutes")
            + " (is orgflow-worker running?)"
        )
    return {
        "periodic_tasks": len(periodic),
        "scheduled_ago_seconds": scheduled_ago,
        "worker_problem": worker_problem,
        "queued": queued.count(),
        "running": running.count(),
        "failed_24h": failed,
        "oldest_due_seconds": int(waiting_for.total_seconds()) if waiting_for else None,
        "stale_running": stale,
        "problems": problems,
    }


# --- failed jobs --------------------------------------------------------------------------------


def failed_jobs() -> Any:
    return Job.objects.filter(status=Job.Status.FAILED).order_by("-finished_at", "-id")


@transaction.atomic
def retry_failed(job_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> Job:
    """Queue a failed job again from the start (attempts are counted afresh)."""
    try:
        job = Job.objects.select_for_update().get(pk=job_id, status=Job.Status.FAILED)
    except (Job.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Failed job not found.") from None
    job.status = Job.Status.QUEUED
    job.attempts = 0
    job.run_at = clock.now()
    job.heartbeat_at = None
    job.finished_at = None
    job.save(update_fields=["status", "attempts", "run_at", "heartbeat_at", "finished_at"])
    record(
        module="jobs",
        action="job.retry",
        entity_type="job",
        entity_id=job.pk,
        actor=actor,
        after={"task": job.task, "module": job.module},
    )
    return job


def prune(*, done_days: int = 14, failed_days: int = 90, now: dt.datetime | None = None) -> int:
    """Delete finished jobs: succeeded and skipped after ``done_days``, failed after
    ``failed_days``."""
    moment = now or clock.now()
    removed, _ = Job.objects.filter(
        status__in=[Job.Status.SUCCEEDED, Job.Status.SKIPPED],
        finished_at__lt=moment - dt.timedelta(days=done_days),
    ).delete()
    failed, _ = Job.objects.filter(
        status=Job.Status.FAILED, finished_at__lt=moment - dt.timedelta(days=failed_days)
    ).delete()
    return removed + failed
