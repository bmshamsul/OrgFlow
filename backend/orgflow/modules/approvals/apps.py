from django.apps import AppConfig


class ApprovalsConfig(AppConfig):
    name = "orgflow.modules.approvals"
    label = "approvals"
    verbose_name = "Approvals"

    def ready(self) -> None:
        from orgflow.modules.approvals.handlers import (
            on_access_changed,
            on_employee_changed,
            on_leave_approved,
            on_user_deactivated,
        )
        from orgflow.modules.modules.interface import subscribe

        subscribe("accounts.user_deactivated", module="approvals")(on_user_deactivated)
        subscribe("leave.application_approved", module="approvals")(on_leave_approved)
        subscribe("accounts.access_changed", module="approvals")(on_access_changed)
        subscribe("people.employee_changed", module="approvals")(on_employee_changed)

        from orgflow.modules.approvals import overview
        from orgflow.modules.modules.interface import register_overview_provider

        register_overview_provider(
            "approvals",
            "approvals",
            None,
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=95,
        )
