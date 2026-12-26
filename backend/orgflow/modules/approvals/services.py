"""The approval engine (BR-60 to BR-66).

Levels come from a configurable workflow and are copied into each request when it is submitted.
A level resolves its approvers by rule when it opens; any one of them decides. A request whose
level has no approver is blocked and administrators are told; it is never approved by itself.
A rule that points at a person without an account goes to the first person above them with one.
Anyone above the requester in the reporting line may decide the current level of an open request
(one level each); a requester with no line manager, or holding a listed access level, gives
notice instead of asking and is approved at once (PO decision, decision-register Part H,
2026-12-14 13:57). Decisions lock the request row, so two approvers cannot both act on the same
level.
"""

import logging
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet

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
    active_users_with_role,
    holders_reaching,
    resolve,
    responsible_holders,
    role_grants_permission,
    role_is_administrator,
    role_labels,
    user_has_any_role,
    user_labels,
)
from orgflow.modules.approvals.availability import unavailable_employees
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
    WhenUnavailable,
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
from orgflow.modules.people.interface import employees as find_employees
from orgflow.modules.people.interface import manager_chain, reports_of

logger = logging.getLogger("orgflow.approvals")
MODULE = "approvals"
ENTITY = "approval_request"
WORKFLOW_ENTITY = "approval_workflow"
MANAGE = "approvals.workflow.manage"
MAX_LEVELS = 5
RULES = tuple(c for c, _ in ApprovalLevel.Rule.choices)
RULE_LABELS = dict(ApprovalLevel.Rule.choices)
NO_ACCOUNT = "no_account"  # escalation reason: the approver has no active sign-in account
INACTIVE_EMPLOYEE = "inactive_employee"  # escalation reason: the person is no longer active
DECIDED_EARLIER = "decided_earlier"  # escalation reason: they already decided an earlier level
ON_LEAVE = "on_leave"  # escalation reason: the approver is on approved leave today
WHEN_UNAVAILABLE = tuple(c for c, _ in WhenUnavailable.choices)
MAX_NOTICE_ROLES = 20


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
            "when_unavailable": level.when_unavailable,
        }
        for level in workflow.levels.all()
    ]


def _snapshot_of(workflow: ApprovalWorkflow) -> dict[str, Any]:
    return {
        "key": workflow.key,
        "name": workflow.name,
        "levels": _levels_of(workflow),
        "notice_only_role_ids": [str(x) for x in workflow.notice_only_role_ids or []],
    }


