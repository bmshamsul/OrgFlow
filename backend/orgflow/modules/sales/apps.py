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

        from orgflow.modules.printing.interface import register_kind
        from orgflow.modules.sales import pdfdocs

        register_kind(
            "sales.quotation",
            "Quotation",
            pdfdocs.sample(False),
            module="sales",
            feature="sales.quotations",
            sections=pdfdocs.sections("Prepared for"),
            columns=pdfdocs.DEFS,
        )
        register_kind(
            "sales.invoice",
            "Invoice",
            pdfdocs.sample(True),
            module="sales",
            feature="sales.invoices",
            sections=pdfdocs.sections("Bill to"),
            columns=pdfdocs.DEFS,
        )

        from orgflow.modules.modules.interface import ReportDescriptor, register_report

        register_report(
            ReportDescriptor(
                key="sales.reports",
                title="Quotations and invoices",
                module="sales",
                feature="sales.reports",
                permission="sales.report.view",
                description="Quotations, invoices, receivables by age and sales for a period.",
                path="/sales/reports",
                filters=("period", "party", "owner"),
                csv=True,
            )
        )

        from orgflow.modules.modules.interface import register_overview_provider
        from orgflow.modules.sales import overview

        register_overview_provider(
            "sales",
            "sales",
            None,
            overview.provider,
            permissions=(overview.PERMISSION,),
            order=70,
        )
