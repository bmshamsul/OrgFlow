from django.apps import AppConfig


class AccountsConfig(AppConfig):
    name = "orgflow.modules.accounts"
    label = "accounts"
    verbose_name = "Accounts"

    def ready(self) -> None:
        from django.core.exceptions import ImproperlyConfigured
        from django.db.models.signals import post_migrate

        from orgflow.modules.accounts import schema  # noqa: F401 - registers OpenAPI auth schemes
        from orgflow.modules.accounts.authorization import (
            ScopePermissionChecker,
            management_problems,
        )
        from orgflow.modules.modules.interface import current, install_permission_checker

        problems = management_problems(current().registry)
        if problems:
            raise ImproperlyConfigured("Invalid permission registry:\n- " + "\n- ".join(problems))
        install_permission_checker(ScopePermissionChecker())
        from orgflow.modules.organization.interface import register_department_deactivation_check

        register_department_deactivation_check(_targets_check)
        from orgflow.modules.accounts.handlers import on_employee_changed
        from orgflow.modules.modules.interface import subscribe

        subscribe("people.employee_changed", module="accounts")(on_employee_changed)
        post_migrate.connect(_sync_after_migrate, sender=self)


def _sync_after_migrate(**kwargs: object) -> None:
    from orgflow.modules.accounts.authorization import sync_permissions

    sync_permissions()


def _targets_check(department_id: object) -> str | None:
    from orgflow.modules.accounts.roles import targets_referencing_department

    count = targets_referencing_department(department_id)  # type: ignore[arg-type]
    return f"{count} role assignment target(s) point at this department." if count else None
