"""Public interface of the ``sales`` module.

Nothing in Sales is read by another module: Finance and Payroll never import it, and an invoice
or payment never reaches a payslip, a budget or an expense claim.
"""

from orgflow.modules.sales.base import INVOICE, QUOTATION

__all__ = ["INVOICE", "QUOTATION"]
