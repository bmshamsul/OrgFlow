"""HTTP API of Announcements.

Everyone signed in may read the announcements aimed at them (their audience is checked on every
request). Writing needs ``announcements.announcement.publish``; changing, archiving and reading
the status of other people's announcements needs the manage or report right within scope.
Anything outside a person's reach is reported as not found.
"""

from typing import Any

from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    bool_param,
    choice_param,
    page,
    paged,
    params,
    plain,
    query,
)
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.common.shapes import ACTION, READ, AttachedFile, AttachedFileLink, file_body
from orgflow.modules.accounts.interface import has
from orgflow.modules.announcements import bodies, policies, schemas, services
from orgflow.modules.announcements.models import Announcement
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission


class _View(DeclaredAPIView):
    module = "announcements"
    feature = "announcements.announcements"


def _staff(request: Request) -> None:
    if not any(has(request, c) for c in (policies.PUBLISH, policies.MANAGE, policies.REPORT_VIEW)):
        raise PermissionDenied()


class FeedView(_View):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(policies.PUBLISH)}

    @extend_schema(
        operation_id="announcementsList",
        summary="The announcements aimed at me (pinned first)",
        parameters=PAGE_DOC
        + params(
            ("unread", bool, "Only those I have not opened"),
            ("pending", bool, "Only those I still have to acknowledge"),
        ),
        responses={200: paged("AnnouncementPage", schemas.Row)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"unread", "pending"})
        rows = services.feed(request.user)
        if bool_param(found, "unread"):
            rows = services.unread(rows)
        if bool_param(found, "pending"):
            rows = services.to_acknowledge(rows)
        return page(request, self, rows, lambda a: plain(bodies.row(a, request.user)))

    @extend_schema(
        operation_id="announcementsCreate",
        summary="Write an announcement (saved as a draft)",
        request=schemas.Write,
        responses={201: schemas.Detail, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = services.create(body(request), user=request.user)
        return Response(plain(bodies.detail(made, request.user)), status=201)


class SummaryView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="announcementsSummary",
        summary="How many announcements are unread or wait for my acknowledgement",
        responses={200: schemas.Summary},
    )
    def get(self, request: Request) -> Response:
        return Response(services.summary(request.user))


class ManagedView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="announcementsManaged",
        summary="Announcements I write or look after (drafts and archived included)",
        parameters=PAGE_DOC
        + params(
            ("status", str, "draft, scheduled, published or archived"), ("mine", bool, "Only mine")
        ),
        responses={
            200: paged("AnnouncementManagedPage", schemas.Row),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def get(self, request: Request) -> Response:
        _staff(request)
        found = query(request, PAGE_PARAMS | {"status", "mine"})
        rows = services.managed(request.user)
        if found.get("status"):
            rows = rows.filter(status=choice_param(found, "status", Announcement.Status.values, ""))
        if bool_param(found, "mine"):
            rows = rows.filter(author_id=request.user.pk)
        return page(request, self, rows, lambda a: plain(bodies.row(a, request.user)))


def _staff_or_audience(request: Request, announcement_id: str) -> Announcement:
    return services.open_for(request.user, announcement_id)


class DetailView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="announcementsGet",
        summary="One announcement (opening it does not mark it as read)",
        responses={200: schemas.Detail, **READ},
    )
    def get(self, request: Request, announcement_id: str) -> Response:
        found = _staff_or_audience(request, announcement_id)
        return Response(plain(bodies.detail(found, request.user)))

    @extend_schema(
        operation_id="announcementsUpdate",
        summary="Change a draft, or the text, expiry and pin of a published announcement",
        request=schemas.Write,
        responses={200: schemas.Detail, **ACTION},
    )
    def patch(self, request: Request, announcement_id: str) -> Response:
        changed = services.update(announcement_id, body(request), user=request.user)
        return Response(plain(bodies.detail(changed, request.user)))

    @extend_schema(
        operation_id="announcementsDelete",
        summary="Delete a draft",
        responses={204: None, **ACTION},
    )
    def delete(self, request: Request, announcement_id: str) -> Response:
        services.delete(announcement_id, user=request.user)
        return Response(status=204)


class _Action(_View):
    access = AUTHENTICATED


class PublishView(_Action):
    @extend_schema(
        operation_id="announcementsPublish",
        summary="Publish now, or at the given time",
        request=schemas.PublishWrite,
        responses={200: schemas.Detail, **ACTION},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        done = services.publish(
            announcement_id, body(request) if request.data else {}, user=request.user
        )
        return Response(plain(bodies.detail(done, request.user)))


class UnscheduleView(_Action):
    @extend_schema(
        operation_id="announcementsUnschedule",
        summary="Take a scheduled announcement back to draft",
        request=None,
        responses={200: schemas.Detail, **ACTION},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        done = services.unschedule(announcement_id, user=request.user)
        return Response(plain(bodies.detail(done, request.user)))


class ArchiveView(_Action):
    @extend_schema(
        operation_id="announcementsArchive",
        summary="Archive an announcement (it leaves everyone's feed)",
        request=None,
        responses={200: schemas.Detail, **ACTION},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        done = services.archive(announcement_id, user=request.user)
        return Response(plain(bodies.detail(done, request.user)))


class ReadView(_Action):
    @extend_schema(
        operation_id="announcementsMarkRead",
        summary="Record that I have read this announcement",
        request=None,
        responses={200: schemas.MyState, **READ},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        return Response(plain(services.mark_read(announcement_id, user=request.user)))


class AcknowledgeView(_Action):
    @extend_schema(
        operation_id="announcementsAcknowledge",
        summary="Acknowledge this announcement",
        request=None,
        responses={200: schemas.MyState, **ACTION},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        return Response(plain(services.acknowledge(announcement_id, user=request.user)))


def _reportable(request: Request, announcement_id: str) -> Announcement:
    found = services.get(announcement_id)
    if found is None or not policies.may_see_report(request.user, found):
        raise NotFound()
    return found


class ReportView(_Action):
    @extend_schema(
        operation_id="announcementsReport",
        summary="How many people have read and acknowledged, per department",
        responses={200: schemas.Report, **READ},
    )
    def get(self, request: Request, announcement_id: str) -> Response:
        found = _reportable(request, announcement_id)
        return Response(plain(services.report(found)))


class ReadersView(_Action):
    @extend_schema(
        operation_id="announcementsReaders",
        summary="Who has and who has not read or acknowledged",
        parameters=PAGE_DOC
        + params(("which", str, "all, read, unread, acknowledged or unacknowledged")),
        responses={200: paged("AnnouncementReaderPage", schemas.Reader), **READ},
    )
    def get(self, request: Request, announcement_id: str) -> Response:
        found = _reportable(request, announcement_id)
        args = query(request, PAGE_PARAMS | {"which"})
        which = choice_param(
            args, "which", ("all", "read", "unread", "acknowledged", "unacknowledged"), "all"
        )
        return page(request, self, services.readers(found, which), bodies.reader)


class AttachmentListView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="announcementsAttachmentsList",
        summary="Files attached to an announcement (download through /files/{id})",
        responses={200: AttachedFile.__class__(many=True), **READ},
    )
    def get(self, request: Request, announcement_id: str) -> Response:
        found = services.open_for(request.user, announcement_id)
        return Response(plain([file_body(f) for f in services.attachments(found)]))

    @extend_schema(
        operation_id="announcementsAttachmentsAdd",
        summary="Attach an uploaded file (purpose announcements.attachment)",
        request=AttachedFileLink,
        responses={201: AttachedFile, **ACTION},
    )
    def post(self, request: Request, announcement_id: str) -> Response:
        added = services.attach(announcement_id, body(request).get("file_id"), user=request.user)
        return Response(plain(file_body(added)), status=201)


class AttachmentDetailView(_View):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="announcementsAttachmentsRemove",
        summary="Remove an attachment",
        responses={204: None, **READ},
    )
    def delete(self, request: Request, announcement_id: str, file_id: str) -> Response:
        services.detach(announcement_id, file_id, user=request.user)
        return Response(status=204)


__all__: list[Any] = []
