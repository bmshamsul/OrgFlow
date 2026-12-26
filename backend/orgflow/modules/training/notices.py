"""Notifications of Training. Only the person who has to act is told: the enrolled person about
their session, the person who asked about the outcome of the request (the approval engine says it),
HR when something waits for them. Messages never carry scores or feedback."""

from collections.abc import Iterable
from typing import Any

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_user_for_employee, responsible_holders
from orgflow.modules.notifications.interface import notify
from orgflow.modules.training.config import ENROL, MODULE


def tell(
    recipients: Iterable[Any],
    *,
    kind: str,
    title: str,
    body: str = "",
    link: str = "",
    subject_type: str,
    subject_id: Any,
) -> None:
    """Best effort: the in-app switch may be off; the training record is what matters."""
    ids = [r for r in recipients if r is not None]
    if not ids:
        return
    try:
        notify(
            ids,
            source_module=MODULE,
            kind=kind,
            title=title[:200],
            body=body[:500],
            link=link,
            subject_type=subject_type,
            subject_id=subject_id,
        )
    except (ModuleDisabled, FeatureDisabled):
        pass


def account_of(employee_id: Any) -> Any:
    user = active_user_for_employee(employee_id)
    return user.pk if user is not None else None


def hr_of(employee: Any) -> list[Any]:
    """The enrolment managers responsible for this employee (the narrowest holders; never the
    employee)."""
    return responsible_holders(ENROL, employee)


def session_link(session_id: Any) -> str:
    return f"/training/sessions/{session_id}"
