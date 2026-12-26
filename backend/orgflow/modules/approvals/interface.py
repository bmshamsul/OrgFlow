"""Public interface of the ``approvals`` platform service.

A consuming module registers an ``ApprovalSubjectHandler`` for each subject type it declares in its
manifest, submits records with ``submit`` (in its own transaction) and tells the engine when it
withdrew a record with ``cancel_open_request``.
"""

from orgflow.modules.approvals.availability import register_availability_provider
from orgflow.modules.approvals.handlers import (
    ApprovalSubjectHandler,
    LevelSpec,
    SubjectSummary,
    register_subject_handler,
)
from orgflow.modules.approvals.services import (
    asked_request_ids,
    cancel_open_request,
    is_approver,
    is_notice_only,
    is_participant,
    latest_request_for,
    line_approver_for,
    lock_open_request,
    notice_request_ids,
    seed_notice_only_roles,
    submit,
    write_history_request,
)
from orgflow.modules.approvals.trail import TrailRow, trail_of

__all__ = [
    "ApprovalSubjectHandler",
    "LevelSpec",
    "SubjectSummary",
    "TrailRow",
    "asked_request_ids",
    "cancel_open_request",
    "is_approver",
    "is_notice_only",
    "is_participant",
    "latest_request_for",
    "line_approver_for",
    "lock_open_request",
    "notice_request_ids",
    "register_availability_provider",
    "register_subject_handler",
    "seed_notice_only_roles",
    "submit",
    "trail_of",
    "write_history_request",
]
