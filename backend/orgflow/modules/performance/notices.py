"""Notifications of Performance. Only the person who has to act is told, and never with the
content of a review (titles name the cycle and, for HR, the employee)."""

from collections.abc import Iterable
from typing import Any

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_user_for_employee, responsible_holders
from orgflow.modules.notifications.interface import notify
from orgflow.modules.performance.config import MANAGE, MODULE
from orgflow.modules.performance.models import Review


def link_of(review: Review) -> str:
    return f"/performance/reviews/{review.pk}"


def tell(
    recipients: Iterable[Any], review: Review, *, kind: str, title: str, body: str = ""
) -> None:
    """Best effort: the in-app switch may be off; the review itself is what matters."""
    ids = [r for r in recipients if r is not None]
    if not ids:
        return
    try:
        notify(
            ids,
            source_module=MODULE,
            kind=kind,
            title=title,
            body=body,
            link=link_of(review),
            subject_type="performance.review",
            subject_id=review.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        pass


def account_of(employee_id: Any) -> Any:
    user = active_user_for_employee(employee_id)
    return user.pk if user is not None else None


def hr_of(review: Review) -> list[Any]:
    """The cycle managers responsible for this employee (the narrowest holders; never the
    employee)."""
    return responsible_holders(MANAGE, review.employee)
