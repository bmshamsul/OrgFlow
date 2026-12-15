from typing import Any

from django.apps import AppConfig
from django.core import checks


class JobsConfig(AppConfig):
    name = "orgflow.modules.jobs"
    label = "jobs"
    verbose_name = "Jobs"

    def ready(self) -> None:
        checks.register(check_task_declarations, checks.Tags.models)


def check_task_declarations(app_configs: Any = None, **kwargs: Any) -> list[checks.CheckMessage]:
    """Every task must belong to a registered module and one of its features, and an optional
    module that has tasks must declare that it consumes ``jobs`` (otherwise ``enqueue`` refuses)."""
    from orgflow.modules.jobs import registry
    from orgflow.modules.modules.interface import current

    modules = current().registry
    problems: list[checks.CheckMessage] = []
    registry.autodiscover()
    for spec in registry.all_tasks():
        if spec.module not in modules:
            problems.append(
                checks.Error(
                    f"task {spec.name!r} names unknown module {spec.module!r}",
                    id="orgflow.E003",
                )
            )
            continue
        manifest = modules.get(spec.module)
        if spec.feature is not None and not modules.has_feature(spec.feature):
            problems.append(
                checks.Error(
                    f"task {spec.name!r} names unknown feature {spec.feature!r}",
                    id="orgflow.E003",
                )
            )
        elif spec.feature is not None and not spec.feature.startswith(f"{spec.module}."):
            problems.append(
                checks.Error(
                    f"task {spec.name!r}: feature {spec.feature!r} is not a feature of "
                    f"module {spec.module!r}",
                    id="orgflow.E003",
                )
            )
        if manifest.kind == "optional" and "jobs" not in manifest.consumes:
            problems.append(
                checks.Error(
                    f"module {spec.module!r} has task {spec.name!r} but does not declare "
                    "that it consumes 'jobs'",
                    id="orgflow.E004",
                )
            )
    return problems
