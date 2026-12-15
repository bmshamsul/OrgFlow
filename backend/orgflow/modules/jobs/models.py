"""The job queue tables. Private: other modules use ``orgflow.modules.jobs.interface``."""

from django.db import models

from orgflow.common.models import BaseModel, current_time


class Job(BaseModel):
    class Status(models.TextChoices):
        QUEUED = "queued", "Queued"
        RUNNING = "running", "Running"
        SUCCEEDED = "succeeded", "Succeeded"
        FAILED = "failed", "Failed"
        SKIPPED = "skipped", "Skipped"

    task = models.CharField(max_length=150)
    module = models.CharField(max_length=50)
    # Identifiers only: arguments are stored in plain text (background-jobs.md section 6).
    args = models.JSONField(default=dict)
    run_at = models.DateTimeField(default=current_time)
    # Two jobs with the same non-empty lock never run at the same time.
    lock = models.CharField(max_length=150, blank=True, default="")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED)
    attempts = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=3)
    last_error = models.CharField(max_length=1000, blank=True, default="")
    started_at = models.DateTimeField(null=True, blank=True)
    heartbeat_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    # The request that enqueued the job, for tracing.
    request_id = models.CharField(max_length=64, blank=True, default="")

    class Meta:
        indexes = [
            models.Index(
                fields=["run_at"],
                name="idx_job_due",
                condition=models.Q(status="queued"),
            ),
            models.Index(
                fields=["heartbeat_at"],
                name="idx_job_running",
                condition=models.Q(status="running"),
            ),
            models.Index(fields=["status", "-finished_at"], name="idx_job_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=["queued", "running", "succeeded", "failed", "skipped"]
                ),
                name="chk_job_status",
            ),
            # The database, not the worker, guarantees that one lock runs once at a time.
            models.UniqueConstraint(
                fields=["lock"],
                condition=models.Q(status="running") & ~models.Q(lock=""),
                name="uniq_job_running_lock",
            ),
        ]


class PeriodicRun(BaseModel):
    """When a periodic task was last put on the queue. Compared with its interval, this makes a
    worker that was down catch up with one run, not one per missed slot."""

    task = models.CharField(max_length=150, unique=True)
    last_enqueued_at = models.DateTimeField()
