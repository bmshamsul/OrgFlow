"""Builds and validates the module registry when Django starts; a bad registry stops the process."""

from typing import Any

from django.apps import AppConfig
from django.conf import settings
from django.core import checks


class ModulesConfig(AppConfig):
    name = "orgflow.modules.modules"
    label = "modules"
    verbose_name = "Module registry"

    def ready(self) -> None:
        from orgflow.modules.modules import runtime
        from orgflow.modules.modules.registry import ModuleRegistry
        from orgflow.modules.modules.state import DatabaseModuleStateProvider

        registry = ModuleRegistry.from_paths(settings.ORGFLOW_MODULE_MANIFESTS)
        runtime.configure(
            runtime.Runtime(
                registry=registry,
                state=DatabaseModuleStateProvider(
                    registry, ttl=float(settings.ORGFLOW_MODULE_STATE_TTL_SECONDS)
                ),
                permissions=runtime.DenyAllPermissionChecker(),
            )
        )
        checks.register(check_routes, checks.Tags.urls)


def check_routes(app_configs: Any = None, **kwargs: Any) -> list[checks.CheckMessage]:
    from django.urls import get_resolver

    from orgflow.modules.modules.routes import route_problems

    return [
        checks.Error(problem, id="orgflow.E001")
        for problem in route_problems(get_resolver().url_patterns)
    ]
