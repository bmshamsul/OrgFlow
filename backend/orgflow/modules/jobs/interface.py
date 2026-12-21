"""Public interface of the ``jobs`` platform service.

``enqueue(task, args, module=..., run_at=..., lock=...)`` writes inside the caller's transaction;
``@task`` and ``@periodic`` declare work in ``orgflow/modules/<key>/jobs.py``; the worker is
``manage.py jobs_worker``.
"""

from orgflow.modules.jobs.registry import PermanentError, TransientError, periodic, task
from orgflow.modules.jobs.services import enqueue, has_open_job, health

__all__ = [
    "PermanentError",
    "TransientError",
    "enqueue",
    "has_open_job",
    "health",
    "periodic",
    "task",
]
