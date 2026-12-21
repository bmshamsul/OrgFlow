"""Shared setup for the Phase 7 tests (Announcements, Messaging, Documents, Calendar): the leave
world (Alice manages Carol, Carol manages Dina; Bob works in HR; Fin is in Finance; clock fixed at
Monday 2031-03-03 08:00 UTC; the organization time zone is UTC unless a test sets one) with the
four modules enabled and Fin given an account.

Alice (Engineering, HQ), Bob (HR, HQ), Carol (Backend, Plant), Dina (Mobile, HQ), Fin (Finance,
Plant). Engineering has the sub-departments Backend and Mobile. ``grant`` gives a person a role.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from tests.leave_world import MONDAY, NOW, LeaveWorld

V = "/api/v1/"
__all__ = ["MONDAY", "NOW", "V", "CommWorld", "at"]
MODULES = ("announcements", "messaging", "documents", "calendar")


def at(days: int = 0, hours: int = 0) -> dt.datetime:
    return NOW + dt.timedelta(days=days, hours=hours)


@dataclass
class CommWorld:
    lw: LeaveWorld

    @property
    def w(self) -> Any:
        return self.lw.w

    def user(self, name: str) -> Any:
        return self.lw.user(name)

    def client(self, name: str) -> Any:
        return self.lw.client(name)

    def emp(self, name: str) -> Any:
        return self.lw.emp(name)

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        self.lw.grant(name, *grants)

    def dept(self, name: str) -> Any:
        return self.w.departments[name]

    def branch(self, name: str) -> Any:
        return self.w.branches[name]

    def enable(self, *keys: str) -> None:
        for key in keys:
            module_services.set_module(key, True, actor=SYSTEM_ACTOR)

    def now(self, monkeypatch: pytest.MonkeyPatch, moment: dt.datetime) -> None:
        monkeypatch.setattr(clock, "now", lambda: moment)


@pytest.fixture
def cw(lw: LeaveWorld) -> Iterator[CommWorld]:
    world = CommWorld(lw)
    world.enable(*MODULES)
    lw.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=lw.w.employees["fin"],
    )
    yield world
