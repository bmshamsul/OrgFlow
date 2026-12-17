"""Public interface of the ``calendar`` module.

Other modules put things on the calendar by registering providers; Calendar asks them only while
they are enabled and never imports them.
"""

from orgflow.modules.calendar.sources import (
    register_holiday_provider,
    register_leave_provider,
    register_task_provider,
)

__all__ = ["register_holiday_provider", "register_leave_provider", "register_task_provider"]
