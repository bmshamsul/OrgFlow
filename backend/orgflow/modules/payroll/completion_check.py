"""What Payroll adds to an employee's profile completion: a salary (PO decision 2026-12-20).

HR asks every registered check; Payroll registers this one in ``apps.ready`` and HR never imports
Payroll. Payroll decides whom it pays: a person with a salary on record is paid; a person with no
salary is paid too unless their branch is in a country where nobody on the payroll works (the
head office abroad). Where nobody has a salary yet, everyone is still to be set up.
"""

from django.db.models import Q

from orgflow.modules.organization.interface import organization_today
from orgflow.modules.payroll.models import EmployeeSalary
from orgflow.modules.people.interface import Employee


def salary_check(employee: Employee) -> bool | None:
    """``True``: a salary is in force or scheduled. ``False``: it is missing. ``None``: this
    payroll does not pay the employee, so the item does not apply."""
    today = organization_today()
    in_force = Q(effective_to__isnull=True) | Q(effective_to__gte=today)
    if EmployeeSalary.objects.filter(in_force, employee_id=employee.pk).exists():
        return True
    country = employee.branch.country if employee.branch_id and employee.branch else ""
    if not country:
        return False
    paid = set(
        EmployeeSalary.objects.exclude(employee__branch__country="")
        .values_list("employee__branch__country", flat=True)
        .distinct()
    )
    if paid and country not in paid:
        return None
    return False


__all__ = ["salary_check"]
