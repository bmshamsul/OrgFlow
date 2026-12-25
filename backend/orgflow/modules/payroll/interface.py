"""Public interface of the ``payroll`` module.

Attendance and Leave register their optional input sources here while they are enabled; Payroll
asks them and never imports them (BR-50).
"""

from orgflow.modules.payroll.providers import (
    AdvanceBalance,
    AdvanceRecovery,
    AdvanceSource,
    LeaveBalance,
    LeaveBalanceSource,
    LeaveDeduction,
    LeaveDeductionSource,
    LeaveEncashment,
    register_advance_provider,
    register_attendance_source,
    register_holiday_source,
    register_leave_balance_provider,
    register_leave_deduction_provider,
    register_unpaid_leave_source,
)
from orgflow.modules.payroll.salary_changes import change_statuses as salary_change_statuses
from orgflow.modules.payroll.salary_changes import propose_increment as propose_salary_increment

__all__ = [
    "propose_salary_increment",
    "salary_change_statuses",
    "AdvanceBalance",
    "AdvanceRecovery",
    "AdvanceSource",
    "LeaveBalance",
    "LeaveBalanceSource",
    "LeaveEncashment",
    "register_advance_provider",
    "register_leave_balance_provider",
    "LeaveDeduction",
    "LeaveDeductionSource",
    "register_leave_deduction_provider",
    "register_attendance_source",
    "register_holiday_source",
    "register_unpaid_leave_source",
]
