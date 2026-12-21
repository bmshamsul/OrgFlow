"""Public interface of the ``finance`` module.

Nothing in Finance is read by another module: Payroll in particular never imports it, and an
advance or a reimbursement never reaches a payslip (DR-31).
"""

from orgflow.modules.finance.base import ADVANCE, CLAIM

__all__ = ["ADVANCE", "CLAIM"]
