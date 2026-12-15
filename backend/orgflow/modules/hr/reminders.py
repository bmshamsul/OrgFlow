"""HR reminders: onboarding tasks that are due soon or overdue, and documents about to expire.

Both are consumer-gated notifications. Each reminder is recorded (columns on the task, a row per
document and bucket), so repeating the job never sends the same reminder twice, and a worker that
was down sends what is due on its next run.
"""

import datetime as dt
from typing import Any

from django.db import transaction
from django.db.models import F, Q

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import (
    active_user_for_employee,
    active_users_holding,
    resolve,
)
from orgflow.modules.hr.config import MODULE
from orgflow.modules.hr.history import today
from orgflow.modules.hr.models import (
    DocumentExpiryReminder,
    EmployeeDocument,
    OnboardingTask,
)
from orgflow.modules.hr.onboarding import managers_of
from orgflow.modules.notifications.interface import notify

MAX_OVERDUE_REMINDERS = 3
DOCUMENT_BUCKETS = (7, 30)
DOCUMENT_VIEW = "hr.document.view"
DOCUMENT_PRIVATE = "hr.document_private.view"
BATCH = 500


def _send(recipients: list[Any], **message: Any) -> int:
    try:
        return notify(recipients, source_module=MODULE, **message)
    except (ModuleDisabled, FeatureDisabled):
        return 0  # BR-98: nothing is sent while notifications are off; try again next run


# --- onboarding tasks ---------------------------------------------------------------------------


def remind_onboarding() -> int:
    """Remind the assignee of an open task due today or tomorrow (once) and of an overdue task
    (once a day, three times at most). A task without a person goes to the people who manage the
    employee's onboarding. Tasks that cannot be reminded (already reminded today, assignee
    inactive) are left out in SQL and the rest is read in keyset batches, so old stuck tasks
    never keep newer ones from being reminded."""
    day = today()
    base = (
        OnboardingTask.objects.filter(
            done_at__isnull=True,
            due_on__isnull=False,
            due_on__lte=day + dt.timedelta(days=1),
            checklist__status="in_progress",
            checklist__employee__status="active",
        )
        .filter(
            Q(due_on__gte=day, due_reminded_on__isnull=True)
            | Q(due_on__lt=day, overdue_reminders__lt=MAX_OVERDUE_REMINDERS)
            & (Q(overdue_reminded_on__isnull=True) | ~Q(overdue_reminded_on=day))
        )
        .filter(
            Q(assignee_user__is_active=True)
            | (Q(assignee_user__isnull=True) & ~Q(assignee_rule="employee"))
        )
        .order_by("due_on", "id")
    )
    sent = 0
    after: tuple[dt.date, Any] | None = None
    while True:
        queryset = base
        if after is not None:
            queryset = queryset.filter(Q(due_on__gt=after[0]) | Q(due_on=after[0], id__gt=after[1]))
        batch = list(queryset.values_list("id", "due_on")[:BATCH])
        if not batch:
            return sent
        after = (batch[-1][1], batch[-1][0])  # type: ignore[assignment]
        for pk, _due in batch:
            sent += _remind_task(pk, day)


def _remind_task(pk: Any, day: dt.date) -> int:
    with transaction.atomic():
        fresh = (
            OnboardingTask.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("checklist", "checklist__employee", "assignee_user")
            .filter(pk=pk, done_at__isnull=True)
            .first()
        )
        if fresh is None or fresh.due_on is None:
            return 0
        overdue = fresh.due_on < day
        if overdue and (
            fresh.overdue_reminded_on == day or fresh.overdue_reminders >= MAX_OVERDUE_REMINDERS
        ):
            return 0
        if not overdue and fresh.due_reminded_on is not None:
            return 0
        employee = fresh.checklist.employee
        own_link = "/my-hr?tab=tasks"
        if fresh.assignee_user_id and fresh.assignee_user and fresh.assignee_user.is_active:
            recipients, link = [fresh.assignee_user], own_link
        elif fresh.assignee_user_id is None and fresh.assignee_rule != "employee":
            recipients, link = managers_of(employee), f"/employees/{employee.pk}?tab=onboarding"
        else:
            return 0
        if overdue:
            title = "An onboarding task is overdue"
        elif fresh.due_on == day:
            title = "An onboarding task is due today"
        else:
            title = "An onboarding task is due tomorrow"
        created = _send(
            recipients,
            kind="hr.onboarding_reminder",
            title=title,
            body=f"{fresh.title} for {employee.full_name} (due {fresh.due_on:%d %b %Y}).",
            link=link,
            subject_type="hr.onboarding_checklist",
            subject_id=fresh.checklist_id,
        )
        if not created:
            return 0
        if overdue:
            OnboardingTask.objects.filter(pk=fresh.pk).update(
                overdue_reminders=F("overdue_reminders") + 1,
                overdue_reminded_on=day,
                updated_at=clock.now(),
            )
        else:
            OnboardingTask.objects.filter(pk=fresh.pk).update(
                due_reminded_on=day, updated_at=clock.now()
            )
        return 1


