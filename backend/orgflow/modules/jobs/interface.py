"""Public interface of the ``jobs`` platform service.

``enqueue(task, args, module=..., run_at=..., lock=...)`` writes inside the caller's transaction;
``@task`` and ``@periodic`` declare work in ``orgflow/modules/<key>/jobs.py``; the worker is
``manage.py jobs_worker``.
"""

from orgflow.modules.jobs.registry import PermanentError, TransientError, periodic, task
from orgflow.modules.jobs.services import enqueue, health

__all__ = ["PermanentError", "TransientError", "enqueue", "health", "periodic", "task"]
