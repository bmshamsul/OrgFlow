"""The demo history gives everybody who left an exit and an approved, paid final settlement
(delivery B), consistent with their dates, and a second run adds nothing."""

import datetime as dt
from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.hr.models import EmployeeExit, OnboardingChecklist
from orgflow.modules.modules import services as module_services
from orgflow.modules.payroll.models import FinalSettlement
from orgflow.modules.people.models import Employee
from tests.test_seed_demo_history import MODULES

pytestmark = pytest.mark.django_db


def test_leavers_get_an_exit_and_a_paid_settlement_and_a_second_run_adds_nothing(
    tmp_path: Path,
) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    for key in MODULES:
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    call_command("seed_demo_history", "--from", "2026-08-01", stdout=StringIO())
    leaver = Employee.objects.get(work_email="hasan.mahmud@zoje.test")
    assert leaver.status == "inactive" and leaver.left_on == dt.date(2026, 9, 30)
    found = EmployeeExit.objects.get(employee=leaver)
    assert found.status == "ended" and found.last_working_day == leaver.left_on
    assert found.notice_given_on is None or found.notice_given_on < found.last_working_day
    checklist = OnboardingChecklist.objects.get(employee=leaver, purpose="offboarding")
    assert (
        checklist.status == "complete" and checklist.tasks.filter(done_at__isnull=True).count() == 0
    )
    settlement = FinalSettlement.objects.get(employee=leaver)
    assert settlement.status == "paid"
    assert settlement.last_working_day == leaver.left_on
    assert settlement.paid_on == leaver.left_on + dt.timedelta(days=2)
    assert (
        settlement.decided_at is not None
        and settlement.decided_at.date() == leaver.left_on + dt.timedelta(days=1)
    )
    assert settlement.prepared_by_id != settlement.decided_by_id  # a second person approved
    exits_before = EmployeeExit.objects.count()
    settlements_before = FinalSettlement.objects.count()
    assert exits_before >= 1 and settlements_before == exits_before
    call_command("seed_demo_history", "--from", "2026-08-01", stdout=StringIO())
    assert EmployeeExit.objects.count() == exits_before
    assert FinalSettlement.objects.count() == settlements_before


def test_every_leaver_is_settled_from_2024_even_when_notice_is_short(tmp_path: Path) -> None:
    """Over the whole range some resignations come with short notice and little pay due; the demo
    waives the shortfall (as HR would) instead of stopping on a negative settlement, and every
    leaver ends with a paid settlement."""
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    for key in MODULES:
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    call_command("seed_demo_history", "--from", "2024-01-01", stdout=StringIO())
    leavers = Employee.objects.filter(status="inactive", left_on__isnull=False)
    assert leavers.exists()
    for person in leavers:
        settlement = FinalSettlement.objects.get(employee=person)
        assert settlement.status == "paid", person.work_email
        net = (settlement.calculated.get("result") or {}).get("net")
        assert net is not None and float(net) >= 0, person.work_email
