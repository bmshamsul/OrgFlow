"""Requisitions' part of the department report: requests still open."""

from orgflow.modules.modules.interface import DepartmentContext, Figure, Section
from orgflow.modules.requisitions.models import Requisition


def provider(ctx: DepartmentContext) -> Section:
    mine = Requisition.objects.filter(ctx.reach.employee_q("requester__")).filter(
        department_id__in=ctx.department_ids
    )
    status = Requisition.Status
    return Section(
        module="requisitions",
        key="requisitions",
        title="Requisitions",
        figures=(
            Figure("waiting", "Waiting for approval", mine.filter(status=status.SUBMITTED).count()),
            Figure(
                "to_fulfil",
                "Approved, not yet fulfilled",
                mine.filter(status=status.APPROVED).count(),
            ),
        ),
        path="/requisitions/report",
    )
