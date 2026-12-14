"""Shared setup for the leave, approvals, files and notifications tests: the authorization world
(Alice manages Carol, Carol manages Dina), Leave enabled, a fixed clock and a temporary file store.

The clock is fixed at Monday 2031-03-03 so day counts do not depend on when the tests run.
"""

import datetime as dt
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.leave import services as leave
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role

V = "/api/v1/"
NOW = dt.datetime(2031, 3, 3, 8, 0, tzinfo=dt.UTC)  # a Monday
MONDAY = NOW.date()


def day(offset: int) -> str:
    return (MONDAY + dt.timedelta(days=offset)).isoformat()


@dataclass
class LeaveWorld:
    w: World
    annual: Any
    sick: Any
    unpaid: Any
    _granted: set[Any] = field(default_factory=set)

    def user(self, name: str) -> User:
        return self.w.fresh(name)

    def emp(self, name: str) -> Any:
        return self.w.employees[name].pk

    def client(self, name: str) -> APIClient:
        client = APIClient()
        pair = sessions.start_token_family(self.user(name))
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
        return client

    def grant(self, name: str, *grants: tuple[str, str]) -> None:
        key = (name, grants)
        if key in self._granted:
            return
        self._granted.add(key)
        give(self.w.users[name], make_role(f"role-{name}-{len(self._granted)}", *grants))

    def apply(self, name: str, start: int, end: int | None = None, **extra: Any) -> Any:
        user = self.user(name)
        data = {
            "leave_type_id": str(extra.pop("leave_type", self.annual).pk),
            "start_date": day(start),
            "end_date": day(start if end is None else end),
            **extra,
        }
        return leave.apply(user.employee_id, data, user=user)


@pytest.fixture(autouse=False)
def fixed_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "now", lambda: NOW)


@pytest.fixture
def files_dir(settings: Any, tmp_path: Path) -> Path:
    settings.ORGFLOW_FILES_DIR = str(tmp_path / "files")
    return tmp_path / "files"


@pytest.fixture
def lw(db: Any, fixed_clock: None, files_dir: Path) -> Iterator[LeaveWorld]:
    org.create_organization({"name": "Example", "weekly_off_days": ["saturday", "sunday"]})
    world = build_world()
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    annual = leave.create_type(
        {
            "name": "Annual",
            "code": "AL",
            "annual_days": "18",
            "carry_forward_max": "5",
            "allows_half_day": True,
        }
    )
    sick = leave.create_type({"name": "Sick", "code": "SL", "annual_days": "14"})
    unpaid = leave.create_type(
        {"name": "Unpaid", "code": "UL", "paid": False, "allow_negative": True}
    )
    yield LeaveWorld(world, annual, sick, unpaid)
