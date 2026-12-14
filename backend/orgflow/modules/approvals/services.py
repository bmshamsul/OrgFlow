"""The approval engine (BR-60 to BR-66).

Levels come from a configurable workflow and are copied into each request when it is submitted.
A level resolves its approvers by rule when it opens; any one of them decides. A request whose
level has no approver is blocked and administrators are told; it is never approved by itself.
Decisions lock the request row, so two approvers cannot both act on the same level.
"""

import logging
import uuid
from collections.abc import Iterable, Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import F, Q, QuerySet

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import (
    active_user_for_employee,
    active_users_by_ids,
    active_users_holding,
    holders_reaching,
    resolve,
    role_grants_permission,
    role_is_administrator,
    role_labels,
    user_labels,
)
from orgflow.modules.approvals.handlers import (
    ApprovalSubjectHandler,
    handler_for,
    registered_subject_types,
)
from orgflow.modules.approvals.models import (
    ApprovalComment,
    ApprovalLevel,
    ApprovalRequest,
    ApprovalStep,
    ApprovalWorkflow,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import (
    Consumer,
    check_consumer,
    current,
    ensure_enabled,
)
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import employee as find_employee

logger = logging.getLogger("orgflow.approvals")
MODULE = "approvals"
ENTITY = "approval_request"
WORKFLOW_ENTITY = "approval_workflow"
MANAGE = "approvals.workflow.manage"
MAX_LEVELS = 5
RULES = tuple(c for c, _ in ApprovalLevel.Rule.choices)
RULE_LABELS = dict(ApprovalLevel.Rule.choices)


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _handler(subject_type: str) -> ApprovalSubjectHandler:
    handler = handler_for(subject_type)
    if handler is None:
        raise ValidationFailed(
            details=[_error("subject_type", "UNKNOWN", "This kind of request is not supported.")]
        )
    return handler


def consume_subject(subject_type: str) -> ApprovalSubjectHandler:
    """Consumer gate: the subject's module and feature must be enabled."""
    handler = _handler(subject_type)
    check_consumer("approvals", Consumer(handler.module, handler.feature, subject_type))
    return handler


def enabled_subject_modules() -> list[str]:
    runtime = current()
    return [m.key for m in runtime.registry if runtime.state.is_module_enabled(m.key)]


def enabled_subject_types() -> list[str]:
    """Subject types whose module and feature are both enabled (the only ones shown or acted on)."""
    enabled = set(enabled_subject_modules())
    return [
        t
        for t in registered_subject_types()
        if (h := handler_for(t)) is not None and h.module in enabled and _feature_on(h)
    ]


def request_link(request_id: Any) -> str:
    return f"/approvals/{request_id}"


# --- workflows ----------------------------------------------------------------------------------


def _levels_of(workflow: ApprovalWorkflow) -> list[dict[str, Any]]:
    return [
        {
            "order": level.order,
            "approver_rule": level.approver_rule,
            "rule_param": level.rule_param,
            "name": level.name,
        }
        for level in workflow.levels.all()
    ]


def _snapshot_of(workflow: ApprovalWorkflow) -> dict[str, Any]:
    return {
        "key": workflow.key,
        "name": workflow.name,
        "levels": _levels_of(workflow),
    }


def _default_levels(handler: ApprovalSubjectHandler) -> list[dict[str, Any]]:
    return [
        {"order": i, "approver_rule": s.approver_rule, "rule_param": s.rule_param, "name": s.name}
        for i, s in enumerate(handler.default_levels(), start=1)
    ]


def _write_levels(workflow: ApprovalWorkflow, levels: Iterable[Mapping[str, Any]]) -> None:
    workflow.levels.all().delete()
    ApprovalLevel.objects.bulk_create(
        ApprovalLevel(
            workflow=workflow,
            order=i,
            approver_rule=level["approver_rule"],
            rule_param=str(level.get("rule_param") or ""),
            name=str(level.get("name") or "")[:100],
        )
        for i, level in enumerate(levels, start=1)
    )


def ensure_workflow(subject_type: str) -> ApprovalWorkflow:
    """The workflow of a subject type; the consumer's default is created on first use."""
    handler = _handler(subject_type)
    found = ApprovalWorkflow.objects.filter(subject_type=subject_type).first()
    if found is not None:
        return found
    with transaction.atomic():
        workflow, created = ApprovalWorkflow.objects.get_or_create(
            subject_type=subject_type,
            defaults={"key": subject_type, "name": handler.workflow_name, "is_active": True},
        )
        if created:
            _write_levels(workflow, _default_levels(handler))
            record(
                module=MODULE,
                action="approval_workflow.create",
                entity_type=WORKFLOW_ENTITY,
                entity_id=workflow.pk,
                after={
                    "key": workflow.key,
                    "levels": [_describe_level(x) for x in _levels_of(workflow)],
                },
                context={"reason": "default workflow created on first use"},
            )
    return workflow


def _describe_level(level: Mapping[str, Any]) -> str:
    param = f":{level['rule_param']}" if level.get("rule_param") else ""
    return f"{level['order']}. {level['approver_rule']}{param}"


def workflow_body(subject_type: str) -> dict[str, Any]:
    """The stored workflow, or the consumer's default when none was saved yet (nothing is written
    by a read)."""
    handler = _handler(subject_type)
    stored = ApprovalWorkflow.objects.filter(subject_type=subject_type).first()
    if stored is not None:
        levels = _levels_of(stored)
        name, active, key, wid = stored.name, stored.is_active, stored.key, stored.pk
        updated = stored.updated_at
    else:
        levels = _default_levels(handler)
        name, active, key, wid, updated = handler.workflow_name, True, subject_type, None, None
    users = user_labels(
        uuid.UUID(x["rule_param"])
        for x in levels
        if x["approver_rule"] == "user" and x["rule_param"]
    )
    roles = role_labels(x["rule_param"] for x in levels if x["approver_rule"] == "role")
    for level in levels:
        param = level["rule_param"]
        level["rule_label"] = (
            users.get(uuid.UUID(param), "")
            if level["approver_rule"] == "user" and param
            else roles.get(param, "")
            if level["approver_rule"] == "role"
            else ""
        )
        level["rule_name"] = RULE_LABELS[level["approver_rule"]]
    return {
        "id": wid,
        "key": key,
        "subject_type": subject_type,
        "subject_module": handler.module,
        "name": name,
        "is_active": active,
        "levels": levels,
        "is_default": stored is None,
        "updated_at": updated,
    }


def workflows_visible() -> list[dict[str, Any]]:
    return [workflow_body(t) for t in enabled_subject_types()]


def _feature_on(handler: ApprovalSubjectHandler) -> bool:
    return handler.feature is None or current().state.is_feature_enabled(handler.feature)


def _validate_levels(
    raw: Any, handler: ApprovalSubjectHandler, actor: Actor
) -> list[dict[str, Any]]:
    """Check the levels of a workflow before it is saved.

    Approvers named directly (a user, or an access level) must be allowed to approve this kind of
    request: they hold the consumer's approve permission. The person saving the workflow cannot
    name themselves, and the built-in Administrator access level is never an approver (it is not a
    data viewer). Organizational rules (line manager, department head, branch head) follow the
    requester's place in the organization by design (BR-61) and need no permission."""
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_LEVELS:
        raise ValidationFailed(
            details=[_error("levels", "INVALID", f"Add between 1 and {MAX_LEVELS} levels.")]
        )
    permission = handler.approve_permission
    clean: list[dict[str, Any]] = []
    for index, item in enumerate(raw):
        field = f"levels[{index}]"
        if not isinstance(item, Mapping):
            raise ValidationFailed(details=[_error(field, "INVALID", "Each level is an object.")])
        rule = item.get("approver_rule")
        if rule not in RULES:
            raise ValidationFailed(
                details=[_error(f"{field}.approver_rule", "INVALID", "Choose who approves.")]
            )
        param = str(item.get("rule_param") or "").strip()
        if rule == "user":
            _check_user_approver(f"{field}.rule_param", param, permission, actor)
        elif rule == "role":
            _check_role_approver(f"{field}.rule_param", param, permission)
        else:
            param = ""
        name = str(item.get("name") or "").strip()
        if len(name) > 100:
            raise ValidationFailed(
                details=[_error(f"{field}.name", "TOO_LONG", "Use at most 100 characters.")]
            )
        clean.append({"approver_rule": rule, "rule_param": param, "name": name})
    return clean


def _check_user_approver(field: str, param: str, permission: str | None, actor: Actor) -> None:
    found = active_users_by_ids([param]) if param else []
    if not found:
        raise ValidationFailed(details=[_error(field, "INVALID", "Choose an active user.")])
    user = found[0]
    if actor.user_id is not None and user.pk == actor.user_id:
        raise ValidationFailed(
            details=[
                _error(
                    field,
                    "SELF_APPROVER",
                    "You cannot name yourself as an approver. Choose someone else.",
                )
            ]
        )
    if permission is not None and resolve(user, permission).empty:
        raise ValidationFailed(
            details=[
                _error(
                    field,
                    "NOT_AN_APPROVER",
                    "This person is not allowed to approve this kind of request. "
                    "Give them an access level that includes it first.",
                )
            ]
        )


def _check_role_approver(field: str, param: str, permission: str | None) -> None:
    if not role_labels([param]):
        raise ValidationFailed(details=[_error(field, "INVALID", "Choose an access level.")])
    if role_is_administrator(param):
        raise ValidationFailed(
            details=[
                _error(
                    field,
                    "ADMINISTRATOR_ROLE",
                    "The Administrator access level cannot approve requests. "
                    "Choose an access level made for approving.",
                )
            ]
        )
    if permission is not None and not role_grants_permission(param, permission):
        raise ValidationFailed(
            details=[
                _error(
                    field,
                    "NOT_AN_APPROVER",
                    "This access level does not include approving this kind of request.",
                )
            ]
        )


@transaction.atomic
def put_workflow(subject_type: str, data: Mapping[str, Any], *, actor: Actor) -> dict[str, Any]:
    """Replace a workflow's name, switch and levels. Requests already submitted keep the levels
    they were submitted with (BR-60)."""
    handler = consume_subject(subject_type)
    levels = _validate_levels(data.get("levels"), handler, actor)
    name = data.get("name", handler.workflow_name)
    if not isinstance(name, str) or not name.strip() or len(name) > 150:
        raise ValidationFailed(
            details=[_error("name", "INVALID", "Give the workflow a name (up to 150 characters).")]
        )
    active = data.get("is_active", True)
    if not isinstance(active, bool):
        raise ValidationFailed(details=[_error("is_active", "INVALID", "Must be true or false.")])
    workflow = ensure_workflow(subject_type)
    workflow = ApprovalWorkflow.objects.select_for_update().get(pk=workflow.pk)
    before = {
        "name": workflow.name,
        "is_active": workflow.is_active,
        "levels": [_describe_level(x) for x in _levels_of(workflow)],
    }
    workflow.name = name.strip()
    workflow.is_active = active
    workflow.save()
    _write_levels(workflow, levels)
    after = {
        "name": workflow.name,
        "is_active": workflow.is_active,
        "levels": [_describe_level(x) for x in _levels_of(workflow)],
    }
    record(
        module=MODULE,
        action="approval_workflow.update",
        entity_type=WORKFLOW_ENTITY,
        entity_id=workflow.pk,
        actor=actor,
        before=before,
        after=after,
        context={"subject_type": subject_type},
    )
    _reresolve_blocked(subject_type, workflow, actor)
    return workflow_body(subject_type)


def _reresolve_blocked(subject_type: str, workflow: ApprovalWorkflow, actor: Actor) -> None:
    """BR-64 way out: after a workflow is saved, requests blocked for lack of an approver try again.

    A blocked request adopts the saved workflow when it still has the level the request is stuck
    at; levels already decided are history and stay as they were. Nobody is notified again when
    the level still has no approver."""
    snapshot = _snapshot_of(workflow)
    blocked = list(
        ApprovalRequest.objects.select_for_update()
        .filter(subject_type=subject_type, status=ApprovalRequest.Status.BLOCKED)
        .order_by("created_at", "id")
    )
    for request in blocked:
        if any(x["order"] == request.current_level for x in snapshot["levels"]):
            request.workflow = snapshot
        request.save()
        record(
            module=MODULE,
            action="approval.retry",
            entity_type=ENTITY,
            entity_id=request.pk,
            actor=actor,
            context={"level": request.current_level, "reason": "workflow saved"},
        )
        _open_level(request, request.current_level, actor=actor, quiet=True)


# --- resolution ---------------------------------------------------------------------------------


def _head_user(employee_id: Any) -> Any:
    head = find_employee(employee_id) if employee_id else None
    return active_user_for_employee(head.pk) if head is not None else None


def _reaches(user: Any, permission: str, requester: Any) -> bool:
    """A named approver decides only for requesters inside their scope of the approve permission."""
    scope = resolve(user, permission)
    return scope.all or (requester is not None and scope.contains_employee(requester))


def resolve_approvers(level: Mapping[str, Any], request: ApprovalRequest) -> list[Any]:
    """Active users who may decide ``level`` (BR-61). The requester never decides their own request
    (BR-63): they are removed, and a level left with nobody is blocked, not skipped.

    Approvers are fixed when a level opens: people who gain the role later are not added to a
    level that is already waiting."""
    rule, param = level["approver_rule"], level.get("rule_param", "")
    candidates: list[Any] = []
    requester = request.requester
    permission = (
        handler.approve_permission if (handler := handler_for(request.subject_type)) else None
    )
    if rule == "user":
        candidates = [
            u
            for u in (active_users_by_ids([param]) if param else [])
            if permission is None or _reaches(u, permission, requester)
        ]
    elif rule == "role":
        candidates = holders_reaching(param, permission, requester) if param else []
    elif rule == "line_manager" and requester is not None:
        candidates = [u] if (u := _head_user(requester.manager_id)) else []
    elif rule == "department_head" and requester is not None and requester.department is not None:
        candidates = [u] if (u := _head_user(requester.department.head_id)) else []
    elif rule == "branch_head" and requester is not None and requester.branch is not None:
        candidates = [u] if (u := _head_user(requester.branch.head_id)) else []
    seen: set[uuid.UUID] = set()
    result = []
    for user in candidates:
        if user.pk in seen or user.pk == request.requested_by_id:
            continue
        if requester is not None and user.employee_id == requester.pk:
            continue
        seen.add(user.pk)
        result.append(user)
    return result


# --- opening levels -----------------------------------------------------------------------------


def _level(request: ApprovalRequest, order: int) -> Mapping[str, Any]:
    for level in request.workflow["levels"]:
        if level["order"] == order:
            return dict(level)
    raise StateInvalid("The approval level no longer exists.")


def _notify(
    recipients: Iterable[Any],
    request: ApprovalRequest,
    kind: str,
    title: str,
    body: str = "",
    link: str | None = None,
) -> None:
    try:
        notify(
            recipients,
            source_module=request.subject_module,
            kind=kind,
            title=title,
            body=body,
            link=link if link is not None else request_link(request.pk),
            subject_type=ENTITY,
            subject_id=request.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        # BR-98: nothing is created for a module or feature that is switched off. The state of the
        # request is still kept right; people see it when the module is back.
        return


def _open_level(
    request: ApprovalRequest, order: int, *, actor: Actor, reason: str = "", quiet: bool = False
) -> None:
    """Resolve and create the steps of one level, or block the request when nobody can approve."""
    level = _level(request, order)
    already = set(request.steps.filter(level_order=order).values_list("approver_id", flat=True))
    approvers = [u for u in resolve_approvers(level, request) if u.pk not in already]
    request.current_level = order
    if not approvers:
        request.status = ApprovalRequest.Status.BLOCKED
        request.save()
        if quiet:
            return
        record(
            module=MODULE,
            action="approval.block",
            entity_type=ENTITY,
            entity_id=request.pk,
            actor=actor,
            context={"level": order, "rule": level["approver_rule"], "reason": reason},
        )
        # BR-64: nobody can approve; the people who manage workflows are told. The text names no
        # person (administrators are not data viewers).
        _notify(
            active_users_holding(MANAGE),
            request,
            "approval.blocked",
            "A request has no approver",
            f"No one can approve level {order} of the “{request.workflow['name']}” workflow.",
            link="/settings/approvals",
        )
        _notify(
            [request.requested_by_id],
            request,
            "approval.waiting",
            "Your request is waiting for an approver",
            "An administrator has been told.",
        )
        return
    request.status = ApprovalRequest.Status.PENDING
    request.save()
    ApprovalStep.objects.bulk_create(
        ApprovalStep(request=request, level_order=order, approver=u) for u in approvers
    )
    record(
        module=MODULE,
        action="approval.level_open",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=actor,
        context={"level": order, "approvers": len(approvers)},
    )
    _notify(approvers, request, "approval.requested", "Approval needed", request.title)


# --- submit -------------------------------------------------------------------------------------


@transaction.atomic
def submit(
    subject_type: str,
    subject_id: Any,
    *,
    requested_by: Any,
    requester_employee_id: Any = None,
    resubmission_of: Any = None,
) -> ApprovalRequest:
    """Start approval of a subject record. Call it inside the consumer's transaction."""
    handler = consume_subject(subject_type)
    workflow = ensure_workflow(subject_type)
    if not workflow.is_active:
        raise StateInvalid("Approvals are switched off for this kind of request.")
    snapshot = _snapshot_of(workflow)
    if not snapshot["levels"]:
        raise StateInvalid("The approval workflow has no levels.")
    previous: ApprovalRequest | None = None
    if resubmission_of is not None:
        previous = ApprovalRequest.objects.filter(
            pk=resubmission_of, subject_type=subject_type, status=ApprovalRequest.Status.REJECTED
        ).first()
        if previous is None:
            raise ValidationFailed(
                details=[
                    _error(
                        "resubmission_of", "INVALID", "Only a rejected request can be resubmitted."
                    )
                ]
            )
    info = handler.summary(str(subject_id))
    try:
        with transaction.atomic():
            request = ApprovalRequest.objects.create(
                subject_module=handler.module,
                subject_type=subject_type,
                subject_id=str(subject_id),
                title=info.title[:200],
                summary=info.summary[:300],
                requested_by_id=requested_by.pk,
                requester_id=requester_employee_id,
                workflow=snapshot,
                resubmission_of=previous,
            )
    except IntegrityError:
        raise Conflict("This record is already waiting for approval.") from None
    actor = Actor(user_id=requested_by.pk)
    record(
        module=MODULE,
        action="approval.resubmit" if previous else "approval.submit",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=actor,
        after={"subject_type": subject_type, "subject_id": str(subject_id), "title": request.title},
        context={"resubmission_of": str(previous.pk)} if previous else {},
    )
    _open_level(request, 1, actor=actor)
    return request


# --- decisions ----------------------------------------------------------------------------------


def _locked(request_id: uuid.UUID | str) -> ApprovalRequest:
    try:
        return (
            ApprovalRequest.objects.select_for_update(of=("self",))
            .select_related("requester", "requester__department", "requester__branch")
            .get(pk=request_id)
        )
    except (ApprovalRequest.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Request not found.") from None


def _is_participant(request: ApprovalRequest, user: Any) -> bool:
    return request.requested_by_id == user.pk or request.steps.filter(approver_id=user.pk).exists()


def _clean_comment(comment: Any, *, required: bool) -> str:
    text = comment.strip() if isinstance(comment, str) else ""
    if required and not text:
        raise ValidationFailed(
            details=[_error("comment", "REQUIRED", "Write a reason for rejecting.")]
        )
    if len(text) > 2000:
        raise ValidationFailed(
            details=[_error("comment", "TOO_LONG", "Use at most 2000 characters.")]
        )
    return text


@transaction.atomic
def decide(
    request_id: uuid.UUID | str, user: Any, decision: str, comment: Any = ""
) -> ApprovalRequest:
    """Approve or reject the level that is waiting for ``user``. Rejecting needs a comment."""
    if decision not in ("approved", "rejected"):
        raise ValidationFailed(details=[_error("decision", "INVALID", "Approve or reject.")])
    request = _locked(request_id)
    if not _is_participant(request, user):
        raise NotFound("Request not found.")
    handler = _handler(request.subject_type)
    ensure_enabled(handler.module, handler.feature)
    text = _clean_comment(comment, required=decision == "rejected")
    if request.requested_by_id == user.pk:
        raise PermissionDenied("You cannot decide your own request.")  # BR-63
    if request.status != ApprovalRequest.Status.PENDING:
        raise StateInvalid("This request is no longer waiting for a decision.")
    step = (
        request.steps.select_for_update()
        .filter(approver_id=user.pk, level_order=request.current_level, decision__isnull=True)
        .first()
    )
    if step is None:
        raise StateInvalid("It is not your turn to decide this request.")
    now = clock.now()
    step.decision = decision
    step.comment = text
    step.decided_at = now
    step.save()
    actor = Actor(user_id=user.pk)
    record(
        module=MODULE,
        action=f"approval.{'approve' if decision == 'approved' else 'reject'}",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=actor,
        context={"level": step.level_order, "has_comment": bool(text)},
    )
    if decision == "rejected":
        request.status = ApprovalRequest.Status.REJECTED
        request.decided_at = now
        request.save()
        handler.on_rejected(request.subject_id, str(request.pk), text, user)
        _notify(
            [request.requested_by_id],
            request,
            "approval.rejected",
            "Request rejected",
            request.title,
        )
        return request
    next_order = step.level_order + 1
    if any(level["order"] == next_order for level in request.workflow["levels"]):
        _open_level(request, next_order, actor=actor)
        return request
    request.status = ApprovalRequest.Status.APPROVED
    request.decided_at = now
    request.save()
    handler.on_approved(request.subject_id, str(request.pk), user)
    _notify(
        [request.requested_by_id], request, "approval.approved", "Request approved", request.title
    )
    return request


@transaction.atomic
def cancel_request(request_id: uuid.UUID | str, user: Any) -> ApprovalRequest:
    """The requester withdraws an open request. The subject is told through ``on_cancelled``."""
    request = _locked(request_id)
    if request.requested_by_id != user.pk:
        raise NotFound("Request not found.")
    handler = _handler(request.subject_type)
    ensure_enabled(handler.module, handler.feature)
    _close_as_cancelled(request, Actor(user_id=user.pk), notify_subject=handler, user=user)
    return request


def _close_as_cancelled(
    request: ApprovalRequest,
    actor: Actor,
    *,
    notify_subject: ApprovalSubjectHandler | None,
    user: Any = None,
) -> None:
    if request.status not in ApprovalRequest.OPEN:
        raise StateInvalid("This request is already closed.")
    waiting = list(
        request.steps.filter(level_order=request.current_level, decision__isnull=True).values_list(
            "approver_id", flat=True
        )
    )
    request.status = ApprovalRequest.Status.CANCELLED
    request.decided_at = clock.now()
    request.save()
    record(
        module=MODULE,
        action="approval.cancel",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=actor,
    )
    if notify_subject is not None:
        notify_subject.on_cancelled(request.subject_id, str(request.pk), user)
    _notify(waiting, request, "approval.cancelled", "Request withdrawn", request.title)


@transaction.atomic
def cancel_open_request(subject_type: str, subject_id: Any, *, actor: Actor) -> bool:
    """Called by the subject's module when it withdrew the record itself. Returns whether an open
    request was closed. The subject is not called back."""
    consume_subject(subject_type)
    request = (
        ApprovalRequest.objects.select_for_update()
        .filter(
            subject_type=subject_type, subject_id=str(subject_id), status__in=ApprovalRequest.OPEN
        )
        .first()
    )
    if request is None:
        return False
    _close_as_cancelled(request, actor, notify_subject=None)
    return True


def lock_open_request(subject_type: str, subject_id: Any) -> bool:
    """Lock the open request of a subject, if there is one (call inside a transaction).

    Lock order is always request, then the subject record, then its owner's lock. A subject module
    that changes a record which may have an open request calls this first, so a decision and a
    withdrawal cannot wait on each other. Returns whether an open request exists."""
    return (
        ApprovalRequest.objects.select_for_update(of=("self",))
        .filter(
            subject_type=subject_type, subject_id=str(subject_id), status__in=ApprovalRequest.OPEN
        )
        .exists()
    )


@transaction.atomic
def add_comment(request_id: uuid.UUID | str, user: Any, body: Any) -> ApprovalComment:
    request = _locked(request_id)
    handler = _handler(request.subject_type)
    if not (_is_participant(request, user) or handler.can_view(user, request.subject_id)):
        raise NotFound("Request not found.")
    ensure_enabled(handler.module, handler.feature)
    text = _clean_comment(body, required=True)
    comment = ApprovalComment.objects.create(request=request, author_id=user.pk, body=text)
    record(
        module=MODULE,
        action="approval.comment",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=Actor(user_id=user.pk),
        context={"length": len(text)},
    )
    others = {request.requested_by_id} | set(
        request.steps.filter(level_order=request.current_level, decision__isnull=True).values_list(
            "approver_id", flat=True
        )
    )
    others.discard(user.pk)
    _notify(others, request, "approval.comment", "New comment", request.title)
    return comment


# --- BR-66: deactivated approvers ---------------------------------------------------------------


def reroute_steps_of(user_id: str) -> int:
    """Re-resolve the open steps of a deactivated approver. A level left without any open step is
    resolved again by its rule; if nobody remains the request is blocked. One failing request does
    not stop the others. Returns the number of requests touched."""
    user_pk = uuid.UUID(user_id)
    touched = 0
    ids = list(
        ApprovalStep.objects.filter(
            approver_id=user_pk,
            decision__isnull=True,
            request__status__in=ApprovalRequest.OPEN,
        )
        .values_list("request_id", flat=True)
        .distinct()
    )
    for request_id in ids:
        try:
            if _reroute_one(request_id, user_pk):
                touched += 1
        except Exception:
            logger.exception("could not re-route approval request %s", request_id)
    return touched


def _reroute_one(request_id: Any, user_pk: uuid.UUID) -> bool:
    with transaction.atomic():
        request = _locked(request_id)
        if request.status not in ApprovalRequest.OPEN:
            return False
        steps = list(
            request.steps.select_for_update().filter(approver_id=user_pk, decision__isnull=True)
        )
        if not steps:
            return False
        now = clock.now()
        for step in steps:
            step.decision = ApprovalStep.Decision.SKIPPED
            step.comment = "The approver's account was deactivated."
            step.decided_at = now
            step.save()
        still_open = request.steps.filter(
            level_order=request.current_level, decision__isnull=True
        ).exists()
        record(
            module=MODULE,
            action="approval.reroute",
            entity_type=ENTITY,
            entity_id=request.pk,
            actor=SYSTEM_ACTOR,
            context={"level": request.current_level, "reason": "approver deactivated"},
        )
        if not still_open:
            _open_level(
                request, request.current_level, actor=SYSTEM_ACTOR, reason="approver deactivated"
            )
        return True


# --- reads --------------------------------------------------------------------------------------


def inbox(user: Any) -> QuerySet[ApprovalStep]:
    """Steps waiting for ``user`` on pending requests of enabled modules and features."""
    return (
        ApprovalStep.objects.filter(
            approver_id=user.pk,
            decision__isnull=True,
            request__status=ApprovalRequest.Status.PENDING,
            level_order=F("request__current_level"),
            request__subject_type__in=enabled_subject_types(),
        )
        .select_related("request", "request__requested_by")
        .order_by("-request__created_at", "id")
    )


def history(user: Any, status: str = "") -> QuerySet[ApprovalRequest]:
    """Requests the user submitted or decided, of enabled modules and features."""
    queryset = ApprovalRequest.objects.filter(
        Q(requested_by_id=user.pk)
        | Q(steps__approver_id=user.pk, steps__decision__in=["approved", "rejected"]),
        subject_type__in=enabled_subject_types(),
    ).distinct()
    if status:
        queryset = queryset.filter(status=status)
    return queryset.order_by("-created_at", "-id")


def request_for(user: Any, request_id: uuid.UUID | str) -> ApprovalRequest:
    """A request the user may see: they requested it, were asked to decide it, or the subject's
    module says they may see the subject. Anyone else gets 404. A disabled module is 403."""
    try:
        request = ApprovalRequest.objects.select_related("requested_by", "requester").get(
            pk=request_id
        )
    except (ApprovalRequest.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Request not found.") from None
    handler = _handler(request.subject_type)
    if not (_is_participant(request, user) or handler.can_view(user, request.subject_id)):
        raise NotFound("Request not found.")
    ensure_enabled(handler.module, handler.feature)
    return request


def detail(request: ApprovalRequest, user: Any) -> dict[str, Any]:
    handler = _handler(request.subject_type)
    steps = list(request.steps.select_related("approver"))
    comments = list(request.comments.select_related("author"))
    labels = user_labels(
        {s.approver_id for s in steps} | {c.author_id for c in comments} | {request.requested_by_id}
    )
    mine = [
        s
        for s in steps
        if s.approver_id == user.pk
        and s.decision is None
        and s.level_order == request.current_level
    ]
    can_decide = request.status == ApprovalRequest.Status.PENDING and bool(mine)
    return {
        "id": request.pk,
        "subject_module": request.subject_module,
        "subject_type": request.subject_type,
        "subject_id": request.subject_id,
        "title": request.title,
        "summary": request.summary,
        "status": request.status,
        "current_level": request.current_level,
        "levels": [
            {"order": x["order"], "name": x["name"], "rule": x["approver_rule"]}
            for x in request.workflow["levels"]
        ],
        "requested_by": {
            "id": request.requested_by_id,
            "name": labels.get(request.requested_by_id, ""),
        },
        "created_at": request.created_at,
        "decided_at": request.decided_at,
        "resubmission_of": request.resubmission_of_id,
        "is_requester": request.requested_by_id == user.pk,
        "can_decide": can_decide,
        "can_cancel": request.requested_by_id == user.pk and request.status in ApprovalRequest.OPEN,
        "steps": [
            {
                "level": s.level_order,
                "approver": {"id": s.approver_id, "name": labels.get(s.approver_id, "")},
                "decision": s.decision,
                # Never going to be decided: another approver settled the level, or the request
                # ended. Clients show these as "not needed", not as "waiting".
                "closed": s.decision is None
                and (
                    request.status not in ApprovalRequest.OPEN
                    or s.level_order != request.current_level
                ),
                "comment": s.comment,
                "decided_at": s.decided_at,
            }
            for s in steps
        ],
        "comments": [
            {
                "id": c.pk,
                "author": {"id": c.author_id, "name": labels.get(c.author_id, "")},
                "body": c.body,
                "created_at": c.created_at,
            }
            for c in comments
        ],
        "subject": dict(handler.describe(request.subject_id, user)),
    }


def request_summary(request: ApprovalRequest) -> dict[str, Any]:
    return {
        "id": request.pk,
        "subject_module": request.subject_module,
        "subject_type": request.subject_type,
        "title": request.title,
        "summary": request.summary,
        "status": request.status,
        "current_level": request.current_level,
        "created_at": request.created_at,
        "decided_at": request.decided_at,
    }


def latest_request_for(subject_type: str, subject_id: Any) -> ApprovalRequest | None:
    return (
        ApprovalRequest.objects.filter(subject_type=subject_type, subject_id=str(subject_id))
        .order_by("-created_at")
        .first()
    )


def is_participant(user: Any, subject_type: str, subject_id: Any) -> bool:
    """Whether ``user`` requested or was asked to decide the latest request of a subject."""
    request = latest_request_for(subject_type, subject_id)
    return request is not None and _is_participant(request, user)


def is_approver(user: Any, subject_type: str, subject_id: Any) -> bool:
    """Whether ``user`` was asked to decide the latest request of a subject."""
    request = latest_request_for(subject_type, subject_id)
    return request is not None and request.steps.filter(approver_id=user.pk).exists()


def pending_count(user: Any) -> int:
    return inbox(user).count()
