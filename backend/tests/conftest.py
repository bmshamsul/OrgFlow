from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any

import pytest
from django.core.cache import cache

from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from tests.dummy_modules.manifests import DUMMY_MANIFESTS

pytest_plugins = [
    "tests.leave_world",  # fixtures: lw, files_dir, fixed_clock
    "tests.hr_world",  # fixture: hw
    "tests.attendance_world",  # fixture: aw
    "tests.pay_world",  # fixture: pw
    "tests.p4_world",  # fixture: p4 (Phase 4 modules enabled)
    "tests.fin_world",  # fixture: fw (Finance enabled)
    "tests.sales_world",  # fixture: sw (Sales enabled)
    "tests.recr_world",  # fixture: rw (Recruitment and HR enabled)
    "tests.perf_world",  # fixture: pf (Performance enabled)
    "tests.train_world",  # fixture: tw (Training enabled)
    "tests.comm_world",  # fixture: cw (Announcements, Messaging, Documents, Calendar enabled)
]


@dataclass
class FakeUser:
    is_authenticated: bool = True


class AllowCodes:
    def __init__(self, *codes: str) -> None:
        self.codes = set(codes)

    def has_permission(self, user: Any, code: str) -> bool:
        return code in self.codes


@pytest.fixture(autouse=True)
def _clear_cache() -> Iterator[None]:
    cache.clear()  # throttling state
    yield
    cache.clear()


@pytest.fixture
def dummy_registry() -> ModuleRegistry:
    return ModuleRegistry([*current().registry, *DUMMY_MANIFESTS])


DummyRuntime = Callable[..., Any]


@pytest.fixture
def dummy_runtime(dummy_registry: ModuleRegistry) -> Iterator[DummyRuntime]:
    """Call ``dummy_runtime(enabled_modules=..., permissions=...)`` to set state for one test."""
    stack: list[Any] = []

    def apply(*, permissions: tuple[str, ...] = (), **state: Any) -> InMemoryModuleStateProvider:
        provider = InMemoryModuleStateProvider(dummy_registry, **state)
        ctx = override(
            registry=dummy_registry, state=provider, permissions=AllowCodes(*permissions)
        )
        ctx.__enter__()
        stack.append(ctx)
        return provider

    apply()
    yield apply
    while stack:
        stack.pop().__exit__(None, None, None)


@pytest.fixture
def gate_urls(settings: Any, dummy_runtime: DummyRuntime) -> DummyRuntime:
    settings.ROOT_URLCONF = "tests.urls_gates"
    return dummy_runtime
