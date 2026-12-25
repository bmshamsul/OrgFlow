from django.apps import AppConfig


class RecruitmentConfig(AppConfig):
    name = "orgflow.modules.recruitment"
    label = "recruitment"
    verbose_name = "Recruitment"

    def ready(self) -> None:
        from orgflow.modules.approvals.interface import register_subject_handler
        from orgflow.modules.files.interface import FileAccessPolicy, register_policy
        from orgflow.modules.printing.interface import register_kind
        from orgflow.modules.recruitment import pdfdocs, policies
        from orgflow.modules.recruitment.config import PURPOSE, SUBJECT

        register_subject_handler(SUBJECT, policies.PositionApprovalHandler())
        register_policy(
            PURPOSE,
            FileAccessPolicy(
                module="recruitment",
                feature="recruitment.candidates",
                attach_permission="recruitment.hiring.manage",
                can_read=policies.can_read_cv,
                can_attach_to=policies.can_attach_cv,
                allow_media=False,
                public_kinds=("pdf", "docx"),
                public_max_bytes=10 * 1024 * 1024,
            ),
        )
        register_kind(
            pdfdocs.KIND,
            "Offer letter",
            pdfdocs.sample,
            module="recruitment",
            feature="recruitment.candidates",
            sections=pdfdocs.SECTIONS,
        )
