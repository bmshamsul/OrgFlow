from typing import Any

from django.apps import AppConfig
from django.core import checks


class FilesConfig(AppConfig):
    name = "orgflow.modules.files"
    label = "files"
    verbose_name = "Files"

    def ready(self) -> None:
        checks.register(check_purpose_policies, checks.Tags.models)


def check_purpose_policies(app_configs: Any = None, **kwargs: Any) -> list[checks.CheckMessage]:
    """Every purpose a module registers in its manifest needs a FileAccessPolicy from that module
    (otherwise no file of that purpose could ever be read or attached)."""
    from orgflow.modules.files import policies
    from orgflow.modules.modules.interface import current

    registered = policies.registered_purposes()
    problems: list[checks.CheckMessage] = []
    for manifest in current().registry:
        for purpose in manifest.consumes.get("files", ()):
            if purpose not in registered:
                problems.append(
                    checks.Error(
                        f"file purpose {purpose!r} of module {manifest.key!r} has no "
                        "FileAccessPolicy registered",
                        id="orgflow.E002",
                    )
                )
    return problems
