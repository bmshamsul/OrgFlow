"""Process-wide registry, state provider and permission checker, set at startup."""

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Protocol

from orgflow.modules.modules.registry import ModuleRegistry
from orgflow.modules.modules.state import ModuleStateProvider


class PermissionChecker(Protocol):
    def has_permission(self, user: Any, code: str) -> bool: ...


class DenyAllPermissionChecker:
    """Until roles exist (P1-F) nobody holds any permission: permission-gated routes fail closed."""

    def has_permission(self, user: Any, code: str) -> bool:
        return False


@dataclass(frozen=True)
class Runtime:
    registry: ModuleRegistry
    state: ModuleStateProvider
    permissions: PermissionChecker


_runtime: Runtime | None = None


def configure(runtime: Runtime) -> None:
    global _runtime
    _runtime = runtime


def current() -> Runtime:
    if _runtime is None:
        raise RuntimeError(
            "the module registry is not configured (is orgflow.modules.modules installed?)"
        )
    return _runtime


@contextmanager
def override(
    *,
    registry: ModuleRegistry | None = None,
    state: ModuleStateProvider | None = None,
    permissions: PermissionChecker | None = None,
) -> Iterator[Runtime]:
    """Temporarily replace parts of the runtime (tests)."""
    previous = current()
    replacement = Runtime(
        registry=registry or previous.registry,
        state=state or previous.state,
        permissions=permissions or previous.permissions,
    )
    configure(replacement)
    try:
        yield replacement
    finally:
        configure(previous)


def install_permission_checker(checker: PermissionChecker) -> None:
    """Called once at startup by the accounts module (P1-F) to replace the deny-all checker."""
    configure(Runtime(registry=current().registry, state=current().state, permissions=checker))
