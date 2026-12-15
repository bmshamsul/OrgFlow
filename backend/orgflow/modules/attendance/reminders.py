"""Reminder to check out: sent to a person still checked in two hours after their shift ended.

Notification only. A person without a shift has no end time, so nothing is sent (the automatic
closing after the configured number of hours handles that case). One reminder per record.
"""

import datetime as dt

from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_user_for_employee
from orgflow.modules.attendance import timeutil
from orgflow.modules.attendance.config import MODULE, ShiftIndex
from orgflow.modules.attendance.models import AttendanceRecord, CheckoutReminder
from orgflow.modules.notifications.interface import notify

GRACE = dt.timedelta(hours=2)


def shift_end(record: AttendanceRecord, index: ShiftIndex) -> dt.datetime | None:
    shift = index.shift(record.employee_id, record.work_date)
    if shift is None:
        return None
    end_day = record.work_date + dt.timedelta(days=1 if shift.crosses_midnight else 0)
    return timeutil.at_local(end_day, shift.end_time)


def remind_checkout() -> int:
    """Remind everyone still checked in two hours after the end of their shift (once)."""
    now = clock.now()
    open_records = list(
        AttendanceRecord.objects.filter(
            check_out_at__isnull=True,
            auto_closed_at__isnull=True,
            checkout_reminder__isnull=True,
            work_date__gte=timeutil.today() - dt.timedelta(days=2),
            employee__status="active",
        ).order_by("check_in_at")[:1000]
    )
    if not open_records:
        return 0
    days = [r.work_date for r in open_records]
    index = ShiftIndex.load({r.employee_id for r in open_records}, min(days), max(days))
    sent = 0
    for found in open_records:
        end = shift_end(found, index)
        if end is None or now < end + GRACE:
            continue
        user = active_user_for_employee(found.employee_id)
        if user is None:
            continue
        try:
            with transaction.atomic():
                CheckoutReminder.objects.create(record=found, sent_at=now)
                created = notify(
                    [user.pk],
                    source_module=MODULE,
                    kind="attendance.checkout_reminder",
                    title="Did you forget to check out?",
                    body=(
                        f"Your shift ended at {timeutil.local(end):%H:%M}. "
                        "Check out, or ask for a correction if you left earlier."
                    ),
                    link="/attendance",
                    subject_type="attendance.record",
                    subject_id=found.pk,
                )
                if not created:
                    transaction.set_rollback(True)
                    continue
        except (ModuleDisabled, FeatureDisabled):
            continue
        except IntegrityError:
            continue  # another worker sent it a moment ago
        sent += 1
    return sent
