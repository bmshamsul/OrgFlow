"""Public interface of the ``people`` core capability."""

from orgflow.modules.people.employee_report import register_dimension
from orgflow.modules.people.models import Employee
from orgflow.modules.people.selectors import (
    direct_reports,
    employee,
    employee_by_email,
    employees,
    manager_chain,
    reports_of,
)
from orgflow.modules.people.services import (
    create_employee,
    deactivate_employee,
    reactivate_employee,
    transfer_employee,
    update_employee,
)

__all__ = [
    "Employee",
    "create_employee",
    "deactivate_employee",
    "direct_reports",
    "employee",
    "employee_by_email",
    "employees",
    "manager_chain",
    "reactivate_employee",
    "register_dimension",
    "reports_of",
    "transfer_employee",
    "update_employee",
]
