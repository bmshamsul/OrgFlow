"""Announcement services: write, schedule, publish, archive, read and acknowledge, and the read
status report. Every service checks that the module is enabled and writes its audit entry in the
same transaction."""

import datetime as dt
import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q, QuerySet, Subquery

from orgflow.common import clock
from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.common.inputs import (
    block,
    choice,
    fail,
    flag,
    line,
    moment,
    uuid_of,
)
from orgflow.modules.accounts.interface import User, active_user_ids, role_labels
from orgflow.modules.announcements import policies
from orgflow.modules.announcements.models import (
    Announcement,
    AnnouncementAcknowledgement,
    AnnouncementRead,
    AnnouncementTarget,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import is_attachable, links_of, retire
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import already_notified, notify
from orgflow.modules.organization.interface import Branch, Department, subtree_ids

MODULE = policies.MODULE
FEATURE = policies.FEATURE
MAX_TARGETS = 200
MAX_SCHEDULE = dt.timedelta(days=366)
Kind = AnnouncementTarget.Kind


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk) if user is not None else SYSTEM_ACTOR


def _link(ann: Announcement) -> str:
    return f"/announcements/{ann.pk}"


# --- reading what exists ------------------------------------------------------------------------


def get(pk: Any) -> Announcement | None:
    try:
        return (
            Announcement.objects.select_related("author", "department", "branch")
            .filter(pk=pk)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def targets_of(ann: Announcement) -> list[AnnouncementTarget]:
    return list(ann.targets.all())


def feed(user: Any) -> QuerySet[Announcement]:
    """What ``user`` may read now: published, not expired, and aimed at them as things stand."""
    reads = AnnouncementRead.objects.filter(announcement_id=OuterRef("pk"), user_id=user.pk)
    acks = AnnouncementAcknowledgement.objects.filter(
        announcement_id=OuterRef("pk"), user_id=user.pk
    )
    return (
        Announcement.objects.select_related("author", "author__employee")
        .filter(policies.live_q())
        .filter(policies.audience_q(user))
        .annotate(
            read_by_me=Exists(reads),
            acknowledged_by_me=Exists(acks),
        )
    )


def managed(user: Any) -> QuerySet[Announcement]:
    """What ``user`` runs: their own announcements and those of people in their manage or report
    scope."""
    return Announcement.objects.select_related("author", "author__employee").filter(
        policies.staff_q(user)
    )


def my_state(user: Any, ann: Announcement) -> dict[str, Any]:
    read = AnnouncementRead.objects.filter(announcement=ann, user_id=user.pk).first()
    ack = AnnouncementAcknowledgement.objects.filter(announcement=ann, user_id=user.pk).first()
    return {
        "read_at": read.read_at if read else None,
        "acknowledged_at": ack.acknowledged_at if ack else None,
    }


def unread(rows: QuerySet[Announcement]) -> QuerySet[Announcement]:
    """Of ``feed``: those the person has not opened."""
    return rows.filter(read_by_me=False)  # type: ignore[misc]  # annotation of ``feed``


def to_acknowledge(rows: QuerySet[Announcement]) -> QuerySet[Announcement]:
    """Of ``feed``: those that ask for an acknowledgement the person has not given."""
    return rows.filter(  # type: ignore[misc]  # annotation of ``feed``
        requires_acknowledgement=True, acknowledged_by_me=False
    )


def summary(user: Any) -> dict[str, int]:
    """Counts for the badge: unread and still to acknowledge."""
    rows = feed(user)
    return {"unread": unread(rows).count(), "to_acknowledge": to_acknowledge(rows).count()}


# --- input --------------------------------------------------------------------------------------


def _parse_targets(data: Mapping[str, Any], user: Any) -> tuple[str, list[tuple[str, uuid.UUID]]]:
    audience = choice(
        data,
        "audience",
        {c.value for c in Announcement.Audience},
        Announcement.Audience.ORGANIZATION,
    )
    raw = data.get("targets", [])
    if not isinstance(raw, list):
        raise fail("targets", "INVALID", "Targets must be a list.")
    if audience == Announcement.Audience.ORGANIZATION:
        if raw:
            raise fail("targets", "INVALID", "An announcement for everyone has no targets.")
        if not policies.may_address_everyone(user):
            raise fail(
                "audience",
                "OUT_OF_SCOPE",
                "You may address only the departments and branches your rights reach.",
            )
        return audience, []
    if not raw:
        raise fail(
            "targets", "REQUIRED", "Choose at least one department, branch, level or person."
        )
    if len(raw) > MAX_TARGETS:
        raise fail("targets", "TOO_MANY", f"Use at most {MAX_TARGETS} targets.")
    found: dict[tuple[str, uuid.UUID], None] = {}
    for item in raw:
        if not isinstance(item, Mapping):
            raise fail("targets", "INVALID", "Each target needs a kind and an id.")
        kind = choice(item, "kind", {k.value for k in Kind})
        found[(kind, uuid_of(item.get("id"), "targets"))] = None
    parsed = list(found)
    for kind in {k for k, _ in parsed}:
        ids = [i for k, i in parsed if k == kind]
        if not _exist(kind, ids):
            raise fail("targets", "NOT_FOUND", "One of the targets does not exist or is inactive.")
        if not policies.addressable(user, kind, ids):
            raise fail(
                "targets",
                "OUT_OF_SCOPE",
                "You may address only the departments, branches and people your rights reach.",
            )
    return audience, parsed


def _exist(kind: str, ids: list[uuid.UUID]) -> bool:
    wanted = set(ids)
    if kind == Kind.DEPARTMENT:
        return wanted == set(
            Department.objects.filter(pk__in=wanted, is_active=True).values_list("pk", flat=True)
        )
    if kind == Kind.BRANCH:
        return wanted == set(
            Branch.objects.filter(pk__in=wanted, is_active=True).values_list("pk", flat=True)
        )
    if kind == Kind.ROLE:
        return wanted == {uuid.UUID(k) for k in role_labels(wanted)}
    return wanted == active_user_ids(wanted)


def _times(
    data: Mapping[str, Any], *, publish_at: dt.datetime | None, expires_current: dt.datetime | None
) -> dt.datetime | None:
    expires = moment(data["expires_at"], "expires_at") if "expires_at" in data else expires_current
    if expires is not None and expires <= (publish_at or clock.now()):
        raise fail("expires_at", "INVALID", "The expiry must be after the publishing time.")
    return expires


# --- write --------------------------------------------------------------------------------------


def _snapshot(user: Any) -> dict[str, Any]:
    employee = getattr(user, "employee", None)
    if employee is None:
        return {"author_employee_id": None, "department_id": None, "branch_id": None}
    return {
        "author_employee_id": employee.pk,
        "department_id": employee.department_id,
        "branch_id": employee.branch_id,
    }


def _set_targets(ann: Announcement, targets: list[tuple[str, uuid.UUID]]) -> None:
    ann.targets.all().delete()
    AnnouncementTarget.objects.bulk_create(
        AnnouncementTarget(announcement=ann, kind=k, target_id=i) for k, i in targets
    )


def _describe(ann: Announcement) -> dict[str, Any]:
    return {
        "title": ann.title,
        "status": ann.status,
        "audience": ann.audience_kind,
        "pinned": ann.pinned,
        "requires_acknowledgement": ann.requires_acknowledgement,
        "publish_at": ann.publish_at,
        "expires_at": ann.expires_at,
    }


@requires_module(MODULE, FEATURE)
@transaction.atomic
def create(data: Mapping[str, Any], *, user: Any) -> Announcement:
    if not policies.holds(user, policies.PUBLISH):
        raise PermissionDenied()
    audience, targets = _parse_targets(data, user)
    ann = Announcement.objects.create(
        title=line(data, "title", limit=200, required=True, label="A title"),
        body=block(data, "body", limit=10000, required=True, label="The text"),
        audience_kind=audience,
        author=user,
        pinned=flag(data, "pinned", False),
        requires_acknowledgement=flag(data, "requires_acknowledgement", False),
        expires_at=_times(data, publish_at=None, expires_current=None),
        **_snapshot(user),
    )
    _set_targets(ann, targets)
    record(
        module=MODULE,
        action="announcement.create",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        after=_describe(ann),
    )
    return ann


@requires_module(MODULE, FEATURE)
@transaction.atomic
def update(pk: Any, data: Mapping[str, Any], *, user: Any) -> Announcement:
    ann = _locked(pk)
    if not policies.may_change(user, ann):
        raise NotFound()
    if ann.status == Announcement.Status.ARCHIVED:
        raise StateInvalid("An archived announcement cannot be changed.")
    if ann.status == Announcement.Status.SCHEDULED:
        raise StateInvalid("Take the announcement off the schedule before changing it.")
    before = _describe(ann)
    published = ann.status == Announcement.Status.PUBLISHED
    if "title" in data:
        ann.title = line(data, "title", limit=200, required=True, label="A title")
    if "body" in data:
        ann.body = block(data, "body", limit=10000, required=True, label="The text")
    if "pinned" in data:
        ann.pinned = flag(data, "pinned", ann.pinned)
    if "expires_at" in data:
        ann.expires_at = _times(data, publish_at=ann.published_at, expires_current=ann.expires_at)
    if ("audience" in data or "targets" in data) or "requires_acknowledgement" in data:
        if published:
            raise StateInvalid(
                "The audience and the acknowledgement of a published announcement cannot change."
            )
        if "requires_acknowledgement" in data:
            ann.requires_acknowledgement = flag(data, "requires_acknowledgement", False)
        if "audience" in data or "targets" in data:
            merged = {
                "audience": data.get("audience", ann.audience_kind),
                "targets": data.get("targets", _target_payload(ann)),
            }
            audience, targets = _parse_targets(merged, user)
            ann.audience_kind = audience
            _set_targets(ann, targets)
    ann.save()
    record(
        module=MODULE,
        action="announcement.update",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        before=before,
        after=_describe(ann),
    )
    return ann


def _target_payload(ann: Announcement) -> list[dict[str, str]]:
    return [{"kind": t.kind, "id": str(t.target_id)} for t in ann.targets.all()]


def _locked(pk: Any) -> Announcement:
    try:
        found = Announcement.objects.select_for_update().filter(pk=pk).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound()
    return found


@requires_module(MODULE, FEATURE)
@transaction.atomic
def delete(pk: Any, *, user: Any) -> None:
    ann = _locked(pk)
    if not policies.may_change(user, ann):
        raise NotFound()
    if ann.status != Announcement.Status.DRAFT:
        raise StateInvalid("Only a draft can be deleted; archive the announcement instead.")
    for file in links_of(policies.ATTACHMENT_OWNER, ann.pk):
        retire(file.pk, owner_type=policies.ATTACHMENT_OWNER, owner_id=ann.pk, actor=_actor(user))
    before = _describe(ann)
    ann.delete()
    record(
        module=MODULE,
        action="announcement.delete",
        entity_type="announcement",
        entity_id=pk,
        actor=_actor(user),
        before=before,
    )


# --- publishing ---------------------------------------------------------------------------------


def audience_users(ann: Announcement) -> QuerySet[Any]:
    """Active accounts the announcement is aimed at, as things stand now."""
    users = User.objects.filter(is_active=True)
    if ann.audience_kind == Announcement.Audience.ORGANIZATION:
        return users
    by_kind: dict[str, list[uuid.UUID]] = {}
    for target in ann.targets.all():
        by_kind.setdefault(target.kind, []).append(target.target_id)
    q = Q(pk__in=[])
    departments: set[uuid.UUID] = set()
    for department_id in by_kind.get(Kind.DEPARTMENT, []):
        departments.update(subtree_ids(department_id))
    if departments:
        q |= Q(employee__status="active", employee__department_id__in=departments)
    if by_kind.get(Kind.BRANCH):
        q |= Q(employee__status="active", employee__branch_id__in=by_kind[Kind.BRANCH])
    if by_kind.get(Kind.ROLE):
        q |= Q(
            role_assignments__role_id__in=by_kind[Kind.ROLE],
            role_assignments__role__is_active=True,
        )
    if by_kind.get(Kind.USER):
        q |= Q(pk__in=by_kind[Kind.USER])
    return users.filter(q).distinct()


def _check_author_may_publish(ann: Announcement, author: Any) -> None:
    """The author's rights at publishing time (they may have changed since the draft)."""
    if not policies.holds(author, policies.PUBLISH):
        raise fail("audience", "NOT_ALLOWED", "The author no longer holds the right to publish.")
    if ann.audience_kind == Announcement.Audience.ORGANIZATION:
        if not policies.may_address_everyone(author):
            raise fail("audience", "OUT_OF_SCOPE", "The author may no longer address everyone.")
        return
    by_kind: dict[str, list[uuid.UUID]] = {}
    for target in ann.targets.all():
        by_kind.setdefault(target.kind, []).append(target.target_id)
    for kind, ids in by_kind.items():
        if not _exist(kind, ids) or not policies.addressable(author, kind, ids):
            raise fail("targets", "OUT_OF_SCOPE", "The author may no longer address this audience.")


def _publish_now(ann: Announcement, *, actor: Actor, at: dt.datetime) -> int:
    ann.status = Announcement.Status.PUBLISHED
    ann.published_at = at
    ann.save(update_fields=["status", "published_at", "updated_at"])
    recipients = [pk for pk in audience_users(ann).values_list("pk", flat=True)]
    recipients = [pk for pk in recipients if pk != ann.author_id]
    try:
        count = notify(
            recipients,
            source_module=MODULE,
            kind="announcements.published",
            title=ann.title[:200],
            body="Please acknowledge this announcement." if ann.requires_acknowledgement else "",
            link=_link(ann),
            subject_type="announcement",
            subject_id=ann.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        count = 0  # notifications are off: the announcement is still published
    ann.notified_count = count
    ann.save(update_fields=["notified_count", "updated_at"])
    record(
        module=MODULE,
        action="announcement.publish",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=actor,
        after={**_describe(ann), "notified": count},
    )
    return count


def notify_published_demo(ann: Announcement) -> int:
    """Sends the publish notification for an announcement that is already published (demo seeds
    and backfill only): the same recipients, kind and link as a real publish, once per person."""
    if ann.status != Announcement.Status.PUBLISHED:
        return 0
    recipients = [
        pk
        for pk in audience_users(ann).values_list("pk", flat=True)
        if pk != ann.author_id and not already_notified(pk, "announcement", ann.pk)
    ]
    try:
        count = notify(
            recipients,
            source_module=MODULE,
            kind="announcements.published",
            title=ann.title[:200],
            body="Please acknowledge this announcement." if ann.requires_acknowledgement else "",
            link=_link(ann),
            subject_type="announcement",
            subject_id=ann.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        return 0
    ann.notified_count = (ann.notified_count or 0) + count
    ann.save(update_fields=["notified_count", "updated_at"])
    return count


@requires_module(MODULE, FEATURE)
@transaction.atomic
def publish(pk: Any, data: Mapping[str, Any], *, user: Any) -> Announcement:
    """Publish now, or at ``publish_at`` when that is in the future."""
    ann = _locked(pk)
    if not policies.may_publish(user, ann):
        raise NotFound()
    if ann.status != Announcement.Status.DRAFT:
        raise StateInvalid("Only a draft can be published.")
    now = clock.now()
    when = moment(data.get("publish_at"), "publish_at")
    if when is not None and when > now + MAX_SCHEDULE:
        raise fail("publish_at", "INVALID", "Schedule at most a year ahead.")
    if ann.expires_at is not None and ann.expires_at <= (when or now):
        raise fail("expires_at", "INVALID", "The expiry must be after the publishing time.")
    _check_author_may_publish(ann, user)
    if when is not None and when > now:
        ann.status = Announcement.Status.SCHEDULED
        ann.publish_at = when
        ann.save(update_fields=["status", "publish_at", "updated_at"])
        record(
            module=MODULE,
            action="announcement.schedule",
            entity_type="announcement",
            entity_id=ann.pk,
            actor=_actor(user),
            after=_describe(ann),
        )
    else:
        ann.publish_at = now
        _publish_now(ann, actor=_actor(user), at=now)
    return ann


@requires_module(MODULE, FEATURE)
@transaction.atomic
def unschedule(pk: Any, *, user: Any) -> Announcement:
    ann = _locked(pk)
    if not policies.may_publish(user, ann):
        raise NotFound()
    if ann.status != Announcement.Status.SCHEDULED:
        raise StateInvalid("This announcement is not scheduled.")
    ann.status = Announcement.Status.DRAFT
    ann.publish_at = None
    ann.save(update_fields=["status", "publish_at", "updated_at"])
    record(
        module=MODULE,
        action="announcement.unschedule",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        after=_describe(ann),
    )
    return ann


@requires_module(MODULE, FEATURE)
@transaction.atomic
def archive(pk: Any, *, user: Any) -> Announcement:
    ann = _locked(pk)
    if not policies.may_change(user, ann):
        raise NotFound()
    if ann.status == Announcement.Status.ARCHIVED:
        raise StateInvalid("This announcement is already archived.")
    before = _describe(ann)
    ann.status = Announcement.Status.ARCHIVED
    ann.archived_at = clock.now()
    ann.pinned = False
    ann.save(update_fields=["status", "archived_at", "pinned", "updated_at"])
    record(
        module=MODULE,
        action="announcement.archive",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        before=before,
        after=_describe(ann),
    )
    return ann


@requires_module(MODULE, FEATURE)
def publish_due() -> int:
    """Publish scheduled announcements whose time has come (the periodic job). One that cannot be
    published (the author lost the right or the audience is gone) goes back to draft and its author
    is told."""
    done = 0
    due = list(
        Announcement.objects.filter(
            status=Announcement.Status.SCHEDULED, publish_at__lte=clock.now()
        )
        .order_by("publish_at", "id")
        .values_list("pk", flat=True)[:200]
    )
    for pk in due:
        with transaction.atomic():
            ann = (
                Announcement.objects.select_for_update(skip_locked=True, of=("self",))
                .select_related("author", "author__employee")
                .filter(pk=pk, status=Announcement.Status.SCHEDULED)
                .first()
            )
            if ann is None:
                continue
            try:
                if not ann.author.is_active:
                    raise fail("audience", "NOT_ALLOWED", "The author's account is inactive.")
                _check_author_may_publish(ann, ann.author)
                if ann.expires_at is not None and ann.expires_at <= clock.now():
                    raise fail("expires_at", "INVALID", "The announcement has already expired.")
            except ValidationFailed as exc:  # back to draft with a note to the author
                ann.status = Announcement.Status.DRAFT
                ann.publish_at = None
                ann.save(update_fields=["status", "publish_at", "updated_at"])
                record(
                    module=MODULE,
                    action="announcement.schedule_failed",
                    entity_type="announcement",
                    entity_id=ann.pk,
                    actor=SYSTEM_ACTOR,
                    context={"reason": exc.details[0]["message"] if exc.details else str(exc)},
                )
                try:
                    notify(
                        [ann.author_id],
                        source_module=MODULE,
                        kind="announcements.not_published",
                        title="An announcement could not be published",
                        body=ann.title[:300],
                        link=_link(ann),
                        subject_type="announcement",
                        subject_id=ann.pk,
                    )
                except (ModuleDisabled, FeatureDisabled):
                    pass
                continue
            _publish_now(ann, actor=SYSTEM_ACTOR, at=clock.now())
            done += 1
    return done


# --- readers ------------------------------------------------------------------------------------


def _readable_or_404(user: Any, pk: Any) -> Announcement:
    ann = get(pk)
    if ann is None:
        raise NotFound()
    if policies.may_see_as_staff(user, ann) or policies.in_audience(user, ann):
        return ann
    raise NotFound()


def open_for(user: Any, pk: Any) -> Announcement:
    """The announcement for someone who may see it (audience while live, or staff)."""
    return _readable_or_404(user, pk)


def _insert_once(model: Any, field_name: str, ann: Announcement, user: Any) -> bool:
    """Add the row unless the person already has one (the first time counts); True when added.
    The tables are append-only for the runtime role, so nothing is locked or updated."""
    row = model(announcement=ann, user=user, **{field_name: clock.now()})
    model.objects.bulk_create([row], ignore_conflicts=True)
    return bool(model.objects.filter(pk=row.pk).exists())


@requires_module(MODULE, FEATURE)
@transaction.atomic
def mark_read(pk: Any, *, user: Any) -> dict[str, Any]:
    ann = get(pk)
    if ann is None or not policies.in_audience(user, ann):
        raise NotFound()
    _insert_once(AnnouncementRead, "read_at", ann, user)
    return my_state(user, ann)


@requires_module(MODULE, FEATURE)
@transaction.atomic
def acknowledge(pk: Any, *, user: Any) -> dict[str, Any]:
    ann = get(pk)
    if ann is None or not policies.in_audience(user, ann):
        raise NotFound()
    if not ann.requires_acknowledgement:
        raise StateInvalid("This announcement does not ask for an acknowledgement.")
    _insert_once(AnnouncementRead, "read_at", ann, user)
    first = _insert_once(AnnouncementAcknowledgement, "acknowledged_at", ann, user)
    if first:
        record(
            module=MODULE,
            action="announcement.acknowledge",
            entity_type="announcement",
            entity_id=ann.pk,
            actor=_actor(user),
        )
    return my_state(user, ann)


# --- report -------------------------------------------------------------------------------------


def report(ann: Announcement) -> dict[str, Any]:
    """Counts of the audience (as things stand now) who have read and acknowledged, in total and per
    department."""
    users = audience_users(ann)
    audience_ids = users.values("pk")
    read_rows = AnnouncementRead.objects.filter(announcement=ann, user_id__in=audience_ids)
    ack_rows = AnnouncementAcknowledgement.objects.filter(
        announcement=ann, user_id__in=audience_ids
    )
    totals = {
        r["employee__department_id"]: (r["employee__department__name"], r["n"])
        for r in users.values("employee__department_id", "employee__department__name").annotate(
            n=Count("pk", distinct=True)
        )
    }
    read_by = dict(read_rows.values_list("user__employee__department_id").annotate(n=Count("pk")))
    ack_by = dict(ack_rows.values_list("user__employee__department_id").annotate(n=Count("pk")))
    departments = [
        {
            "department_id": key,
            "department": name or "No department",
            "audience": total,
            "read": read_by.get(key, 0),
            "acknowledged": ack_by.get(key, 0),
        }
        for key, (name, total) in totals.items()
    ]
    departments.sort(key=lambda d: (d["department_id"] is None, d["department"]))
    audience = sum(d["audience"] for d in departments)
    return {
        "audience": audience,
        "read": read_rows.count(),
        "acknowledged": ack_rows.count(),
        "requires_acknowledgement": ann.requires_acknowledgement,
        "notified": ann.notified_count,
        "departments": departments,
    }


def readers(ann: Announcement, which: str) -> QuerySet[Any]:
    """Audience members with the time they read and acknowledged (``read``, ``unread``,
    ``acknowledged``, ``unacknowledged`` or ``all``)."""
    read_at = Subquery(
        AnnouncementRead.objects.filter(announcement=ann, user_id=OuterRef("pk")).values("read_at")[
            :1
        ]
    )
    ack_at = Subquery(
        AnnouncementAcknowledgement.objects.filter(announcement=ann, user_id=OuterRef("pk")).values(
            "acknowledged_at"
        )[:1]
    )
    users = (
        audience_users(ann)
        .select_related("employee", "employee__department", "employee__branch")
        .annotate(read_at=read_at, acknowledged_at=ack_at)
    )
    if which == "read":
        users = users.filter(read_at__isnull=False)
    elif which == "unread":
        users = users.filter(read_at__isnull=True)
    elif which == "acknowledged":
        users = users.filter(acknowledged_at__isnull=False)
    elif which == "unacknowledged":
        users = users.filter(acknowledged_at__isnull=True)
    ordered: QuerySet[Any] = users.order_by("employee__first_name", "employee__last_name", "email")
    return ordered


# --- attachments --------------------------------------------------------------------------------


def attachments(ann: Announcement) -> list[Any]:
    return sorted(
        links_of(policies.ATTACHMENT_OWNER, ann.pk), key=lambda f: (f.created_at, str(f.pk))
    )


@requires_module(MODULE, FEATURE)
@transaction.atomic
def attach(pk: Any, file_id: Any, *, user: Any) -> Any:
    ann = _locked(pk)
    if not policies.may_change(user, ann) or ann.status == Announcement.Status.ARCHIVED:
        raise NotFound()
    if not is_attachable(file_id, user=user, purpose=policies.ATTACHMENT_PURPOSE):
        raise fail("file_id", "NOT_FOUND", "The file was not found.")
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=policies.ATTACHMENT_OWNER,
        owner_id=ann.pk,
        purpose=policies.ATTACHMENT_PURPOSE,
    )
    found = next((f for f in attachments(ann) if str(f.pk) == str(file_id)), None)
    record(
        module=MODULE,
        action="announcement.attach",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        after={"file_id": file_id, "name": found.original_name if found else ""},
        sensitive_fields=("name",),
    )
    return found


@requires_module(MODULE, FEATURE)
@transaction.atomic
def detach(pk: Any, file_id: Any, *, user: Any) -> None:
    ann = _locked(pk)
    if not policies.may_change(user, ann) or ann.status == Announcement.Status.ARCHIVED:
        raise NotFound()
    mine = {str(f.pk): f for f in attachments(ann)}
    found = mine.get(str(file_id))
    if found is None:
        raise NotFound("Attachment not found.")
    retire(found.pk, owner_type=policies.ATTACHMENT_OWNER, owner_id=ann.pk, actor=_actor(user))
    record(
        module=MODULE,
        action="announcement.detach",
        entity_type="announcement",
        entity_id=ann.pk,
        actor=_actor(user),
        before={"file_id": file_id, "name": found.original_name},
        sensitive_fields=("name",),
    )
