"""Shared setup for the Sales tests: the leave world (Alice manages Carol, Carol manages Dina; Bob
works in HR; clock fixed at Monday 2031-03-03 08:00 UTC; Asia/Dhaka is not set, so UTC) with Sales
enabled, BDT as the organization currency, two tax rates, two items and one customer.

Alice (Engineering, HQ), Carol (Backend, Plant) and Dina (Mobile, HQ) are the salespeople; Bob is
the usual finance person. ``grant`` gives a person a role with the listed permissions.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from orgflow.modules.sales import config, invoices, parties, quotations
from tests.leave_world import MONDAY, LeaveWorld, day

V = "/api/v1/"
__all__ = ["MONDAY", "V", "SalesWorld", "day", "effective", "fetch_invoice", "fetch_quotation"]

# What a salesperson holds: customers (organization wide) and their own documents.
EXECUTIVE: tuple[tuple[str, str], ...] = (
    ("sales.party.view", "organization"),
    ("sales.party.manage", "organization"),
    ("sales.quotation.view", "own"),
    ("sales.quotation.manage", "own"),
    ("sales.invoice.view", "own"),
    ("sales.invoice.manage", "own"),
)


def everything(scope: str) -> tuple[tuple[str, str], ...]:
    return (
        ("sales.party.view", "organization"),
        ("sales.party.manage", "organization"),
        *((f"sales.{code}", scope) for code in DOCUMENT_CODES),
    )


DOCUMENT_CODES = (
    "quotation.view",
    "quotation.manage",
    "invoice.view",
    "invoice.manage",
    "invoice.issue",
    "invoice.void",
    "payment.record",
    "report.view",
)


@dataclass
class SalesWorld:
    lw: LeaveWorld
    vat15: Any
    vat5: Any
    design: Any  # a service, VAT 15%
    laptop: Any  # a product, no tax
    customer: Any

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

    def exec(self, name: str = "dina") -> Any:
        self.grant(name, *EXECUTIVE)
        return self.client(name)

    def lines(self, *extra: dict[str, Any]) -> list[dict[str, Any]]:
        return list(extra) or [
            {"item_id": str(self.design.pk), "quantity": "2", "unit_price": "1000"}
        ]

    def quotation_data(self, **extra: Any) -> dict[str, Any]:
        return {"party_id": str(self.customer.pk), "lines": self.lines(), **extra}

    def quote(self, who: str = "dina", **extra: Any) -> Any:
        return quotations.create_quotation(self.quotation_data(**extra), user=self.user(who))

    def accepted(self, who: str = "dina", **extra: Any) -> Any:
        q = self.quote(who, **extra)
        quotations.send(q.pk, user=self.user(who))
        return quotations.accept(q.pk, user=self.user(who))

    def draft(self, who: str = "dina", **extra: Any) -> Any:
        return invoices.create_invoice(self.quotation_data(**extra), user=self.user(who))

    def issued(self, who: str = "dina", **extra: Any) -> Any:
        made = self.draft(who, **extra)
        self.grant(who, ("sales.invoice.issue", "own"))
        return invoices.issue(made.pk, user=self.user(who))


def fetch_invoice(pk: Any) -> Any:
    """The invoice as the API reads it (with its effective status), or fail."""
    found = invoices.get_invoice(pk)
    assert found is not None
    return found


def fetch_quotation(pk: Any) -> Any:
    found = quotations.get_quotation(pk)
    assert found is not None
    return found


def effective(pk: Any, today: dt.date | None = None) -> str:
    """``issued``, ``overdue``, ``paid`` ... as of ``today`` (default: the organization's today)."""
    from orgflow.modules.sales import base, selectors

    found = selectors.invoices(today or base.today()).get(pk=pk)
    return str(getattr(found, "effective_status"))  # noqa: B009


@pytest.fixture
def sw(lw: LeaveWorld) -> Iterator[SalesWorld]:
    org.update_organization({"base_currency": "BDT"})
    module_services.set_module("sales", True, actor=SYSTEM_ACTOR)
    vat15 = config.create_tax_rate({"name": "VAT 15%", "percent": "15"})
    vat5 = config.create_tax_rate({"name": "VAT 5%", "percent": "5"})
    design = config.create_item(
        {
            "name": "Design work",
            "kind": "service",
            "unit": "hour",
            "unit_price": "1000",
            "default_tax_id": str(vat15.pk),
        }
    )
    laptop = config.create_item(
        {"name": "Laptop", "kind": "product", "unit": "pcs", "unit_price": "60000"}
    )
    user = lw.user("alice")
    lw.grant("alice", ("sales.party.manage", "organization"), ("sales.party.view", "organization"))
    customer = parties.create_party(
        {"name": "Acme Traders", "email": "buy@acme.example", "payment_terms_days": 30}, user=user
    )
    yield SalesWorld(lw, vat15, vat5, design, laptop, customer)


def moment(days: int = 0, hour: int = 8) -> dt.datetime:
    return dt.datetime.combine(MONDAY + dt.timedelta(days=days), dt.time(hour), tzinfo=dt.UTC)
