"""Shared setup for the Phase 4 tests (requisitions, tasks, projects, forms): the leave world
(Alice manages Carol, Carol manages Dina, Bob works in HR, Fin in Finance; clock fixed at Monday
2031-03-03 08:00 UTC; a temporary file store) with the four modules enabled."""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import pytest

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from tests.leave_world import MONDAY, LeaveWorld, day

V = "/api/v1/"
__all__ = ["MONDAY", "V", "P4World", "day"]

# What an ordinary employee holds in the demo: make tasks and requisitions for themselves, fill
# in forms.
EMPLOYEE: tuple[tuple[str, str], ...] = (
    ("requisitions.request.create", "own"),
    ("tasks.task.create", "own"),
    ("forms.submission.create", "own"),
)


@dataclass
class P4World:
    lw: LeaveWorld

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

    def staff(self, *names: str) -> None:
        """Everyone named holds the ordinary employee grants."""
        for name in names:
            self.grant(name, *EMPLOYEE)

    def enable(self, *keys: str) -> None:
        for key in keys:
            module_services.set_module(key, True, actor=SYSTEM_ACTOR)


@pytest.fixture
def p4(lw: LeaveWorld) -> Iterator[P4World]:
    world = P4World(lw)
    world.enable("requisitions", "tasks", "projects", "forms")
    # Fin (Finance, Plant) gets an account too: someone the other people do not reach.
    world.w.users["fin"] = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=world.w.employees["fin"],
    )
    world.staff("alice", "bob", "carol", "dina", "fin")
    yield world
