"""The Phase 4 demo seeds (development and test databases only) and the demo grants."""

from pathlib import Path
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.forms.models import Form
from orgflow.modules.organization.models import Branch
from orgflow.modules.people.models import Employee
from orgflow.modules.projects.models import Project
from orgflow.modules.requisitions.models import RequisitionType
from orgflow.modules.tasks.models import Task

pytestmark = pytest.mark.django_db


def test_the_demo_company_gets_requisitions_tasks_projects_and_forms(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    assert {t.name for t in RequisitionType.objects.all()} == {
        "Spare parts purchase",
        "Demo machine for showroom",
        "Training request",
    }
    assert RequisitionType.objects.get(name="Spare parts purchase").amount_required
    forms = {f.name: f for f in Form.objects.all()}
    assert forms["IT support request"].requires_approval
    assert not forms["Service visit report"].requires_approval
    assert Task.objects.filter(context_type="").count() >= 20
    assert Task.objects.filter(due_on__lt=__import__("datetime").date.today()).exists()
    projects = list(Project.objects.all())
    assert len(projects) == 3 and Branch.objects.count() == 3
    by_name = {p.name: p for p in projects}
    assert (
        by_name["Gazipur factory installation: 120 machines"].owner.job_title == "Service Manager"
    )
    assert by_name["Chattogram showroom launch"].owner.job_title == "Branch Manager"
    ctg = by_name["Chattogram showroom launch"]
    # Every Chittagong sales person is a member (the branch filter runs before the cap of six).
    assert set(ctg.members.values_list("employee__employee_code", flat=True)) == set(
        Employee.objects.filter(branch__code="CTG").values_list("employee_code", flat=True)
    )
    assert by_name["Dealer training program"].owner.job_title == "Head of Sales Bangladesh"
    for project in projects:
        assert project.members.filter(role="owner", employee=project.owner).count() == 1
        assert Task.objects.filter(context_id=str(project.pk)).count() == 5
    # Nothing is switched on by the seed.
    from orgflow.modules.modules.interface import current

    state = current().state
    assert not any(
        state.is_module_enabled(k) for k in ("requisitions", "tasks", "projects", "forms")
    )
    # Running it again changes nothing.
    for command in (
        "seed_demo_requisitions",
        "seed_demo_tasks",
        "seed_demo_projects",
        "seed_demo_forms",
    ):
        call_command(command)
    assert RequisitionType.objects.count() == 3 and Project.objects.count() == 3


def test_the_demo_access_levels_carry_the_new_permissions(tmp_path: Path) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    for key in ("requisitions", "tasks", "projects", "forms"):
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)

    def scope(email: str, code: str) -> Any:
        return resolve(User.objects.get(email=email), code)

    assert not scope("dhaka.sales@zoje.test", "requisitions.request.create").empty
    assert not scope("dhaka.sales@zoje.test", "tasks.task.create").empty
    assert not scope("dhaka.sales@zoje.test", "forms.submission.create").empty
    assert scope("dhaka.sales@zoje.test", "projects.project.create").empty  # an employee
    assert not scope("sales.head@zoje.test", "tasks.task.assign").empty
    assert not scope("ctg.manager@zoje.test", "requisitions.request.fulfil").empty
    assert scope("hr.head@zoje.test", "forms.form.manage").all
    assert scope("chairman@zoje.test", "tasks.report.view").all
    assert scope("chairman@zoje.test", "tasks.task.view").empty  # reports only
    # The Administrator holds none of them.
    admin = "admin@zoje.test"
    for code in (
        "requisitions.request.view",
        "tasks.task.view",
        "projects.project.view",
        "forms.form.manage",
        "forms.submission.view",
    ):
        assert scope(admin, code).empty
