from django.apps import AppConfig


class OrganizationConfig(AppConfig):
    name = "orgflow.modules.organization"
    label = "organization"
    verbose_name = "Organization"

    def ready(self) -> None:
        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="organization.departments",
                title="Department report",
                module="organization",
                feature="organization.departments",
                permission="organization.report.view",
                description="One department at a glance: people, leave, attendance, expenses, "
                "requisitions, tasks and projects, from the modules that are on.",
                path="/reports/departments",
                filters=("department", "month"),
                csv=True,
            )
        )
