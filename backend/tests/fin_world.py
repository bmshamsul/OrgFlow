"""Shared setup for the Finance tests: the leave world (Alice manages Carol, Carol manages Dina,
Bob works in HR, Fin in Finance; clock fixed at Monday 2031-03-03 08:00 UTC; a temporary file
store) with Finance enabled, BDT as the organization currency, two categories and the employee
grants (own claims and advances) for everyone.

Dina (Mobile, under Engineering) is the usual claimant; Carol, her line manager, approves. The
head of Mobile is Bob, who is not on her reporting line, so the large-claim level reaches him.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.approvals import services as engine
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.files.interface import upload
from orgflow.modules.finance import advances, base, budgets, categories, claims
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from tests.leave_world import MONDAY, LeaveWorld, day

V = "/api/v1/"
__all__ = ["MONDAY", "V", "FinWorld", "day"]

EMPLOYEE: tuple[tuple[str, str], ...] = (
    ("finance.expense.create", "own"),
    ("finance.advance.create", "own"),
)
# Everything the Finance Officer of the demo holds, organization wide.
OFFICER: tuple[tuple[str, str], ...] = tuple(
    (f"finance.{code}", "organization")
    for code in (
        "reimbursement.manage",
        "advance.manage",
        "category.manage",
        "budget.manage",
        "report.view",
        "expense.view",
        "advance.view",
        "budget.view",
    )
)
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


@dataclass
class FinWorld:
    lw: LeaveWorld
    travel: Any
    meals: Any

    @property
    def w(self) -> Any:
        return self.lw.w

    def client(self, name: str) -> Any:
        return self.lw.client(name)

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def emp(self, name: str) -> Any:
        return self.lw.emp(name)

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        self.lw.grant(name, *grants)

    def officer(self, name: str = "bob") -> Any:
        self.grant(name, *OFFICER)
        return self.client(name)

    def category(self, code: str, **extra: Any) -> Any:
        return categories.create_category({"name": code.title(), "code": code, **extra})

    def item(self, amount: str = "500", **extra: Any) -> dict[str, Any]:
        return {
            "date": day(-1),
            "category_id": str(self.meals.pk),
            "description": "Lunch",
            "amount": amount,
            **extra,
        }

    def claim(
        self, who: str = "dina", amount: str = "500", *, submit: bool = True, **extra: Any
    ) -> Any:
        data = {"title": "Client visit", "items": [self.item(amount)], **extra}
        user = self.user(who)
        return (
            claims.create_and_submit(data, user=user)
            if submit
            else claims.create_draft(data, user=user)
        )

    def decide(self, request_id: Any, decision: str = "approved", comment: str = "") -> None:
        """The person asked at the current level decides."""
        from orgflow.modules.approvals.models import ApprovalStep

        step = ApprovalStep.objects.select_related("approver").get(
            request_id=request_id, decision__isnull=True
        )
        engine.decide(str(request_id), step.approver, decision, comment)

    def approve(self, claim: Any, who: str = "carol") -> Any:
        claim.refresh_from_db()
        engine.decide(str(claim.approval_request_id), self.user(who), "approved")
        claim.refresh_from_db()
        return claim

    def approved(self, who: str = "dina", amount: str = "500") -> Any:
        return self.approve(self.claim(who, amount))

    def receipt(self, who: str = "dina") -> Any:
        return upload(
            user=self.user(who), purpose=base.PURPOSE, filename="receipt.pdf", content=PDF
        )

    def budget(self, department: str = "Mobile", **extra: Any) -> Any:
        data = {
            "name": "Mobile 2031",
            "department_id": str(self.w.departments[department].pk),
            "year": 2031,
            "lines": [{"category_id": str(self.meals.pk), "allocated": "1000"}],
            **extra,
        }
        made = budgets.create_budget(data, user=self.user("bob"))
        return budgets.update_budget(made.pk, {"status": "active"}, user=self.user("bob"))

    def advance(self, who: str = "dina", amount: str = "10000", settle_in: int = 30) -> Any:
        return advances.request_advance(
            {"purpose": "Trade fair", "amount": amount, "expected_settlement_on": day(settle_in)},
            user=self.user(who),
        )

    def paid_advance(self, who: str = "dina", amount: str = "10000", settle_in: int = 30) -> Any:
        made = self.advance(who, amount, settle_in)
        self.decide(made.approval_request_id)
        self.grant("bob", ("finance.advance.manage", "organization"))
        return advances.pay_advance(
            made.pk, {"paid_on": day(0), "method": "bank"}, user=self.user("bob")
        )


@pytest.fixture
def fw(lw: LeaveWorld) -> Iterator[FinWorld]:
    org.update_organization({"base_currency": "BDT"})
    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    lw.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=lw.w.employees["fin"],
    )
    for name in ("alice", "bob", "carol", "dina", "fin"):
        lw.grant(name, *EMPLOYEE)
    org.update_department(lw.w.departments["Mobile"].pk, {"head_id": str(lw.w.employees["bob"].pk)})
    meals = categories.create_category(
        {"name": "Meals", "code": "meals", "requires_receipt_above": "1000"}
    )
    travel = categories.create_category({"name": "Travel", "code": "travel"})
    yield FinWorld(lw, travel, meals)


def at(moment: dt.datetime, monkeypatch: pytest.MonkeyPatch) -> None:
    from orgflow.common import clock

    monkeypatch.setattr(clock, "now", lambda: moment)
