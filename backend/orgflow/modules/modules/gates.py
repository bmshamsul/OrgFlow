"""The four enforcement gates (module-architecture.md section 5; DR-09 order).

1. API gate: ``GatePermission`` on every DRF view, driven by the view's ``module``, ``feature`` and
   ``access`` declaration. Order: authentication (and pending forced password change), module gate,
   feature gate, permission.
2. Service gate: ``@requires_module``.
3. Job gate: ``@module_task`` skips with a recorded reason.
4. Consumer gate: ``check_consumer`` for calls into platform services.

This module must not import ``rest_framework.views`` at runtime: DRF reads
``DEFAULT_PERMISSION_CLASSES`` (which names ``GatePermission``) while defining ``APIView``.
"""

import functools
import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, ParamSpec, TypeVar

from rest_framework import exceptions as drf
from rest_framework.permissions import BasePermission

from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    PasswordChangeRequired,
    TwoStepSetupRequired,
)
from orgflow.modules.modules import runtime

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.views import APIView

SYSTEM = "system"
"""Module value for module-independent infrastructure routes (health, server discovery)."""

job_logger = logging.getLogger("orgflow.jobs")
P = ParamSpec("P")
R = TypeVar("R")


@dataclass(frozen=True)
class Public:
    """No authentication needed."""


@dataclass(frozen=True)
class Authenticated:
    """Any authenticated user."""


@dataclass(frozen=True)
class RequiresPermission:
    code: str


Access = Public | Authenticated | RequiresPermission
AccessDeclaration = Access | Mapping[str, Access]
"""A single rule for every method, or one rule per HTTP method (``{"GET": ..., "POST": ...}``)."""
PUBLIC = Public()
AUTHENTICATED = Authenticated()


class DeclarationError(Exception):
    """A view's route declaration is missing or invalid."""


@dataclass(frozen=True)
class RouteDeclaration:
    module: str
    feature: str | None
    access: Mapping[str, Access]

    def for_method(self, method: str) -> Access:
        rule = self.access.get(method.upper())
        if rule is None:
            # Methods without a rule (HEAD, OPTIONS) follow GET, else the first declared rule.
            rule = self.access.get("GET") or next(iter(self.access.values()))
        return rule


def declaration_of(view_cls: type[Any]) -> RouteDeclaration:
    """Return the validated declaration of a view class or raise ``DeclarationError``."""
    module = getattr(view_cls, "module", None)
    feature = getattr(view_cls, "feature", None)
    access = getattr(view_cls, "access", None)
    name = view_cls.__qualname__
    if not isinstance(module, str) or not module:
        raise DeclarationError(f"{name} does not declare `module`")
    rules: dict[str, Any]
    if isinstance(access, (Public, Authenticated, RequiresPermission)):
        rules = {m: access for m in ("GET", "POST", "PUT", "PATCH", "DELETE")}
    elif isinstance(access, Mapping) and access:
        rules = {str(k).upper(): v for k, v in access.items()}
        methods = {m.upper() for m in getattr(view_cls, "http_method_names", ())} - {
            "OPTIONS",
            "HEAD",
        }
        missing = sorted(m for m in methods if hasattr(view_cls, m.lower()) and m not in rules)
        if missing:
            raise DeclarationError(f"{name} declares no access for {', '.join(missing)}")
    else:
        rules = {}
    if not rules or not all(
        isinstance(r, (Public, Authenticated, RequiresPermission)) for r in rules.values()
    ):
        raise DeclarationError(
            f"{name} does not declare `access` (PUBLIC, AUTHENTICATED or RequiresPermission)"
        )
    registry = runtime.current().registry
    if module != SYSTEM and module not in registry:
        raise DeclarationError(f"{name} declares unknown module {module!r}")
    if feature is not None:
        if not isinstance(feature, str) or not registry.has_feature(feature):
            raise DeclarationError(f"{name} declares unknown feature {feature!r}")
        if registry.feature(feature)[0].key != module:
            raise DeclarationError(
                f"{name}: feature {feature!r} does not belong to module {module!r}"
            )
    for rule in rules.values():
        if isinstance(rule, RequiresPermission):
            if not registry.has_permission(rule.code):
                raise DeclarationError(f"{name} requires unknown permission {rule.code!r}")
            owner = registry.permission(rule.code)[0].key
            if module != SYSTEM and owner != module:
                raise DeclarationError(
                    f"{name}: permission {rule.code!r} belongs to module {owner!r}"
                )
    return RouteDeclaration(module=module, feature=feature, access=rules)


