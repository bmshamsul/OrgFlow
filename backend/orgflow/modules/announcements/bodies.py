"""JSON shapes of the Announcements API."""

import uuid
from collections.abc import Iterable
from typing import Any

from orgflow.common import clock
from orgflow.common.shapes import file_body, person
from orgflow.modules.accounts.interface import role_labels, user_labels
from orgflow.modules.announcements import policies, services
from orgflow.modules.announcements.models import Announcement, AnnouncementTarget
from orgflow.modules.organization.interface import Branch, Department

EXCERPT = 160


def _excerpt(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= EXCERPT else flat[: EXCERPT - 1].rstrip() + "…"


def _target_names(targets: Iterable[AnnouncementTarget]) -> dict[tuple[str, uuid.UUID], str]:
    rows = list(targets)
    ids = {
        k: [t.target_id for t in rows if t.kind == k]
        for k in ("department", "branch", "role", "user")
    }
    names: dict[tuple[str, uuid.UUID], str] = {}
    for d in Department.objects.filter(pk__in=ids["department"]):
        names[("department", d.pk)] = d.name
    for b in Branch.objects.filter(pk__in=ids["branch"]):
        names[("branch", b.pk)] = b.name
    for role_id, label in role_labels(ids["role"]).items():
        names[("role", uuid.UUID(role_id))] = label
    for user_id, label in user_labels(ids["user"]).items():
        names[("user", user_id)] = label
    return names


def row(ann: Announcement, user: Any, *, mine: dict[str, Any] | None = None) -> dict[str, Any]:
    """One announcement in a list (no full text)."""
    now = clock.now()
    return {
        "id": ann.pk,
        "title": ann.title,
        "excerpt": _excerpt(ann.body),
        "status": ann.status,
        "audience": ann.audience_kind,
        "pinned": ann.pinned,
        "requires_acknowledgement": ann.requires_acknowledgement,
        "publish_at": ann.publish_at,
        "published_at": ann.published_at,
        "expires_at": ann.expires_at,
        "is_expired": bool(ann.expires_at and ann.expires_at <= now),
        "author": person(ann.author),
        "read": bool(getattr(ann, "read_by_me", False)),
        "acknowledged": bool(getattr(ann, "acknowledged_by_me", False)),
        "created_at": ann.created_at,
    }


def detail(ann: Announcement, user: Any) -> dict[str, Any]:
    can_change = policies.may_change(user, ann)
    targets = services.targets_of(ann)
    if not (can_change or policies.may_see_report(user, ann)):
        # Readers learn at most which departments and branches it is for, never who was picked.
        targets = [t for t in targets if t.kind in ("department", "branch")]
    names = _target_names(targets)
    state = services.my_state(user, ann)
    body = row(ann, user)
    body.update(
        {
            "body": ann.body,
            "targets": [
                {"kind": t.kind, "id": t.target_id, "name": names.get((t.kind, t.target_id), "")}
                for t in targets
            ],
            "attachments": [file_body(f) for f in services.attachments(ann)],
            "read": state["read_at"] is not None,
            "read_at": state["read_at"],
            "acknowledged": state["acknowledged_at"] is not None,
            "acknowledged_at": state["acknowledged_at"],
            "notified": ann.notified_count,
            "can_edit": can_change and ann.status in ("draft", "published"),
            "can_publish": policies.may_publish(user, ann) and ann.status == "draft",
            "can_unschedule": policies.may_publish(user, ann) and ann.status == "scheduled",
            "can_archive": can_change and ann.status != "archived",
            "can_delete": can_change and ann.status == "draft",
            "can_see_report": policies.may_see_report(user, ann) and ann.status == "published",
        }
    )
    return body


def reader(user: Any) -> dict[str, Any]:
    employee = getattr(user, "employee", None)
    body = person(user) or {}
    body.update(
        {
            "department": employee.department.name if employee and employee.department else None,
            "branch": employee.branch.name if employee and employee.branch else None,
            "read_at": user.read_at,
            "acknowledged_at": user.acknowledged_at,
        }
    )
    return body
