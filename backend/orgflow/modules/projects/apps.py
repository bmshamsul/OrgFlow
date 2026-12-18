from django.apps import AppConfig


class ProjectsConfig(AppConfig):
    name = "orgflow.modules.projects"
    label = "projects"
    verbose_name = "Projects"

    def ready(self) -> None:
        from orgflow.modules.projects import taskcontext
        from orgflow.modules.tasks.interface import TaskContext, register_context

        # Tasks asks these only while Projects is enabled; Tasks never imports this module.
        register_context(
            "projects.project",
            TaskContext(
                module="projects",
                feature="projects.projects",
                label=taskcontext.labels,
                can_view=taskcontext.can_view,
                viewable=taskcontext.viewable,
                can_manage=taskcontext.can_manage,
                can_assign=taskcontext.can_assign,
            ),
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="projects.report",
                title="Projects",
                module="projects",
                feature="projects.reports",
                permission="projects.report.view",
                description="Projects by status, with progress and overdue work.",
                path="/projects/report",
                filters=("status", "department"),
                csv=True,
            )
        )
        from orgflow.modules.modules.interface import register_department_provider
        from orgflow.modules.projects import department_summary

        register_department_provider(
            "projects",
            department_summary.provider,
            feature="projects.projects",
            order=80,
        )
