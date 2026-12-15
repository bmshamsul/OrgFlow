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


def _check_args(args: Mapping[str, Any]) -> dict[str, Any]:
    import json

    for key in args:
        if any(word in str(key).lower() for word in SECRET_WORDS):
            raise ValidationFailed(f"Job argument {key!r} looks like a secret; pass an ID instead.")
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
            _finish(
                job,
                status=Job.Status.QUEUED,
                run_at=now() + registry.retry_delay(spec, job.attempts),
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
        with transaction.atomic():
            row, created = PeriodicRun.objects.get_or_create(
                task=spec.name, defaults={"last_enqueued_at": moment}
            )
            if created:
                due = True
            else:
                due = bool(
                    PeriodicRun.objects.filter(
                        pk=row.pk, last_enqueued_at__lte=moment - every
                    ).update(last_enqueued_at=moment, updated_at=moment)
                )
            if not due:
                continue
            already = Job.objects.filter(
                task=spec.name, status__in=[Job.Status.QUEUED, Job.Status.RUNNING]
            ).exists()
            if not already:
                enqueue(
                    spec.name, {}, module=spec.module, run_at=moment, lock=f"periodic:{spec.name}"
                )
                queued += 1
    return queued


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
