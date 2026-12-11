"""Route-declaration enforcement: every URL must map to a ``DeclaredAPIView`` with a valid
declaration and the API gate. Run when the URLconf loads, by ``manage.py check`` and by a test."""

from collections.abc import Iterable, Iterator
from typing import Any

from django.core.exceptions import ImproperlyConfigured
from django.urls import URLPattern, URLResolver
from rest_framework.views import APIView

from orgflow.modules.modules.gates import DeclarationError, GatePermission, declaration_of


class RouteDeclarationError(ImproperlyConfigured):
    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        super().__init__("Undeclared or invalid routes:\n- " + "\n- ".join(problems))


def _walk(patterns: Iterable[Any], prefix: str = "") -> Iterator[tuple[str, URLPattern]]:
    for entry in patterns:
        if isinstance(entry, URLResolver):
            yield from _walk(entry.url_patterns, prefix + str(entry.pattern))
        elif isinstance(entry, URLPattern):
            yield prefix + str(entry.pattern), entry


def route_problems(patterns: Iterable[Any]) -> list[str]:
    problems = []
    for route, pattern in _walk(patterns):
        callback = pattern.callback
        view_cls = getattr(callback, "cls", None) or getattr(callback, "view_class", None)
        if view_cls is None or not issubclass(view_cls, APIView):
            problems.append(f"/{route}: not a DRF class-based view, so the gates cannot run")
            continue
        try:
            declaration_of(view_cls)
        except DeclarationError as exc:
            problems.append(f"/{route}: {exc}")
            continue
        if GatePermission not in tuple(view_cls.permission_classes):
            problems.append(f"/{route}: {view_cls.__qualname__} does not use GatePermission")
    return problems


def enforce_route_declarations(patterns: Iterable[Any]) -> None:
    problems = route_problems(patterns)
    if problems:
        raise RouteDeclarationError(problems)
