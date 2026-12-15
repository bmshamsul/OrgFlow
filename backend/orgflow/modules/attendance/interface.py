"""Public interface of the ``attendance`` module.

Other modules never import attendance internals. A module that knows who is on leave or which
days are holidays (Leave) registers providers here; Attendance asks them only while that module and
feature are enabled, so it works with Leave off. Payroll does not use this module (BR-40, BR-50):
it may read ``monthly_inputs`` through a provider when Attendance is enabled.
"""

from orgflow.modules.attendance.availability import (
    register_holiday_provider,
    register_on_leave_provider,
)
from orgflow.modules.attendance.records import auto_close

__all__ = ["auto_close", "register_holiday_provider", "register_on_leave_provider"]
