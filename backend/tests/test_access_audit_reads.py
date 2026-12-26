"""Permission audit 2026-12-26, F10: reads and exports of pay and personal data leave a security
audit entry that says who and what, never the figures."""

import json
import uuid

import pytest

from orgflow.modules.audit.models import AuditEntry
from tests.comm_world import CommWorld
from tests.hr_world import HrWorld
from tests.leave_world import LeaveWorld
from tests.pay_world import PayWorld, V
from tests.test_hr_values import VIEW, profile
from tests.test_payroll_payslips import published, slip_of

pytestmark = pytest.mark.django_db


def entries(action: str) -> list[AuditEntry]:
    return list(AuditEntry.objects.filter(action=action).order_by("at"))


def test_a_csv_export_leaves_one_security_entry_with_the_row_count(pw: PayWorld) -> None:
    run = pw.new_run()
    officer = pw.officer()
    response = officer.get(f"{V}payroll/reports/export?report=lines&run={run.pk}")
    assert response.status_code == 200
    (entry,) = entries("export.csv")
    assert entry.severity == "security" and entry.module == "payroll"
    assert entry.actor_user_id == pw.user("bob").pk
    assert entry.context["rows"] == 5 and entry.entity_id.endswith("payroll/reports/export")
    # Neither the figures nor the filters' values are in the entry.
    dump = json.dumps([entry.context, entry.changes])
    assert str(run.pk) not in dump and "50000" not in dump


def test_a_failed_or_empty_export_leaves_nothing(pw: PayWorld) -> None:
    officer = pw.officer()
    assert officer.get(f"{V}payroll/reports/export?report=nothing").status_code == 400
    assert pw.client("dina").get(f"{V}payroll/reports/export?report=lines").status_code == 403
    assert not entries("export.csv")


def test_salaries_are_audited_when_somebody_with_the_view_right_reads_them(pw: PayWorld) -> None:
    viewer = pw.client("alice", ("payroll.salary.view", "organization"))
    assert viewer.get(f"{V}payroll/salaries").status_code == 200
    assert viewer.get(f"{V}payroll/employees/{pw.emp('dina').pk}/salary").status_code == 200
    kinds = {(e.entity_type, e.entity_id == "list") for e in entries("salary.view")}
    assert kinds == {("payroll.salary", True), ("payroll.salary", False)}
    assert all(e.severity == "security" for e in entries("salary.view"))


def test_a_payslip_is_audited_for_a_reader_who_is_not_its_owner(pw: PayWorld) -> None:
    run = published(pw)
    slip = slip_of(run, pw, "dina")
    pw.client("dina", ("payroll.payslip.view", "own"))  # the owner reads: no entry
    owner = pw.lw.client("dina")
    assert owner.get(f"{V}payroll/payslips/{slip.pk}").status_code == 200
    assert owner.get(f"{V}payroll/payslips/{slip.pk}/download").status_code == 200
    assert not entries("payslip.view") and not entries("payslip.download")
    officer = pw.officer("bob")
    assert officer.get(f"{V}payroll/payslips/{slip.pk}").status_code == 200
    assert officer.get(f"{V}payroll/payslips/{slip.pk}/download").status_code == 200
    (viewed,) = entries("payslip.view")
    (downloaded,) = entries("payslip.download")
    assert viewed.actor_user_id == pw.user("bob").pk == downloaded.actor_user_id
    assert viewed.entity_id == str(slip.pk) and viewed.severity == "security"


def test_private_hr_values_are_audited_when_somebody_else_reads_them(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, ("hr.private.view", "organization"))
    hw.grant("alice", VIEW)
    assert profile(hw, "alice", "dina").status_code == 200  # no private right: nothing to record
    assert not entries("hr_private.view")
    assert profile(hw, "bob", "dina").status_code == 200
    (entry,) = entries("hr_private.view")
    assert entry.actor_user_id == hw.user("bob").pk and entry.entity_id == str(hw.emp("dina").pk)
    assert entry.severity == "security"


def test_a_moderator_reading_the_reported_messages_is_audited(cw: CommWorld) -> None:
    cw.grant("bob", ("messaging.admin.moderate", "organization"))
    assert cw.client("bob").get(f"{V}messaging/reports").status_code == 200
    (entry,) = entries("message.moderator_read")
    assert entry.actor_user_id == cw.user("bob").pk and entry.severity == "security"


def test_opening_a_leave_attachment_or_a_cv_is_audited_for_a_reader_who_did_not_upload_it(
    lw: LeaveWorld,
) -> None:
    from orgflow.modules.files.models import FileObject
    from orgflow.modules.files.services import audit_read

    mine = FileObject(
        purpose="leave.attachment", original_name="note.pdf", uploaded_by=lw.user("dina")
    )
    mine.pk = uuid.uuid4()
    audit_read(mine, lw.user("dina"), "file.download")
    assert not entries("file.download")
    audit_read(mine, lw.user("bob"), "file.download")
    audit_read(mine, lw.user("bob"), "file.view")
    other = FileObject(purpose="announcements.attachment", original_name="x.pdf")
    other.pk = uuid.uuid4()
    audit_read(other, lw.user("bob"), "file.download")  # not a sensitive purpose
    (got,) = entries("file.download")
    assert got.context["purpose"] == "leave.attachment" and got.severity == "security"
    assert len(entries("file.view")) == 1
