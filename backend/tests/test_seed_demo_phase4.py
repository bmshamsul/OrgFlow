"""The Phase 4 demo seeds (development and test databases only) and the demo grants."""

from pathlib import Path
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.forms.models import Form
from orgflow.modules.organization.models import Branch
from orgflow.modules.projects.models import Project
from orgflow.modules.requisitions.models import RequisitionType
from orgflow.modules.tasks.models import Task

pytestmark = pytest.mark.django_db


def test_the_demo_company_gets_requisitions_tasks_projects_and_forms(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    assert {t.name for t in RequisitionType.objects.all()} == {
        "Purchase",
        "Equipment",
        "Training request",
    }
    assert RequisitionType.objects.get(name="Purchase").amount_required
    forms = {f.name: f for f in Form.objects.all()}
    assert forms["IT support request"].requires_approval and not forms["Feedback"].requires_approval
    assert Task.objects.filter(context_type="").count() >= 20
    assert Task.objects.filter(due_on__lt=__import__("datetime").date.today()).exists()
    projects = list(Project.objects.all())
    assert len(projects) == Branch.objects.count() == 3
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

    assert not scope("ho.sales@meghna.test", "requisitions.request.create").empty
    assert not scope("ho.sales@meghna.test", "tasks.task.create").empty
    assert not scope("ho.sales@meghna.test", "forms.submission.create").empty
    assert scope("ho.sales@meghna.test", "projects.project.create").empty  # an employee
    assert not scope("ctg.salesmanager@meghna.test", "tasks.task.assign").empty
    assert not scope("ctg.manager@meghna.test", "requisitions.request.fulfil").empty
    assert scope("hr.head@meghna.test", "forms.form.manage").all
    assert scope("chairman@meghna.test", "tasks.report.view").all
    assert scope("chairman@meghna.test", "tasks.task.view").empty  # reports only
    # The Administrator holds none of them.
    admin = "admin@meghna.test"
    for code in (
        "requisitions.request.view",
        "tasks.task.view",
        "projects.project.view",
        "forms.form.manage",
        "forms.submission.view",
    ):
        assert scope(admin, code).empty
