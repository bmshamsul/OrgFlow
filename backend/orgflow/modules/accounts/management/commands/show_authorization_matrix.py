"""List every route with its module, feature and access rule per method (P1-F.2 verification)."""

from typing import Any

from django.core.management.base import BaseCommand
from django.urls import URLPattern, URLResolver, get_resolver

from orgflow.modules.modules.interface import Public, RequiresPermission, declaration_of


def _walk(patterns: Any, prefix: str = "") -> Any:
    for entry in patterns:
        if isinstance(entry, URLResolver):
            yield from _walk(entry.url_patterns, prefix + str(entry.pattern))
        elif isinstance(entry, URLPattern):
            yield prefix + str(entry.pattern), entry


class Command(BaseCommand):
    help = "Print route x method x access."

    def handle(self, *args: Any, **options: Any) -> None:
        for route, pattern in _walk(get_resolver().url_patterns):
            view = pattern.callback.cls
            declaration = declaration_of(view)
            for method in ("GET", "POST", "PATCH", "PUT", "DELETE"):
                if not hasattr(view, method.lower()):
                    continue
                rule = declaration.for_method(method)
                access = (
                    f"permission {rule.code}"
                    if isinstance(rule, RequiresPermission)
                    else "public"
                    if isinstance(rule, Public)
                    else "authenticated"
                )
                feature = declaration.feature or "-"
                self.stdout.write(
                    f"{method:6} /{route:55} {declaration.module:13} {feature:26} {access}"
                )
