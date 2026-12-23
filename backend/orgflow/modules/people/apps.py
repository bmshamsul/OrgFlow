from django.apps import AppConfig


class PeopleConfig(AppConfig):
    name = "orgflow.modules.people"
    label = "people"
    verbose_name = "People"

    def ready(self) -> None:
        from orgflow.modules.modules.interface import (
            ReportDescriptor,
            register_department_provider,
            register_overview_provider,
            register_report,
        )
        from orgflow.modules.people import department_summary, overview

        register_report(
            ReportDescriptor(
                key="people.employees",
                title="Employees",
                module="people",
                feature="people.directory",
                permission="people.report.view",
                description="Headcount, joiners and leavers by department, branch, job title "
                "and employment type.",
                path="/reports/employees",
                filters=("period", "department", "branch", "job_title", "employment_type"),
                csv=True,
            )
        )
        register_department_provider(
            "people", department_summary.provider, feature="people.directory", order=10
        )
        register_overview_provider(
            "people",
            "people",
            "people.directory",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=10,
        )
