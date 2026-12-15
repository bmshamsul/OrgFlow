"""Shared setup for the attendance tests: the leave world (Alice manages Carol, Carol manages Dina;
Bob works in HR) with Attendance enabled, a General shift 09:00 to 18:00 as the default shift, and a
clock the tests move. Weekly days off are Saturday and Sunday; the time zone is UTC unless a test
changes it. The default clock is Monday 2031-03-03 09:00 UTC.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts import sessions
from orgflow.modules.attendance import config
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from tests.leave_world import MONDAY, LeaveWorld

V = "/api/v1/"


def utc(day: dt.date | str, time: str = "09:00") -> str:
    """An ISO timestamp in UTC for a date and an HH:MM time."""
    return f"{day}T{time}:00Z"


class ClockedClient(APIClient):
    """A client that signs in again on every request, so a test can move the clock by hours
    without the access token expiring."""

    def __init__(self, load_user: Any) -> None:
        super().__init__()
        self._load_user = load_user

    def request(self, **kwargs: Any) -> Any:
        pair = sessions.start_token_family(self._load_user())
        self.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
        return super().request(**kwargs)


@dataclass
class AttWorld:
    lw: LeaveWorld
    mp: pytest.MonkeyPatch
    shift: Any

    def at(self, day: dt.date | str, time: str = "09:00") -> dt.datetime:
        """Move the clock to ``time`` UTC on ``day``."""
        moment = dt.datetime.fromisoformat(utc(day, time).replace("Z", "+00:00"))
        self.mp.setattr(clock, "now", lambda: moment)
        return moment

    def day(self, offset: int = 0) -> dt.date:
        return MONDAY + dt.timedelta(days=offset)

    def client(self, name: str) -> Any:
        return ClockedClient(lambda: self.lw.user(name))

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def emp(self, name: str) -> Any:
        return self.lw.emp(name)

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        self.lw.grant(name, *grants)

    def timezone(self, name: str) -> None:
        org.update_organization({"timezone": name})


@pytest.fixture
def aw(lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch) -> Iterator[AttWorld]:
    module_services.set_module("attendance", True, actor=SYSTEM_ACTOR)
    shift = config.create_shift(
        {"name": "General", "start_time": "09:00", "end_time": "18:00", "break_minutes": 60}
    )
    config.update_settings({"default_shift_id": str(shift.pk)})
    world = AttWorld(lw, monkeypatch, shift)
    world.at(MONDAY)
    yield world
