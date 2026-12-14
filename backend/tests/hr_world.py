"""Shared setup for the HR tests: the authorization world with HR enabled, a fixed clock and a
temporary file store. Alice manages Carol, Carol manages Dina; Bob works in HR."""

from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role

V = "/api/v1/"


@dataclass
class HrWorld:
    w: World
    _granted: set[Any] = field(default_factory=set)

    def user(self, name: str) -> User:
        return self.w.fresh(name)

    def emp(self, name: str) -> Any:
        return self.w.employees[name]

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

    def field_id(self, key: str) -> str:
        from orgflow.modules.hr.models import HrField

        return str(HrField.objects.get(key=key).pk)


def organization_scope(*codes: str) -> tuple[tuple[str, str], ...]:
    return tuple((code, "organization") for code in codes)


@pytest.fixture
def hw(db: Any, fixed_clock: None, files_dir: Path) -> Iterator[HrWorld]:
    org.create_organization({"name": "Example", "weekly_off_days": ["saturday", "sunday"]})
    world = build_world()
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    yield HrWorld(world)
