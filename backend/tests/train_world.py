"""Shared setup for the Training tests: the leave world (Alice heads Engineering and manages Carol,
Carol manages Dina, Bob works in HR, Fin in Finance and has no manager; clock Monday 2031-03-03
08:00 UTC, organization time zone UTC) with Training enabled.

Bob is HR: manage the catalogue, enrol and read the report, all at organization scope. Alice holds
the enrolment right for her department only (Engineering with Backend and Mobile). Nobody else
holds anything. dan and fay are Administrators. The clock moves 5 ms with every reading so that
records made one after the other keep their order (the waiting list).
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.training import catalogue
from orgflow.modules.training.models import Course, Enrolment, Session
from tests.leave_world import NOW, LeaveWorld

V = "/api/v1/"
HR = (
    ("training.catalogue.manage", "organization"),
    ("training.enrolment.manage", "organization"),
    ("training.report.view", "organization"),
)


def at(day: int, hour: int = 9) -> str:
    """An ISO date and time ``day`` days after the world's Monday, in UTC."""
    moment = dt.datetime.combine(NOW.date() + dt.timedelta(days=day), dt.time(hour), tzinfo=dt.UTC)
    return moment.isoformat()


@dataclass
class TrainWorld:
    lw: LeaveWorld
    state: dict[str, Any] = field(default_factory=lambda: {"base": NOW, "n": 0})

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

    def travel(self, to: dt.datetime) -> None:
        """Move the clock to ``to`` (it keeps ticking by 5 ms a reading from there)."""
        self.state["base"] = to
        self.state["n"] = 0

    def course(self, title: str = "Fire safety", **extra: Any) -> Course:
        data = {"title": title, "duration_hours": "3", "provider": "Fire Service", **extra}
        return catalogue.create_course(data, user=self.user("bob"))

    def session(
        self,
        course: Course | None = None,
        *,
        start: int = 7,
        hours: int = 3,
        **extra: Any,
    ) -> Session:
        found = course or Course.objects.filter(title="Fire safety").first() or self.course()
        data = {
            "starts_at": at(start),
            "ends_at": at(start, 9 + hours),
            "venue": "Room 1",
            "trainer_name": "Mr Rafiq",
            **extra,
        }
        made = catalogue.create_session(found.pk, data, user=self.user("bob"))
        return catalogue.get_session(made.pk) or made

    def enrol(self, session: Session, *names: str, by: str = "bob") -> dict[str, Any]:
        response = self.client(by).post(
            f"{V}training/sessions/{session.pk}/enrolments",
            {"employee_ids": [str(self.emp(n).pk) for n in names]},
            format="json",
        )
        assert response.status_code == 200, response.content
        result: dict[str, Any] = response.json()
        return result

    def row(self, session: Session, name: str) -> Enrolment:
        return Enrolment.objects.filter(session=session, employee=self.emp(name)).latest(
            "created_at"
        )


@pytest.fixture
def tw(lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch) -> Iterator[TrainWorld]:
    world = TrainWorld(lw)

    def now() -> dt.datetime:
        world.state["n"] += 1
        base: dt.datetime = world.state["base"]
        return base + dt.timedelta(milliseconds=5 * world.state["n"])

    monkeypatch.setattr(clock, "now", now)
    module_services.set_module("training", True, actor=SYSTEM_ACTOR)
    world.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=world.w.employees["fin"],
    )
    world.grant("bob", *HR)
    world.grant("alice", ("training.enrolment.manage", "department"))
    yield world