def _default_levels(handler: ApprovalSubjectHandler) -> list[dict[str, Any]]:
    return [
        {
            "order": i,
            "approver_rule": s.approver_rule,
            "rule_param": s.rule_param,
            "name": s.name,
            "when_unavailable": WhenUnavailable.PASS_UP.value,
        }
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
            when_unavailable=str(level.get("when_unavailable") or WhenUnavailable.PASS_UP.value),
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


def seed_notice_only_roles(subject_type: str, role_ids: Iterable[Any]) -> None:
    """Demo data only (development and test databases): create the workflow with the consumer's
    default levels when it does not exist and list the access levels whose holders give notice.
    Written directly and without audit, like the other demo seeds, so it works while the consuming
    module is still switched off."""
    handler = _handler(subject_type)
    if settings.ORGFLOW_ENV not in ("development", "test"):
        raise RuntimeError("Demo seeds run only when ORGFLOW_ENV is development or test.")
    role_ids = [str(r) for r in role_ids]
    if any(role_is_administrator(r) for r in role_ids):
        raise ValueError("The Administrator access level cannot be a notice-only level.")
    with transaction.atomic():
        workflow, created = ApprovalWorkflow.objects.get_or_create(
            subject_type=subject_type,
            defaults={"key": subject_type, "name": handler.workflow_name, "is_active": True},
        )
        if created:
            _write_levels(workflow, _default_levels(handler))
        workflow.notice_only_role_ids = [str(r) for r in role_ids]
        workflow.save()


def _describe_level(level: Mapping[str, Any]) -> str:
    param = f":{level['rule_param']}" if level.get("rule_param") else ""
    wait = " (waits when away)" if level.get("when_unavailable") == "wait" else ""
    return f"{level['order']}. {level['approver_rule']}{param}{wait}"


def workflow_body(subject_type: str) -> dict[str, Any]:
    """The stored workflow, or the consumer's default when none was saved yet (nothing is written
    by a read)."""
    handler = _handler(subject_type)
    stored = ApprovalWorkflow.objects.filter(subject_type=subject_type).first()
    if stored is not None:
        levels = _levels_of(stored)
        name, active, key, wid = stored.name, stored.is_active, stored.key, stored.pk
        updated = stored.updated_at
        notice_roles = [str(x) for x in stored.notice_only_role_ids or []]
    else:
        levels = _default_levels(handler)
        name, active, key, wid, updated = handler.workflow_name, True, subject_type, None, None
        notice_roles = []
    notice_labels = role_labels(notice_roles)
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
        "notice_only_role_ids": [r for r in notice_roles if r in notice_labels],
        "notice_only_roles": [
            {"id": r, "name": notice_labels[r], "holders": len(active_users_with_role(r))}
            for r in notice_roles
            if r in notice_labels
        ],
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
        when = item.get("when_unavailable", WhenUnavailable.PASS_UP.value)
        if when not in WHEN_UNAVAILABLE:
            raise ValidationFailed(
                details=[
                    _error(
                        f"{field}.when_unavailable",
                        "INVALID",
                        "Choose what happens when the approver is away.",
                    )
                ]
            )
        clean.append(
            {"approver_rule": rule, "rule_param": param, "name": name, "when_unavailable": when}
        )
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


def _canonical_id(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError:
        return value


def _validate_notice_roles(raw: Any, actor: Actor, stored: Iterable[Any] = ()) -> list[str]:
    """Access levels whose holders only give notice (they do not ask). Administrator is refused:
    it is an installation role, not a place in the organization. The saver may not newly list a
    level they hold themselves; levels already listed are kept as they are (clients resend the
    whole list on every save)."""
    kept = {str(x) for x in stored}
    field = "notice_only_role_ids"
    if not isinstance(raw, list) or len(raw) > MAX_NOTICE_ROLES:
        raise ValidationFailed(
            details=[_error(field, "INVALID", f"Choose up to {MAX_NOTICE_ROLES} access levels.")]
        )
    clean: list[str] = []
    for item in raw:
        param = str(item or "").strip()
        if not role_labels([param]):
            raise ValidationFailed(details=[_error(field, "INVALID", "Choose an access level.")])
        if role_is_administrator(param):
            raise ValidationFailed(
                details=[
                    _error(
                        field,
                        "ADMINISTRATOR_ROLE",
                        "The Administrator access level cannot be listed here. "
                        "Choose an access level made for top management.",
                    )
                ]
            )
        if (
            actor.user_id is not None
            and _canonical_id(param) not in kept
            and user_has_any_role(actor.user_id, [param])
        ):
            raise ValidationFailed(
                details=[
                    _error(
                        field,
                        "SELF_NOTICE",
                        "You hold this access level, so your own requests would need no "
                        "approval. Ask someone else to list it.",
                    )
                ]
            )
        canonical = str(uuid.UUID(param))
        if canonical not in clean:
            clean.append(canonical)
    return clean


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
    notice_roles = (
        _validate_notice_roles(data["notice_only_role_ids"], actor, workflow.notice_only_role_ids)
        if "notice_only_role_ids" in data
        else None
    )
    before = {
        "name": workflow.name,
        "is_active": workflow.is_active,
        "levels": [_describe_level(x) for x in _levels_of(workflow)],
        "notice_only_role_ids": [str(x) for x in workflow.notice_only_role_ids or []],
    }
    workflow.name = name.strip()
    workflow.is_active = active
    if notice_roles is not None:
        workflow.notice_only_role_ids = notice_roles
    workflow.save()
    _write_levels(workflow, levels)
    after = {
        "name": workflow.name,
        "is_active": workflow.is_active,
        "levels": [_describe_level(x) for x in _levels_of(workflow)],
        "notice_only_role_ids": [str(x) for x in workflow.notice_only_role_ids or []],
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
    base_snapshot = _snapshot_of(workflow)
    handler = handler_for(subject_type)
    adjust = getattr(handler, "adjust_levels", None)
    blocked = list(
        ApprovalRequest.objects.select_for_update()
        .filter(subject_type=subject_type, status=ApprovalRequest.Status.BLOCKED)
        .order_by("created_at", "id")
    )
    for request in blocked:
        snapshot = {**base_snapshot, "levels": [dict(x) for x in base_snapshot["levels"]]}
        if adjust is not None:
            # Same per-record adjustment as at submit, so a level the record never had
            # does not appear on a retry and the numbering matches the request's own.
            kept = adjust(str(request.subject_id), snapshot["levels"])
            snapshot["levels"] = [{**lv, "order": i} for i, lv in enumerate(kept, start=1)]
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


@dataclass(frozen=True)
class Resolved:
    """An approver found for a level. ``escalated_from`` is the employee the rule pointed at when
    that person had no active account and the level went up the reporting line instead."""

    user: Any
    escalated_from: uuid.UUID | None = None
    reason: str = ""


def _up_the_line(
    employee_id: Any,
    requester: Any,
    requested_by_id: Any,
    barred: frozenset[Any] = frozenset(),
    *,
    skip_away: bool = False,
) -> Any:
    """The first active account on the manager chain above ``employee_id`` that is not the
    requester (BR-61: a person without an account is skipped, never the end of the line). With
    ``skip_away`` people on approved leave today are passed over too (chain of command)."""
    chain = manager_chain(employee_id)
    away = unavailable_employees(chain) if skip_away else frozenset()
    for superior_id in chain:
        if requester is not None and superior_id == requester.pk:
            continue
        if superior_id in away:
            continue
        user = active_user_for_employee(superior_id)
        if user is not None and user.pk != requested_by_id and user.pk not in barred:
            return user
    return None


def _head_resolved(
    head_id: Any,
    requester: Any,
    requested_by_id: Any,
    barred: frozenset[Any] = frozenset(),
    *,
    pass_up: bool = True,
) -> list[Resolved]:
    """The account of the employee a rule points at, or the first account above them. People in
    ``barred`` (they already decided an earlier level as superior) are passed over the same way,
    and so is a person on approved leave when the level passes up (``pass_up``). When everybody
    above is away too, the level stays with the person it points at."""
    if not head_id:
        return []
    user = active_user_for_employee(head_id)
    head = find_employee(head_id)
    present = user is not None and head is not None and user.pk not in barred
    away = present and pass_up and head_id in unavailable_employees([head_id])
    if present and not away:
        return [Resolved(user)]
    above = _up_the_line(head_id, requester, requested_by_id, barred, skip_away=pass_up)
    if above is None:
        return [Resolved(user)] if present else []
    if user is None:
        reason = NO_ACCOUNT
    elif head is None:
        reason = INACTIVE_EMPLOYEE
    elif user.pk in barred:
        reason = DECIDED_EARLIER
    else:
        reason = ON_LEAVE
    return [Resolved(above, head_id, reason)]


def _reaches(user: Any, permission: str, requester: Any) -> bool:
    """A named approver decides only for requesters inside their scope of the approve permission."""
    scope = resolve(user, permission)
    return scope.all or (requester is not None and scope.contains_employee(requester))


def _pass_up_named(
    candidates: list[Resolved],
    requester: Any,
    requested_by_id: Any,
    barred: frozenset[Any],
    pass_up: bool,
    *,
    whole_role: bool,
) -> list[Resolved]:
    """Named approvers (a user, or the holders of an access level) who are on leave today are
    replaced by the next available person up their reporting line. Holders of an access level
    who are present keep the level to themselves: the ones away are only dropped; the level goes
    up the line only when every holder is away. Nobody available above: they keep the level."""
    if not pass_up or not candidates:
        return candidates
    away = unavailable_employees([c.user.employee_id for c in candidates if c.user.employee_id])
    gone = [c for c in candidates if c.user.employee_id in away]
    if not gone:
        return candidates
    present = [c for c in candidates if c.user.employee_id not in away]
    if whole_role and present:
        return present
    replaced: list[Resolved] = []
    for c in gone:
        above = _up_the_line(c.user.employee_id, requester, requested_by_id, barred, skip_away=True)
        replaced.append(Resolved(above, c.user.employee_id, ON_LEAVE) if above is not None else c)
    return present + replaced


def resolve_levels(level: Mapping[str, Any], request: ApprovalRequest) -> list[Resolved]:
    """Active users who may decide ``level`` (BR-61). The requester never decides their own request
    (BR-63): they are removed, and a level left with nobody is blocked, not skipped. When an
    organizational rule points at a person without an active account the level goes to the first
    person above them with one.

    Approvers are fixed when a level opens: people who gain the role later are not added to a
    level that is already waiting."""
    rule, param = level["approver_rule"], level.get("rule_param", "")
    pass_up = level.get("when_unavailable", WhenUnavailable.PASS_UP.value) == "pass_up"
    candidates: list[Resolved] = []
    requester = request.requester
    by = request.requested_by_id
    barred = superiors_who_decided(request)
    permission = (
        handler.approve_permission if (handler := handler_for(request.subject_type)) else None
    )
    if rule == "user":
        candidates = [
            Resolved(u)
            for u in (active_users_by_ids([param]) if param else [])
            if permission is None or _reaches(u, permission, requester)
        ]
        candidates = _pass_up_named(candidates, requester, by, barred, pass_up, whole_role=False)
    elif rule == "role":
        candidates = (
            [Resolved(u) for u in holders_reaching(param, permission, requester)] if param else []
        )
        candidates = _pass_up_named(candidates, requester, by, barred, pass_up, whole_role=True)
    elif rule == "line_manager" and requester is not None:
        candidates = _head_resolved(requester.manager_id, requester, by, barred, pass_up=pass_up)
    elif rule == "department_head" and requester is not None and requester.department is not None:
        candidates = _head_resolved(
            requester.department.head_id, requester, by, barred, pass_up=pass_up
        )
    elif rule == "branch_head" and requester is not None and requester.branch is not None:
        candidates = _head_resolved(
            requester.branch.head_id, requester, by, barred, pass_up=pass_up
        )
    seen: set[uuid.UUID] = set()
    result = []
    for item in candidates:
        user = item.user
        if user.pk in seen or user.pk == by or user.pk in barred:
            continue
        if requester is not None and user.employee_id == requester.pk:
            continue
        seen.add(user.pk)
        result.append(item)
    return result


def resolve_approvers(level: Mapping[str, Any], request: ApprovalRequest) -> list[Any]:
    return [item.user for item in resolve_levels(level, request)]


# --- superiors and notices ----------------------------------------------------------------------


def _above_requester(request: ApprovalRequest, user: Any) -> bool:
    employee_id = getattr(user, "employee_id", None)
    return (
        employee_id is not None
        and request.requester_id is not None
        and employee_id != request.requester_id
        and user.pk != request.requested_by_id
        and employee_id in manager_chain(request.requester_id)
        and find_employee(employee_id) is not None  # a person who left decides nothing
    )


def is_superior(request: ApprovalRequest, user: Any) -> bool:
    """Above the requester in the reporting line, on a request that is still open. A closed
    request is no longer the superior's business (they keep access through a step they decided)."""
    return request.status in ApprovalRequest.OPEN and _above_requester(request, user)


def superiors_who_decided(request: ApprovalRequest) -> frozenset[Any]:
    """Users who stepped in as superior and decided a level of this request. They do not decide
    a later level either, as superior or as the person a rule names (BR-61 c): the level goes to
    the next person up the line, or waits for a higher superior."""
    if request.pk is None:
        return frozenset()
    return frozenset(
        request.steps.filter(
            decided_as=ApprovalStep.DecidedAs.SUPERIOR, decision__in=["approved", "rejected"]
        ).values_list("approver_id", flat=True)
    )


def _decided_here(request: ApprovalRequest, user: Any) -> bool:
    """Whether ``user`` already approved or rejected a level of this request."""
    return request.steps.filter(approver_id=user.pk, decision__in=["approved", "rejected"]).exists()


def can_decide_as_superior(request: ApprovalRequest, user: Any) -> bool:
    """A superior steps in for one level only. Someone who already decided a level of the request
    does not also decide the later ones (BR-60: each level is its own decision)."""
    return is_superior(request, user) and not _decided_here(request, user)


def is_notice_only(subject_type: str, employee_id: Any) -> bool:
    """Whether requests of this employee are recorded as notices: the subject type supports
    notices (its handler has ``on_notice``) and they have no line manager or hold an access level
    the workflow lists."""
    handler = handler_for(subject_type)
    if handler is None or getattr(handler, "on_notice", None) is None:
        return False
    employee = find_employee(employee_id) if employee_id else None
    if employee is None:
        return False
    if employee.manager_id is None:
        return True
    workflow = ApprovalWorkflow.objects.filter(subject_type=subject_type).first()
    if workflow is None or not workflow.notice_only_role_ids:
        return False
    user = active_user_for_employee(employee.pk)
    return user is not None and user_has_any_role(user.pk, workflow.notice_only_role_ids)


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


def _workflow_managers(request: ApprovalRequest) -> list[Any]:
    """Who is told that a request has no approver: the responsible holders of the workflow
    management right (the requester never; the Owner only when no one narrower holds it)."""
    requester = request.requested_by
    employee = (
        find_employee(requester.employee_id, include_inactive=True)
        if requester is not None and requester.employee_id
        else None
    )
    return responsible_holders(
        MANAGE, employee, exclude=[request.requested_by_id] if request.requested_by_id else []
    )


def _open_level(
    request: ApprovalRequest, order: int, *, actor: Actor, reason: str = "", quiet: bool = False
) -> None:
    """Resolve and create the steps of one level, or block the request when nobody can approve."""
    level = _level(request, order)
    already = set(request.steps.filter(level_order=order).values_list("approver_id", flat=True))
    found = [x for x in resolve_levels(level, request) if x.user.pk not in already]
    approvers = [x.user for x in found]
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
            _workflow_managers(request),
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
        ApprovalStep(
            request=request,
            level_order=order,
            approver=x.user,
            escalated_from_id=x.escalated_from,
            escalation_reason=x.reason,
        )
        for x in found
    )
    escalated = [x for x in found if x.escalated_from is not None]
    record(
        module=MODULE,
        action="approval.level_open",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=actor,
        context={
            "level": order,
            "approvers": len(approvers),
            **(
                {
                    "escalated_from": [str(x.escalated_from) for x in escalated],
                    "escalation_reason": escalated[0].reason,
                }
                if escalated
                else {}
            ),
        },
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
    adjust = getattr(handler, "adjust_levels", None)
    if adjust is not None:
        # Optional handler hook: a subject type may leave out levels that do not apply to this
        # record (Finance: the department head level of large claims only). The request keeps
        # the remaining levels, renumbered, in its own snapshot.
        kept = adjust(str(subject_id), [dict(level) for level in snapshot["levels"]])
        snapshot["levels"] = [{**level, "order": i} for i, level in enumerate(kept, start=1)]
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
    if requester_employee_id is not None and is_notice_only(subject_type, requester_employee_id):
        _record_notice(request, handler, requested_by)
        return request
    _open_level(request, 1, actor=actor)
    return request


def _record_notice(
    request: ApprovalRequest, handler: ApprovalSubjectHandler, requested_by: Any
) -> None:
    """Top management does not ask (PO decision 2026-12-14): the request is approved at once as a
    notice, the subject is booked, and the handler tells the people concerned."""
    now = clock.now()
    request.status = ApprovalRequest.Status.APPROVED
    request.is_notice = True
    request.decided_at = now
    request.current_level = 1
    request.save()
    ApprovalStep.objects.create(
        request=request,
        level_order=1,
        approver=None,
        decided_as=ApprovalStep.DecidedAs.NOTICE,
        decision=ApprovalStep.Decision.APPROVED,
        decided_at=now,
    )
    record(
        module=MODULE,
        action="approval_request.notice",
        entity_type=ENTITY,
        entity_id=request.pk,
        actor=Actor(user_id=requested_by.pk),
        context={"title": request.title},
    )
    handler.on_notice(request.subject_id, str(request.pk), requested_by)  # type: ignore[attr-defined]
    _notify(
        [request.requested_by_id],
        request,
        "approval.notice",
        "Notice recorded",
        request.title,
    )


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


def _is_involved(request: ApprovalRequest, user: Any) -> bool:
    """Requested it, was asked to decide it, or is above the requester in the reporting line."""
    return _is_participant(request, user) or is_superior(request, user)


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
    request_id: uuid.UUID | str,
    user: Any,
    decision: str,
    comment: Any = "",
    level: Any = None,
) -> ApprovalRequest:
    """Approve or reject the level that is waiting for ``user``. Rejecting needs a comment.

    ``level`` is the level the person was looking at. When the request has moved on meanwhile
    (someone else decided that level) the call fails with 409 instead of landing on the next
    level. It is required when stepping in as a superior."""
    if decision not in ("approved", "rejected"):
        raise ValidationFailed(details=[_error("decision", "INVALID", "Approve or reject.")])
    request = _locked(request_id)
    if not _is_involved(request, user):
        if request.status not in ApprovalRequest.OPEN and _above_requester(request, user):
            # Someone above the requester lost a race: the request was settled a moment ago.
            raise StateInvalid("This request was just decided. Open it again to see the outcome.")
        raise NotFound("Request not found.")
    handler = _handler(request.subject_type)
    ensure_enabled(handler.module, handler.feature)
    text = _clean_comment(comment, required=decision == "rejected")
    if request.requested_by_id == user.pk or (
        request.requester_id is not None and user.employee_id == request.requester_id
    ):
        raise PermissionDenied("You cannot decide your own request.")  # BR-63
    if request.status not in ApprovalRequest.OPEN:
        raise StateInvalid("This request is no longer waiting for a decision.")
    if level is not None and (
        isinstance(level, bool) or not isinstance(level, int) or level != request.current_level
    ):
        raise StateInvalid("This request has moved on. Open it again to see where it stands.")
    step = (
        request.steps.select_for_update()
        .filter(approver_id=user.pk, level_order=request.current_level, decision__isnull=True)
        .first()
    )
    now = clock.now()
    bypassed: list[Any] = []
    if step is None:
        # Not asked at this level: only a superior of the requester may still decide it, and
        # only one level (the one they were shown).
        if not is_superior(request, user):
            raise StateInvalid("It is not your turn to decide this request.")
        if _decided_here(request, user):
            raise StateInvalid("You already decided an earlier level of this request.")
        if level is None:
            raise ValidationFailed(
                details=[_error("level", "REQUIRED", "Say which level you are deciding.")]
            )
        bypassed = list(
            request.steps.filter(level_order=request.current_level, decision__isnull=True)
            .exclude(approver_id=user.pk)
            .values_list("approver_id", flat=True)
        )
        step = ApprovalStep(
            request=request,
            level_order=request.current_level,
            approver_id=user.pk,
            decided_as=ApprovalStep.DecidedAs.SUPERIOR,
        )
    elif request.status != ApprovalRequest.Status.PENDING:
        raise StateInvalid("This request is no longer waiting for a decision.")
    elif user.pk in superiors_who_decided(request):
        raise StateInvalid("You already decided an earlier level of this request.")
    elif not step_qualifies(request, step, user):
        # The right the level was opened on is gone (F6): the person no longer sees this request.
        raise NotFound("Request not found.")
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
        context={
            "level": step.level_order,
            "has_comment": bool(text),
            **({"as": "superior"} if step.decided_as == "superior" else {}),
        },
    )
    _notify(
        [u for u in bypassed if u is not None],
        request,
        "approval.superseded",
        "A superior decided this request",
        request.title,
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
    if not (_is_involved(request, user) or handler.can_view(user, request.subject_id)):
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


def step_qualifies(request: ApprovalRequest, step: ApprovalStep, user: Any) -> bool:
    """Does ``user`` still hold what the level was opened on? Approvers are fixed when a level
    opens, but the right behind a named approver (a user or an access level with the approve
    permission in reach of the requester) is checked again whenever the step is used (F6). A step
    that came from the reporting line, or was passed up it, stays as long as the person is an
    active employee with an active account."""
    if not getattr(user, "is_active", False):
        return False
    if user.employee_id is not None and find_employee(user.employee_id) is None:
        return False
    if step.decided_as != ApprovalStep.DecidedAs.APPROVER or step.escalated_from_id is not None:
        return True
    level = _level(request, step.level_order)
    rule, param = level["approver_rule"], level.get("rule_param", "")
    handler = handler_for(request.subject_type)
    permission = handler.approve_permission if handler else None
    requester = request.requester
    if rule == "user":
        return permission is None or _reaches(user, permission, requester)
    if rule == "role":
        return any(u.pk == user.pk for u in holders_reaching(param, permission, requester))
    return True


def reresolve_open_steps(user_ids: Iterable[Any] | None = None) -> int:
    """Re-check the open steps of named approvers (all of them, or those of ``user_ids``) and move
    on the ones whose holder lost the right: an access level removed or switched off, a department
    or reporting line changed, an employee who left (F1, F6). A level left without any open step is
    resolved again by its rule, and the request is blocked when nobody remains. Returns the number
    of requests touched."""
    queryset = ApprovalStep.objects.filter(
        decision__isnull=True,
        approver__isnull=False,
        decided_as=ApprovalStep.DecidedAs.APPROVER,
        request__status__in=ApprovalRequest.OPEN,
    )
    if user_ids is not None:
        queryset = queryset.filter(approver_id__in=[str(u) for u in user_ids])
    touched = 0
    for request_id in list(queryset.values_list("request_id", flat=True).distinct()):
        try:
            if _reresolve_one(request_id):
                touched += 1
        except Exception:
            logger.exception("could not re-check approval request %s", request_id)
    return touched


def _reresolve_one(request_id: Any) -> bool:
    with transaction.atomic():
        request = _locked(request_id)
        if request.status not in ApprovalRequest.OPEN:
            return False
        open_steps = list(
            request.steps.select_for_update().filter(
                level_order=request.current_level,
                decision__isnull=True,
                decided_as=ApprovalStep.DecidedAs.APPROVER,
            )
        )
        lost = [s for s in open_steps if s.approver and not step_qualifies(request, s, s.approver)]
        if not lost:
            return False
        now = clock.now()
        for step in lost:
            step.decision = ApprovalStep.Decision.SKIPPED
            step.comment = "The approver no longer holds the right to decide this level."
            step.decided_at = now
            step.save()
        record(
            module=MODULE,
            action="approval.reroute",
            entity_type=ENTITY,
            entity_id=request.pk,
            actor=SYSTEM_ACTOR,
            context={"level": request.current_level, "reason": "approver lost access"},
        )
        if not request.steps.filter(
            level_order=request.current_level, decision__isnull=True
        ).exists():
            _open_level(
                request, request.current_level, actor=SYSTEM_ACTOR, reason="approver lost access"
            )
        return True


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
            request.steps.select_for_update().filter(
                approver_id=user_pk,
                decision__isnull=True,
                level_order=request.current_level,
            )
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


# --- chain of command: approvers who are away ---------------------------------------------------


def reroute_unavailable(employee_ids: Iterable[Any] | None = None) -> int:
    """Move open steps whose approver is on approved leave today to the next available person up
    their reporting line (levels that wait are left alone). Idempotent: a second run finds nothing
    to move. Runs hourly (``approvals_reroute_unavailable``) and when leave is approved for
    someone (``employee_ids`` limits the check to those people). One failing request does not
    stop the others. Returns the number of requests touched."""
    steps = ApprovalStep.objects.filter(
        decision__isnull=True,
        decided_as=ApprovalStep.DecidedAs.APPROVER,
        approver__employee__isnull=False,
        request__status=ApprovalRequest.Status.PENDING,
        level_order=F("request__current_level"),
    )
    if employee_ids is not None:
        steps = steps.filter(approver__employee_id__in=list(employee_ids))
    pairs = list(steps.values_list("request_id", "approver__employee_id").distinct())
    away = unavailable_employees({e for _, e in pairs})
    request_ids = sorted({r for r, e in pairs if e in away}, key=str)
    touched = 0
    for request_id in request_ids:
        try:
            if _reroute_away(request_id):
                touched += 1
        except Exception:
            logger.exception("could not re-route approval request %s", request_id)
    return touched


def _reroute_away(request_id: Any) -> bool:
    with transaction.atomic():
        request = _locked(request_id)
        if request.status != ApprovalRequest.Status.PENDING:
            return False
        level = _level(request, request.current_level)
        if level.get("when_unavailable", WhenUnavailable.PASS_UP.value) != "pass_up":
            return False
        open_steps = list(
            request.steps.select_for_update(of=("self",))
            .select_related("approver")
            .filter(
                level_order=request.current_level,
                decision__isnull=True,
                decided_as=ApprovalStep.DecidedAs.APPROVER,
            )
        )

        def employee_of(step: ApprovalStep) -> Any:
            return step.approver.employee_id if step.approver is not None else None

        away = unavailable_employees({e for s in open_steps if (e := employee_of(s)) is not None})
        gone = [s for s in open_steps if employee_of(s) in away]
        if not gone:
            return False
        staying = [s for s in open_steps if employee_of(s) not in away]
        if not staying:
            already = set(
                request.steps.filter(level_order=request.current_level).values_list(
                    "approver_id", flat=True
                )
            )
            if not [x for x in resolve_levels(level, request) if x.user.pk not in already]:
                return False  # nobody above is available: the approver keeps the level
        now = clock.now()
        for step in gone:
            step.decision = ApprovalStep.Decision.SKIPPED
            step.comment = "The approver is on leave."
            step.decided_at = now
            step.save()
        record(
            module=MODULE,
            action="approval.reroute",
            entity_type=ENTITY,
            entity_id=request.pk,
            actor=SYSTEM_ACTOR,
            context={"level": request.current_level, "reason": ON_LEAVE, "steps": len(gone)},
        )
        if not staying:
            _open_level(request, request.current_level, actor=SYSTEM_ACTOR, reason=ON_LEAVE)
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
        .select_related("request", "request__requested_by", "request__requester")
        .order_by("-request__created_at", "id")
    )


def team_inbox(user: Any) -> QuerySet[ApprovalRequest]:
    """Open requests of people below ``user`` in the reporting line that are not waiting for
    ``user`` themselves (those are in the assigned inbox). Only enabled modules and features."""
    employee_id = getattr(user, "employee_id", None)
    if employee_id is None:
        return ApprovalRequest.objects.none()
    below = reports_of(employee_id, include_inactive=True)
    mine = ApprovalStep.objects.filter(
        request_id=OuterRef("pk"),
        approver_id=user.pk,
        level_order=OuterRef("current_level"),
        decision__isnull=True,
    )
    decided = ApprovalStep.objects.filter(
        request_id=OuterRef("pk"), approver_id=user.pk, decision__in=["approved", "rejected"]
    )
    return (
        ApprovalRequest.objects.filter(
            requester_id__in=below,
            status__in=ApprovalRequest.OPEN,
            subject_type__in=enabled_subject_types(),
        )
        .exclude(requested_by_id=user.pk)
        .exclude(Exists(mine))
        .exclude(Exists(decided))
        .select_related("requested_by", "requester")
        .order_by("-created_at", "-id")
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
    """A request the user may see: they requested it, were asked to decide it, are above the
    requester in the reporting line (while it is open), or the subject's module says they may see
    the subject. Anyone else gets 404. A disabled module is 403."""
    try:
        request = ApprovalRequest.objects.select_related("requested_by", "requester").get(
            pk=request_id
        )
    except (ApprovalRequest.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Request not found.") from None
    handler = _handler(request.subject_type)
    if not (_is_involved(request, user) or handler.can_view(user, request.subject_id)):
        raise NotFound("Request not found.")
    ensure_enabled(handler.module, handler.feature)
    return request


def detail(request: ApprovalRequest, user: Any) -> dict[str, Any]:
    handler = _handler(request.subject_type)
    steps = list(request.steps.select_related("approver"))
    comments = list(request.comments.select_related("author"))
    labels = user_labels(
        {s.approver_id for s in steps if s.approver_id is not None}
        | {c.author_id for c in comments}
        | {request.requested_by_id}
    )
    mine = [
        s
        for s in steps
        if s.approver_id == user.pk
        and s.decision is None
        and s.level_order == request.current_level
    ]
    superior = not mine and can_decide_as_superior(request, user)
    can_decide = (request.status == ApprovalRequest.Status.PENDING and bool(mine)) or superior
    escalated_ids = {s.escalated_from_id for s in steps if s.escalated_from_id}
    people = {
        e.pk: e.full_name
        for e in find_employees(include_inactive=True).filter(pk__in=escalated_ids)
    }
    if request.requester_id is not None and request.requester is not None:
        people[request.requester_id] = request.requester.full_name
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
        "is_notice": request.is_notice,
        "requester": (
            {"id": request.requester_id, "name": people.get(request.requester_id, "")}
            if request.requester_id is not None
            else None
        ),
        "can_decide": can_decide,
        "decide_as": ("superior" if superior else "approver") if can_decide else None,
        "can_cancel": request.requested_by_id == user.pk and request.status in ApprovalRequest.OPEN,
        "steps": [
            {
                "level": s.level_order,
                "approver": (
                    {"id": s.approver_id, "name": labels.get(s.approver_id, "")}
                    if s.approver_id is not None
                    else None
                ),
                "decided_as": s.decided_as,
                "created_at": s.created_at,
                "escalated_from": (
                    {"id": s.escalated_from_id, "name": people.get(s.escalated_from_id, "")}
                    if s.escalated_from_id is not None
                    else None
                ),
                "escalation_reason": s.escalation_reason,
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
        "is_notice": request.is_notice,
    }


def latest_request_for(subject_type: str, subject_id: Any) -> ApprovalRequest | None:
    return (
        ApprovalRequest.objects.filter(subject_type=subject_type, subject_id=str(subject_id))
        .order_by("-created_at")
        .first()
    )


def is_participant(user: Any, subject_type: str, subject_id: Any) -> bool:
    """Whether ``user`` requested the latest request of a subject, was asked to decide it, or is
    above the requester in the reporting line while it is open."""
    request = latest_request_for(subject_type, subject_id)
    return request is not None and _is_involved(request, user)


def is_approver(user: Any, subject_type: str, subject_id: Any) -> bool:
    """Whether ``user`` was asked to decide the latest request of a subject, or is above the
    requester in the reporting line (and so may decide it)."""
    request = latest_request_for(subject_type, subject_id)
    return request is not None and (
        request.steps.filter(approver_id=user.pk).exists() or is_superior(request, user)
    )


def asked_request_ids(user: Any, request_ids: Iterable[Any]) -> frozenset[uuid.UUID]:
    """Which of the requests ``user`` was asked to decide (at any level, decided or not)."""
    ids = [i for i in request_ids if i is not None]
    return frozenset(
        ApprovalStep.objects.filter(approver_id=user.pk, request_id__in=ids).values_list(
            "request_id", flat=True
        )
    )


def pending_count(user: Any) -> int:
    return inbox(user).count()


def notice_request_ids(request_ids: Iterable[Any]) -> frozenset[uuid.UUID]:
    """Which of the requests were recorded as notices (nobody was asked)."""
    ids = [i for i in request_ids if i is not None]
    return frozenset(
        ApprovalRequest.objects.filter(pk__in=ids, is_notice=True).values_list("pk", flat=True)
    )


def team_count(user: Any) -> int:
    return team_inbox(user).count()


# --- demo history (development and test only) ---------------------------------------------------


def line_approver_for(employee_id: Any) -> tuple[Any, Any]:
    """The first active account up the reporting line of an employee, and the employee the level
    first pointed at when that person had no account (``(user, escalated_from)``). ``(None, None)``
    when nobody above has an account."""
    first: Any = None
    for manager_id in manager_chain(employee_id):
        user = active_user_for_employee(manager_id)
        if user is not None:
            return user, first
        first = first or manager_id
    return None, None


def write_history_request(
    subject_type: str,
    subject_id: Any,
    *,
    requested_by: Any,
    requester_employee_id: Any,
    outcome: str,
    approver: Any,
    submitted_at: Any,
    decided_at: Any = None,
    comment: str = "",
    escalated_from: Any = None,
) -> ApprovalRequest:
    """Write a request that was submitted and decided in the past, through the subject's own handler
    for its title and the workflow snapshot (every level is decided by ``approver``). ``outcome``:
    ``approved``, ``rejected``, ``cancelled`` or ``pending`` (the first level waits for
    ``approver``). Writes no audit entry and sends nothing: it is for the demo history seed, which
    runs only in development and test."""
    if settings.ORGFLOW_ENV not in ("development", "test"):
        raise StateInvalid("Demo history can be written only in development and test.")
    if outcome not in ("approved", "rejected", "cancelled", "pending"):
        raise ValueError(outcome)
    handler = consume_subject(subject_type)
    workflow = ensure_workflow(subject_type)
    snapshot = _snapshot_of(workflow)
    adjust = getattr(handler, "adjust_levels", None)
    if adjust is not None:
        kept = adjust(str(subject_id), [dict(level) for level in snapshot["levels"]])
        snapshot["levels"] = [{**level, "order": i} for i, level in enumerate(kept, start=1)]
    levels = snapshot["levels"]
    info = handler.summary(str(subject_id))
    with clock.frozen(submitted_at):
        request = ApprovalRequest.objects.create(
            subject_module=handler.module,
            subject_type=subject_type,
            subject_id=str(subject_id),
            title=info.title[:200],
            summary=info.summary[:300],
            requested_by_id=requested_by.pk,
            requester_id=requester_employee_id,
            workflow=snapshot,
        )
    steps: list[ApprovalStep] = []
    status = ApprovalRequest.Status(outcome)
    end = decided_at or submitted_at
    if outcome == "cancelled":
        request.current_level = 1
    elif outcome == "pending":
        request.current_level = 1
        steps.append(
            ApprovalStep(
                request=request,
                level_order=1,
                approver=approver,
                escalated_from_id=escalated_from,
                escalation_reason="no_account" if escalated_from else "",
            )
        )
    else:
        stop = len(levels) if outcome == "approved" else 1
        gap = (end - submitted_at) / max(stop, 1)
        for n in range(1, stop + 1):
            steps.append(
                ApprovalStep(
                    request=request,
                    level_order=n,
                    approver=approver,
                    escalated_from_id=escalated_from if n == 1 else None,
                    escalation_reason="no_account" if escalated_from and n == 1 else "",
                    decision="approved" if outcome == "approved" else "rejected",
                    comment=comment if n == stop else "",
                    decided_at=submitted_at + gap * n,
                    created_at=submitted_at + gap * (n - 1),
                )
            )
        request.current_level = stop
    ApprovalStep.objects.bulk_create(steps)
    request.status = status
    request.decided_at = None if outcome == "pending" else end
    with clock.frozen(end if outcome != "pending" else submitted_at):
        request.save()
    return request
