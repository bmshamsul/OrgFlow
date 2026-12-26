"""Shared setup for the Performance tests: the leave world (Alice heads Engineering and manages
Carol, Carol manages Dina, Bob works in HR, Fin in Finance; clock fixed at Monday 2031-03-03) with
Performance enabled.

Bob is HR (cycle manager and view all), everyone else holds nothing. Alice, Bob and Fin have no
manager, so a cycle asks HR to choose their reviewer. dan and fay are Administrators.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.performance import cycles
from orgflow.modules.performance.models import Review, ReviewCycle
from tests.leave_world import LeaveWorld

V = "/api/v1/"
HR = (("performance.cycle.manage", "organization"), ("performance.review.view_all", "organization"))
SELF_DUE, MANAGER_DUE, SIGNOFF_DUE = "2031-03-10", "2031-03-17", "2031-03-24"


def cycle_data(**extra: Any) -> dict[str, Any]:
    return {
        "name": "2030 annual review",
        "period_start": "2030-01-01",
        "period_end": "2030-12-31",
        "self_due": SELF_DUE,
        "manager_due": MANAGER_DUE,
        **extra,
    }


@dataclass
class PerfWorld:
    lw: LeaveWorld

    @property
    def w(self) -> Any:
        return self.lw.w

    def client(self, name: str) -> APIClient:
        return self.lw.client(name)

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def emp(self, name: str) -> Any:
        return self.w.employees[name]

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        self.lw.grant(name, *grants)

    def cycle(self, *, open_it: bool = True, **extra: Any) -> ReviewCycle:
        made = cycles.create_cycle(cycle_data(**extra), user=self.user("bob"))
        if open_it:
            cycles.open_cycle(made.pk, user=self.user("bob"))
        return cycles.get_cycle(made.pk) or made

    def review(self, name: str, cycle: ReviewCycle | None = None) -> Review:
        found = cycle or ReviewCycle.objects.latest("created_at")
        return Review.objects.select_related("cycle", "employee").get(
            cycle=found, employee=self.emp(name)
        )

    def ratings(
        self, review: Review, rating: int = 4, comment: str = "Good"
    ) -> list[dict[str, Any]]:
        return [
            {"competency_id": str(c.pk), "rating": rating, "comment": comment}
            for c in review.cycle.competencies.all()
        ]

    def self_review(self, name: str, review: Review | None = None, **extra: Any) -> Any:
        found = review or self.review(name)
        data = {"ratings": self.ratings(found, 3, "mine"), "goals": "Grow", **extra}
        return self.client(name).post(
            f"{V}performance/reviews/{found.pk}/steps/self", data, format="json"
        )

    def manager_review(self, who: str, name: str, **extra: Any) -> Any:
        found = self.review(name)
        data = {
            "ratings": self.ratings(found, 5, "great"),
            "overall_rating": 4,
            "comments": "Solid",
            **extra,
        }
        return self.client(who).post(
            f"{V}performance/reviews/{found.pk}/steps/manager", data, format="json"
        )


@pytest.fixture
def pf(lw: LeaveWorld) -> Iterator[PerfWorld]:
    module_services.set_module("performance", True, actor=SYSTEM_ACTOR)
    world = PerfWorld(lw)
    world.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=world.w.employees["fin"],
    )
    world.grant("bob", *HR)
    yield world
