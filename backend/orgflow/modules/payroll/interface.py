"""Public interface of the ``payroll`` module.

Attendance and Leave register their optional input sources here while they are enabled; Payroll
asks them and never imports them (BR-50).
"""

from orgflow.modules.payroll.providers import (
    LeaveDeduction,
    LeaveDeductionSource,
    register_attendance_source,
    register_holiday_source,
    register_leave_deduction_provider,
    register_unpaid_leave_source,
)

__all__ = [
    "LeaveDeduction",
    "LeaveDeductionSource",
    "register_leave_deduction_provider",
    "register_attendance_source",
    "register_holiday_source",
    "register_unpaid_leave_source",
]
