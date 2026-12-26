"""Subject handlers: how a consuming module plugs a record type into the approval engine.

The approvals module never imports a subject module. A consumer registers one handler per subject
type it declares in its manifest (``consumes={"approvals": ("leave.application",)}``) and the engine
calls back for the inbox text, access to the subject, and the outcome (approved, rejected,
cancelled). Callbacks run in the engine's transaction, so the subject and the request never
disagree.
"""

import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol

from orgflow.modules.modules.interface import current

logger = logging.getLogger("orgflow.approvals")


@dataclass(frozen=True)
class LevelSpec:
    approver_rule: str
    rule_param: str = ""
    name: str = ""


@dataclass(frozen=True)
class SubjectSummary:
    title: str
    summary: str = ""


class ApprovalSubjectHandler(Protocol):
    @property
    def module(self) -> str: ...

    @property
    def feature(self) -> str | None: ...

    @property
    def workflow_name(self) -> str: ...

    @property
    def approve_permission(self) -> str | None:
        """Permission a person needs to be named as an approver (by user or access level) for this
        subject type. Organizational approvers (line manager, department head, branch head) are
        resolved from the requester's place in the organization and need none (BR-61)."""
        ...

    def default_levels(self) -> list[LevelSpec]: ...

    def summary(self, subject_id: str) -> SubjectSummary: ...

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        """``{"fields": [{"key", "label", "value"}], "attachments": [{"id", "name", "size"}]}``:
        what ``user`` may see of the subject, and nothing more."""
        ...

    def can_view(self, user: Any, subject_id: str) -> bool: ...

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None: ...

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None: ...

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None: ...

    # Optional: ``adjust_levels(subject_id, levels) -> levels``. Called when a request is submitted,
    # with the workflow's levels as dicts; returns the ones that apply to this record. The engine
    # renumbers them and keeps them in the request's snapshot. It also runs when a saved
    # workflow retries blocked requests, so the retry matches what submit would have produced.
    #
    # Optional: ``on_notice(subject_id, request_id, user)``. Called instead of ``on_approved`` when
    # the requester does not ask (top management): the subject is booked and the people concerned
    # are told. A subject type without it never gives notice: its requests are always asked for.


_handlers: dict[str, ApprovalSubjectHandler] = {}


def register_subject_handler(subject_type: str, handler: ApprovalSubjectHandler) -> None:
    owner = current().registry.purpose_owner(subject_type)
    if owner != ("approvals", handler.module):
        raise ValueError(
            f"subject type {subject_type!r} is not registered by module {handler.module!r}"
        )
    _handlers[subject_type] = handler


def handler_for(subject_type: str) -> ApprovalSubjectHandler | None:
    return _handlers.get(subject_type)


def registered_subject_types() -> list[str]:
    return sorted(_handlers)


def on_user_deactivated(payload: Mapping[str, Any]) -> None:
    """Event handler (BR-66): re-route the deactivated user's pending steps."""
    from orgflow.modules.approvals import services

    services.reroute_steps_of(str(payload["user_id"]))


def on_leave_approved(payload: Mapping[str, Any]) -> None:
    """Event handler (chain of command): leave was approved for someone, so levels waiting for them
    move on when the leave covers today."""
    from orgflow.modules.approvals import services

    services.reroute_unavailable([payload["employee_id"]])


def on_access_changed(payload: Mapping[str, Any]) -> None:
    """Event handler (F6): an access level was removed, switched off or narrowed, so open steps that
    were held only through it are checked again."""
    from orgflow.modules.approvals import services

    services.reresolve_open_steps(payload.get("user_ids"))


def on_employee_changed(payload: Mapping[str, Any]) -> None:
    """Event handler (F1, F6): an employee left or moved, so the steps of their account (and the
    ones their department or line gave them) are checked again."""
    from orgflow.modules.accounts.interface import User
    from orgflow.modules.approvals import services

    if payload.get("change") not in ("deactivated", "transfer", "updated"):
        return
    ids = list(User.objects.filter(employee_id=payload["employee_id"]).values_list("pk", flat=True))
    if ids:
        services.reresolve_open_steps(ids)
