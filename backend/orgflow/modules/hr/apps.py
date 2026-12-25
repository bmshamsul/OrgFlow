from django.apps import AppConfig


class HrConfig(AppConfig):
    name = "orgflow.modules.hr"
    label = "hr"
    verbose_name = "Human resources"

    def ready(self) -> None:
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.hr import history, onboarding, policies, report_dimension
        from orgflow.modules.modules.interface import subscribe
        from orgflow.modules.people.interface import register_dimension

        register_policy(
            "hr.document",
            FileAccessPolicy(
                module="hr",
                feature="hr.documents",
                attach_permission="hr.document.manage",
                can_read=policies.can_read_document,
                can_attach_to=policies.can_attach_document,
            ),
        )
        register_policy(
            "hr.request_document",
            FileAccessPolicy(
                module="hr",
                feature="hr.documents",
                attach_permission=None,
                can_read=policies.can_read_document,
                can_attach_to=policies.can_attach_requested_document,
                can_upload=policies.can_upload_requested,
            ),
        )
        register_policy(
            "hr.onboarding_evidence",
            FileAccessPolicy(
                module="hr",
                feature="hr.onboarding",
                attach_permission=None,
                can_read=policies.can_read_evidence,
                can_attach_to=policies.can_attach_evidence,
                can_upload=policies.can_upload_evidence,
            ),
        )
        register_policy(
            "hr.field_file",
            FileAccessPolicy(
                module="hr",
                feature="hr.profiles",
                attach_permission="hr.profile.update",
                can_read=policies.can_read_field_file,
                can_attach_to=policies.can_attach_field_file,
            ),
        )
        subscribe("people.employee_changed", module="hr")(history.on_employee_changed)
        subscribe("people.employee_changed", module="hr")(onboarding.on_employee_created)
        from orgflow.modules.hr import exits

        subscribe("accounts.user_deactivated", module="hr")(exits.on_user_deactivated)
        register_dimension(
            "employment_type",
            "Employment type",
            report_dimension.employment_type,
            module="hr",
            feature="hr.profiles",
        )
