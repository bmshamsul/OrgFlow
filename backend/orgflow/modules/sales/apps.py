from django.apps import AppConfig


class SalesConfig(AppConfig):
    name = "orgflow.modules.sales"
    label = "sales"
    verbose_name = "Sales"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.sales import policies

        for purpose, spec in policies.FILE_PURPOSES.items():
            register_policy(
                purpose,
                FileAccessPolicy(
                    module="sales",
                    feature=spec.feature,
                    attach_permission=spec.attach_permission,
                    can_read=policies.can_read_file,
                    can_attach_to=policies.can_attach_to,
                ),
            )
