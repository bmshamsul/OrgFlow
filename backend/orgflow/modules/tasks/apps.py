from django.apps import AppConfig


class TasksConfig(AppConfig):
    name = "orgflow.modules.tasks"
    label = "tasks"
    verbose_name = "Tasks"

    def ready(self) -> None:
        from orgflow.modules.calendar.interface import register_task_provider
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.tasks import calendar_source, policies

        # Calendar shows the viewer's own task due dates; it never imports Tasks.
        register_task_provider("tasks", calendar_source.due_tasks, feature="tasks.tasks")

        register_policy(
            "tasks.attachment",
            FileAccessPolicy(
                module="tasks",
                feature="tasks.tasks",
                attach_permission="tasks.task.create",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="tasks.report",
                title="Tasks",
                module="tasks",
                feature="tasks.reports",
                permission="tasks.report.view",
                description="Tasks by status, assignee, department or priority, with overdue.",
                path="/tasks/report",
                filters=("group", "department"),
                csv=True,
            )
        )
        from orgflow.modules.modules.interface import register_department_provider
        from orgflow.modules.tasks import department_summary

        register_department_provider(
            "tasks",
            department_summary.provider,
            feature="tasks.tasks",
            order=70,
        )

        from orgflow.modules.modules.interface import register_overview_provider
        from orgflow.modules.tasks import overview

        register_overview_provider(
            "tasks",
            "tasks",
            "tasks.reports",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=90,
        )
