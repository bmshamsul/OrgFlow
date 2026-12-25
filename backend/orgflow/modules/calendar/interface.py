"""Public interface of the ``calendar`` module.

Other modules put things on the calendar by registering providers; Calendar asks them only while
they are enabled and never imports them. A module that owns an event of its own (an interview)
keeps it with ``upsert_module_event`` and ``remove_module_event`` (see ``module_events``).
"""

from orgflow.modules.calendar.module_events import remove_module_event, upsert_module_event
from orgflow.modules.calendar.sources import (
    register_holiday_provider,
    register_leave_provider,
    register_task_provider,
)

__all__ = [
    "register_holiday_provider",
    "register_leave_provider",
    "register_task_provider",
    "remove_module_event",
    "upsert_module_event",
]
