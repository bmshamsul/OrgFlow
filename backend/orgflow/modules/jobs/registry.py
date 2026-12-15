"""Task and periodic-task registry.

A module declares its tasks in ``orgflow/modules/<key>/jobs.py`` with ``@task`` and, for scheduled
work, ``@periodic``. ``autodiscover`` imports those files once per process (by name, so no module
imports another). Every task is wrapped by the job gate (``module_task``): when the module or
feature is off, the task is skipped and the reason is recorded on the job.
"""

import datetime as dt
import importlib
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from django.apps import apps

from orgflow.modules.modules.interface import module_task

logger = logging.getLogger("orgflow.jobs")

DEFAULT_MAX_ATTEMPTS = 3
DEFAULT_BACKOFF = dt.timedelta(seconds=30)
MAX_BACKOFF = dt.timedelta(hours=1)


class TransientError(Exception):
    """A failure worth retrying later (network, gateway, database connection). A service that
    says when to come back (``Retry-After``) can pass ``retry_after`` seconds: the job waits at
    least that long (and at most ``MAX_BACKOFF``)."""

    def __init__(self, message: str = "", *, retry_after: float | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class PermanentError(Exception):
    """A failure that retrying cannot fix (invalid data, a business rule). The job fails at once."""


@dataclass(frozen=True)
class TaskSpec:
    name: str
    module: str
    feature: str | None
    func: Callable[..., Any]
    max_attempts: int
    backoff: dt.timedelta
    every: dt.timedelta | None = None


_tasks: dict[str, TaskSpec] = {}
_discovered = False
_lock = threading.Lock()


def task(
    name: str,
    *,
    module: str,
    feature: str | None = None,
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    backoff: dt.timedelta = DEFAULT_BACKOFF,
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Register ``func`` as the task ``name`` of ``module`` (and optionally one of its features).

    Tasks take identifiers, not objects, and must be safe to run twice."""

    def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
        gated = module_task(module, feature)(func)
        gated.__orgflow_task__ = name  # type: ignore[attr-defined]
        _tasks[name] = TaskSpec(
            name=name,
            module=module,
            feature=feature,
            func=gated,
            max_attempts=max(1, max_attempts),
            backoff=backoff,
        )
        return gated

    return decorator


def periodic(every: dt.timedelta) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Run a task (declared with ``@task`` below this decorator) at most once per ``every``.

    The scheduler runs inside the worker. After downtime a task runs once, not once per missed
    slot, so a periodic task must work out what is due from data."""

    def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
        name = getattr(func, "__orgflow_task__", None)
        if name is None:
            raise RuntimeError("@periodic must be applied above @task")
        spec = _tasks[name]
        if every < dt.timedelta(minutes=1):
            raise ValueError("a periodic task runs at most once a minute")
        _tasks[name] = TaskSpec(**{**spec.__dict__, "every": every})
        return func

    return decorator


def autodiscover() -> None:
    """Import ``<module>/jobs.py`` of every installed module that has one (once per process)."""
    global _discovered
    with _lock:
        if _discovered:
            return
        for config in apps.get_app_configs():
            if not config.name.startswith("orgflow.modules."):
                continue
            try:
                importlib.import_module(f"{config.name}.jobs")
            except ModuleNotFoundError as exc:
                if exc.name != f"{config.name}.jobs":
                    raise
        _discovered = True


def get(name: str) -> TaskSpec | None:
    autodiscover()
    return _tasks.get(name)


def all_tasks() -> list[TaskSpec]:
    autodiscover()
    return sorted(_tasks.values(), key=lambda t: t.name)


def periodic_tasks() -> list[TaskSpec]:
    autodiscover()
    return sorted((t for t in _tasks.values() if t.every is not None), key=lambda t: t.name)


def retry_delay(spec: TaskSpec, attempts: int) -> dt.timedelta:
    """Exponential backoff after ``attempts`` failed attempts: base, 2x, 4x ... up to one hour."""
    delay: dt.timedelta = spec.backoff * (2 ** max(0, attempts - 1))
    return min(delay, MAX_BACKOFF)
