"""Helpers for API views of the core capabilities: the acting user, scope sets and checks."""

from typing import cast

from rest_framework.request import Request

from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.modules.accounts.authorization import ScopeSet, resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import Actor


def acting_user(request: Request) -> User:
    return cast(User, request.user)


def actor(request: Request) -> Actor:
    return Actor(user_id=acting_user(request).pk)


def scope(request: Request, code: str) -> ScopeSet:
    return resolve(request.user, code)


def require_scope(request: Request, code: str) -> ScopeSet:
    found = scope(request, code)
    if found.empty:
        raise PermissionDenied()
    return found


def require_all(request: Request, code: str) -> None:
    if not scope(request, code).all:
        raise PermissionDenied()


def in_scope_or_404(allowed: bool, what: str = "Not found.") -> None:
    """Out-of-scope objects are reported as absent (authorization-model.md 4 rule 6)."""
    if not allowed:
        raise NotFound(what)


def has(request: Request, code: str) -> bool:
    return not scope(request, code).empty