def ensure_enabled(module: str, feature: str | None = None) -> None:
    """Raise ``ModuleDisabled`` or ``FeatureDisabled`` when the module or feature is off."""
    if module == SYSTEM:
        return
    state = runtime.current().state
    if not state.is_module_enabled(module):
        raise ModuleDisabled()
    if feature is not None and not state.is_feature_enabled(feature):
        raise FeatureDisabled()


def _is_authenticated(user: Any) -> bool:
    return user is not None and bool(getattr(user, "is_authenticated", False))


class GatePermission(BasePermission):
    """API gate. Raises so that each check has its own error code."""

    def has_permission(self, request: "Request", view: "APIView") -> bool:
        declaration = declaration_of(type(view))
        access = declaration.for_method(request.method or "GET")
        if not isinstance(access, Public):
            if not _is_authenticated(request.user):
                raise drf.NotAuthenticated()
            # A user with a pending forced password change may use only the views that allow it
            # (password change, logout, /me): security-architecture.md 3a.5.
            if getattr(request.user, "must_change_password", False) and not getattr(
                view, "allowed_with_pending_password_change", False
            ):
                raise PasswordChangeRequired()
            # A holder of a sensitive level without two-step sign-in may only set it up when the
            # organization requires it (the flag is on the session, set at sign-in).
            if getattr(request.auth, "two_step_required", False) and not getattr(
                view, "allowed_with_pending_two_step", False
            ):
                raise TwoStepSetupRequired()
        ensure_enabled(declaration.module, declaration.feature)
        if isinstance(access, RequiresPermission):
            checker = runtime.current().permissions
            if not checker.has_permission(request.user, access.code):
                raise drf.PermissionDenied()
        return True


def requires_module(
    module: str, feature: str | None = None
) -> Callable[[Callable[P, R]], Callable[P, R]]:
    """Service gate: the decorated service raises when the module or feature is disabled, whatever
    the caller (HTTP, job, event handler)."""

    def decorator(func: Callable[P, R]) -> Callable[P, R]:
        @functools.wraps(func)
        def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
            ensure_enabled(module, feature)
            return func(*args, **kwargs)

        return wrapper

    return decorator


@dataclass(frozen=True)
class JobSkipped:
    module: str
    feature: str | None
    reason: str


def module_task(
    module: str, feature: str | None = None
) -> Callable[[Callable[P, R]], Callable[P, R | JobSkipped]]:
    """Job gate: checks state when the task starts; a disabled module or feature skips the task,
    logs the reason and returns ``JobSkipped`` (persisted job records arrive with ``jobs`` in
    Phase 2)."""

    def decorator(func: Callable[P, R]) -> Callable[P, R | JobSkipped]:
        @functools.wraps(func)
        def wrapper(*args: P.args, **kwargs: P.kwargs) -> R | JobSkipped:
            try:
                ensure_enabled(module, feature)
            except (ModuleDisabled, FeatureDisabled) as exc:
                skipped = JobSkipped(module=module, feature=feature, reason=exc.code)
                job_logger.warning(
                    "job skipped",
                    extra={"job": func.__qualname__, "module_key": module, "reason": exc.code},
                )
                return skipped
            return func(*args, **kwargs)

        return wrapper

    return decorator


class ConsumerNotDeclared(RuntimeError):
    """A module called a platform service not declared in its manifest (a programming error)."""


@dataclass(frozen=True)
class Consumer:
    """Who a platform-service call is made for."""

    module: str
    feature: str | None = None
    purpose: str | None = None


def check_consumer(service: str, consumer: Consumer) -> None:
    """Consumer gate: every platform-service operation calls this first."""
    registry = runtime.current().registry
    if service not in registry or registry.get(service).kind != "platform":
        raise ConsumerNotDeclared(f"{service!r} is not a platform service")
    if consumer.module not in registry:
        raise ConsumerNotDeclared(f"unknown consumer module {consumer.module!r}")
    declared = registry.get(consumer.module).consumes
    if service not in declared:
        raise ConsumerNotDeclared(
            f"module {consumer.module!r} does not declare that it consumes {service!r}"
        )
    if consumer.purpose is not None and registry.purpose_owner(consumer.purpose) != (
        service,
        consumer.module,
    ):
        raise ConsumerNotDeclared(
            f"purpose {consumer.purpose!r} is not registered by {consumer.module!r} for {service!r}"
        )
    if consumer.feature is not None and (
        not registry.has_feature(consumer.feature)
        or registry.feature(consumer.feature)[0].key != consumer.module
    ):
        raise ConsumerNotDeclared(
            f"feature {consumer.feature!r} does not belong to {consumer.module!r}"
        )
    ensure_enabled(consumer.module, consumer.feature)
