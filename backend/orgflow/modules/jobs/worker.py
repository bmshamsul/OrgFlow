"""The worker loop: recover stale jobs, schedule periodic tasks, run due jobs.

A worker is one process (``manage.py jobs_worker``). A second worker is for resilience: both claim
with ``SKIP LOCKED`` and never run the same job. While a job runs, a heartbeat thread keeps its
``heartbeat_at`` fresh so that another worker can tell a killed worker from a slow task.
"""

import datetime as dt
import logging
import signal
import threading
import time
import uuid
from types import FrameType

from django import db
from django.db import connections

from orgflow.common import clock
from orgflow.modules.jobs import services
from orgflow.modules.jobs.models import Job

logger = logging.getLogger("orgflow.jobs")


class _Heartbeat(threading.Thread):
    """Updates the heartbeat of the job the worker is running (own database connection)."""

    def __init__(self, interval: float) -> None:
        super().__init__(name="orgflow-job-heartbeat", daemon=True)
        self.interval = interval
        self.stop_event = threading.Event()
        self._lock = threading.Lock()
        self._current: tuple[uuid.UUID, int] | None = None

    def watch(self, job: Job | None) -> None:
        with self._lock:
            self._current = (job.pk, job.attempts) if job is not None else None

    def run(self) -> None:
        try:
            while not self.stop_event.wait(self.interval):
                with self._lock:
                    current = self._current
                if current is None:
                    continue
                try:
                    Job.objects.filter(
                        pk=current[0], status=Job.Status.RUNNING, attempts=current[1]
                    ).update(heartbeat_at=clock.now())
                except Exception:
                    logger.exception("job heartbeat failed")
                    connections.close_all()
        finally:
            connections.close_all()


class Worker:
    def __init__(
        self,
        *,
        poll_seconds: float = 5.0,
        stale_after: dt.timedelta = dt.timedelta(minutes=2),
        heartbeat_seconds: float = 15.0,
        housekeeping_seconds: float = 15.0,
    ) -> None:
        self.poll_seconds = poll_seconds
        self.stale_after = stale_after
        self.housekeeping_seconds = housekeeping_seconds
        self.heartbeat = _Heartbeat(heartbeat_seconds)
        self._stop = threading.Event()
        self._last_housekeeping = 0.0

    # -- one step ---------------------------------------------------------------------------

    def housekeeping(self) -> None:
        services.recover_stale(stale_after=self.stale_after)
        services.schedule_due()

    def run_one(self) -> bool:
        job = services.claim()
        if job is None:
            return False
        self.heartbeat.watch(job)
        try:
            services.run(job)
        finally:
            self.heartbeat.watch(None)
        return True

    def drain(self, *, limit: int | None = None) -> int:
        """Run due jobs until none is left (or ``limit`` ran). Used by tests and ``--once``."""
        ran = 0
        owned = not self.heartbeat.is_alive()
        if owned:
            if self.heartbeat.ident is not None:  # a thread can be started only once
                self.heartbeat = _Heartbeat(self.heartbeat.interval)
            self.heartbeat.start()  # a long job must not look stale to another worker
        try:
            while (limit is None or ran < limit) and self.run_one():
                ran += 1
        finally:
            if owned:
                self.heartbeat.stop_event.set()
        return ran

    # -- the loop ---------------------------------------------------------------------------

    def stop(self) -> None:
        self._stop.set()

    def run_forever(self) -> None:
        self.heartbeat.start()
        logger.info("job worker started")
        try:
            while not self._stop.is_set():
                try:
                    db.close_old_connections()
                    if time.monotonic() - self._last_housekeeping >= self.housekeeping_seconds:
                        self.housekeeping()
                        self._last_housekeeping = time.monotonic()
                    if self.run_one():
                        continue  # more may be due
                except Exception:
                    logger.exception("job worker iteration failed")
                    connections.close_all()
                self._stop.wait(self.poll_seconds)
        finally:
            self.heartbeat.stop_event.set()
            logger.info("job worker stopped")

    def install_signal_handlers(self) -> None:
        """SIGTERM and SIGINT finish the running job, then stop (systemd ``TimeoutStopSec``)."""

        def handler(signum: int, frame: FrameType | None) -> None:
            self.stop()

        signal.signal(signal.SIGTERM, handler)
        signal.signal(signal.SIGINT, handler)
