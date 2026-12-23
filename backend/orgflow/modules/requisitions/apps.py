from django.apps import AppConfig


class RequisitionsConfig(AppConfig):
    name = "orgflow.modules.requisitions"
    label = "requisitions"
    verbose_name = "Requisitions"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.requisitions import policies

        register_subject_handler("requisitions.request", policies.RequisitionApprovalHandler())
        register_policy(
            "requisitions.attachment",
            FileAccessPolicy(
                module="requisitions",
                feature="requisitions.requests",
                attach_permission="requisitions.request.create",
                can_read=policies.can_read_attachment,
                can_attach_to=policies.can_attach_to,
            ),
        )

        from orgflow.modules.printing.interface import register_kind
        from orgflow.modules.requisitions import pdfdocs

        register_kind(
            pdfdocs.KIND,
            "Requisition",
            pdfdocs.sample,
            module="requisitions",
            feature="requisitions.requests",
            sections=pdfdocs.SECTIONS,
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="requisitions.report",
                title="Requisitions",
                module="requisitions",
                feature="requisitions.reports",
                permission="requisitions.report.view",
                description="Requests by status, type and department.",
                path="/requisitions/report",
                filters=("group", "department"),
                csv=True,
            )
        )
        from orgflow.modules.modules.interface import register_department_provider
        from orgflow.modules.requisitions import department_summary

        register_department_provider(
            "requisitions",
            department_summary.provider,
            feature="requisitions.requests",
            order=60,
        )

        from orgflow.modules.modules.interface import register_overview_provider
        from orgflow.modules.requisitions import overview

        register_overview_provider(
            "requisitions",
            "requisitions",
            "requisitions.reports",
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=80,
        )
