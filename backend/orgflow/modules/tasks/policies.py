"""File access policy of Tasks: a task file follows the task (BR-91)."""

from typing import Any

from orgflow.modules.tasks import access, services


def can_read_attachment(user: Any, owner_type: str, owner_id: str) -> bool:
    task = services.get_task(owner_id)
    return task is not None and owner_type == services.SUBJECT and access.may_view(user, task)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    task = services.get_task(owner_id)
    return (
        task is not None
        and owner_type == services.SUBJECT
        and access.may_progress(user, task)
        and task.status not in ("done", "cancelled")
    )
