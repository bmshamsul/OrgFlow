"""The demo company follows the authority tree (PO, 2026-12-14)."""

from pathlib import Path

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.organization.models import Branch
from orgflow.modules.people.models import Employee

pytestmark = pytest.mark.django_db


def test_the_demo_company_has_a_chairman_two_branches_and_scoped_access(tmp_path: Path) -> None:
    secrets_file = tmp_path / "accounts.txt"
    call_command("seed_demo_company", passwords_file=str(secrets_file))
    assert oct(secrets_file.stat().st_mode)[-3:] == "600"
    assert len(secrets_file.read_text().splitlines()) == User.objects.count()
    chairman = Employee.objects.get(job_title="Chairman")
    assert chairman.manager is None
    md = Employee.objects.get(job_title="Managing Director")
    assert md.manager == chairman
    ctg = Branch.objects.get(code="CTG")
    assert ctg.head is not None and ctg.head.manager == md
    # Every branch employee reports, through the branch tree, to the branch manager.
    for e in Employee.objects.filter(branch=ctg).exclude(pk=ctg.head.pk):
        chain, step = [], e
        while step.manager is not None and step.manager.branch_id == ctg.pk:
            chain.append(step.manager)
            step = step.manager
        assert chain and chain[-1] == ctg.head
    sales_manager = Employee.objects.get(job_title="Branch Sales Manager", branch=ctg)
    assert sales_manager.dotted_line_manager == Employee.objects.get(job_title="Head of Sales")
    everyone = list(Employee.objects.all())

    def sees(email: str) -> int:
        scope = resolve(User.objects.get(email=email), "people.employee.view")
        return sum(1 for e in everyone if scope.contains_employee(e))

    assert sees("ctg.manager@meghna.test") == Employee.objects.filter(branch=ctg).count()
    assert sees("ctg.sales@meghna.test") == 1
    assert sees("md@meghna.test") == len(everyone)
    assert not User.objects.get(email="admin@meghna.test").employee_id
    with pytest.raises(Exception, match="already has data"):
        call_command("seed_demo_company", passwords_file=str(tmp_path / "again.txt"))
