from django.apps import AppConfig


class ApprovalsConfig(AppConfig):
    name = "orgflow.modules.approvals"
    label = "approvals"
    verbose_name = "Approvals"

    def ready(self) -> None:
        from orgflow.modules.approvals.handlers import on_leave_approved, on_user_deactivated
        from orgflow.modules.modules.interface import subscribe

        subscribe("accounts.user_deactivated", module="approvals")(on_user_deactivated)
        subscribe("leave.application_approved", module="approvals")(on_leave_approved)