# --- documents ----------------------------------------------------------------------------------


def _bucket(days_left: int) -> int:
    """The reminder this document is due for: 7 days or fewer, else within 30 days."""
    return DOCUMENT_BUCKETS[0] if days_left <= DOCUMENT_BUCKETS[0] else DOCUMENT_BUCKETS[1]


def _viewers(document: EmployeeDocument) -> list[Any]:
    """People who may see this document: its employee's HR viewers (private types need the
    private right as well)."""
    employee = document.employee
    private = document.document_type.private
    return [
        u
        for u in active_users_holding(DOCUMENT_VIEW)
        if resolve(u, DOCUMENT_VIEW).contains_employee(employee)
        and (not private or resolve(u, DOCUMENT_PRIVATE).contains_employee(employee))
    ]


def remind_document_expiry() -> int:
    """Tell the employee and their HR viewers that a document expires within 30 days, and again
    within 7 days. Each (document, expiry date, bucket) is sent once."""
    day = today()
    horizon = day + dt.timedelta(days=DOCUMENT_BUCKETS[1])
    base = (
        EmployeeDocument.objects.filter(
            is_active=True,
            expires_on__isnull=False,
            expires_on__gte=day,
            expires_on__lte=horizon,
            employee__status="active",
        )
        .select_related("employee", "document_type")
        .order_by("expires_on", "id")
    )
    sent = 0
    after: tuple[dt.date, Any] | None = None
    while True:
        queryset = base
        if after is not None:
            queryset = queryset.filter(
                Q(expires_on__gt=after[0]) | Q(expires_on=after[0], id__gt=after[1])
            )
        batch = list(queryset[:BATCH])
        if not batch:
            return sent
        last = batch[-1]
        after = (last.expires_on, last.pk)  # type: ignore[assignment]
        for document in batch:
            sent += _remind_document(document, day)


def _remind_document(document: EmployeeDocument, day: dt.date) -> int:
    if document.expires_on is None:
        return 0
    left = (document.expires_on - day).days
    bucket = _bucket(left)
    if DocumentExpiryReminder.objects.filter(
        document=document, expires_on=document.expires_on, bucket=bucket
    ).exists():
        return 0
    employee = document.employee
    when = f"{document.expires_on:%d %b %Y}"
    in_days = "today" if left == 0 else f"in {left} day{'s' if left != 1 else ''}"
    own = active_user_for_employee(employee.pk)
    created = 0
    with transaction.atomic():
        DocumentExpiryReminder.objects.create(
            document=document, expires_on=document.expires_on, bucket=bucket, sent_on=day
        )
        if own is not None:
            created += _send(
                [own],
                kind="hr.document_expiry",
                title="Your document expires soon",
                body=f"{document.title} expires {in_days} ({when}).",
                link="/my-hr?tab=documents",
                subject_type="hr.document",
                subject_id=document.pk,
            )
        others = [u for u in _viewers(document) if own is None or u.pk != own.pk]
        created += _send(
            others,
            kind="hr.document_expiry",
            title="An employee document expires soon",
            body=f"{document.title} of {employee.full_name} expires {in_days} ({when}).",
            link=f"/employees/{employee.pk}?tab=documents",
            subject_type="hr.document",
            subject_id=document.pk,
        )
        if not created:
            # Nobody could be told (notifications off, or no recipients): try again later.
            transaction.set_rollback(True)
            return 0
    return 1
