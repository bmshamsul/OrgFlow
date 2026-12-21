"""HTTP API of Calendar. Everyone signed in has a calendar; what they may add depends on the
rights ``calendar.event.create``, ``calendar.organization.manage`` and
``calendar.department.manage``. An event the caller cannot see is "not found"."""

import datetime as dt
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common import clock
from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
)
from orgflow.common.errors import InvalidFilter
from orgflow.common.schema import error_response
from orgflow.common.shapes import ACTION, READ, Done, PersonRef, person
from orgflow.modules.calendar import bodies, schemas, services
from orgflow.modules.calendar.models import Invitation
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView

SOURCES = ("events", "holidays", "leave", "tasks")


class _View(DeclaredAPIView):
    module = "calendar"
    feature = "calendar.events"
    access = AUTHENTICATED


def _event(request: Request, event_id: Any, status: int = 200) -> Response:
    found = services.get(request.user, event_id)
    return Response(plain(bodies.detail(request.user, found)), status=status)


class EventListView(_View):
    @extend_schema(
        operation_id="calendarEventsList",
        summary="What is on my calendar between two days",
        parameters=params(
            ("from", str, "First day, YYYY-MM-DD"),
            ("to", str, "Last day, YYYY-MM-DD (at most 62 days from the first)"),
            ("sources", str, "Comma list of events, holidays, leave, tasks (default all)"),
        ),
        responses={200: schemas.Feed, 400: error_response("VALIDATION_ERROR")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"from", "to", "sources"})
        start_day, end_day = services.check_range(
            date_param(found, "from"), date_param(found, "to")
        )
        wanted = set(filter(None, found.get("sources", "").split(","))) or set(SOURCES)
        unknown = sorted(wanted - set(SOURCES))
        if unknown:
            raise InvalidFilter(
                details=[
                    {
                        "field": "sources",
                        "code": "INVALID",
                        "message": "Unknown: " + ", ".join(unknown),
                    }
                ]
            )
        begin, finish = services.window(start_day, end_day)
        rows = (
            services.occurrences_in(services.candidates(request.user, begin, finish), begin, finish)
            if "events" in wanted
            else []
        )
        extras = services.extras(request.user, start_day, end_day, wanted)
        return Response(plain(bodies.feed(request.user, rows, extras, start_day, end_day)))

    @extend_schema(
        operation_id="calendarEventsCreate",
        summary="Add an event to my calendar, a department's or the organization's",
        request=schemas.EventWrite,
        responses={201: schemas.Event, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = services.create(request.user, body(request))
        return _event(request, made.pk, 201)


class EventDetailView(_View):
    @extend_schema(
        operation_id="calendarEventsGet",
        summary="One event",
        responses={200: schemas.Event, **READ},
    )
    def get(self, request: Request, event_id: str) -> Response:
        return _event(request, event_id)

    @extend_schema(
        operation_id="calendarEventsUpdate",
        summary="Change an event (everyone invited is told)",
        request=schemas.EventWrite,
        responses={200: schemas.Event, **ACTION},
    )
    def patch(self, request: Request, event_id: str) -> Response:
        services.update(request.user, event_id, body(request))
        return _event(request, event_id)

    @extend_schema(
        operation_id="calendarEventsDelete",
        summary="Delete an event (everyone invited is told)",
        responses={204: None, **ACTION},
    )
    def delete(self, request: Request, event_id: str) -> Response:
        services.delete(request.user, event_id)
        return Response(status=204)


class InviteView(_View):
    feature = "calendar.invitations"

    @extend_schema(
        operation_id="calendarInviteesAdd",
        summary="Invite people to an event",
        request=schemas.InviteWrite,
        responses={200: schemas.Event, **ACTION},
    )
    def post(self, request: Request, event_id: str) -> Response:
        services.invite(request.user, event_id, body(request))
        return _event(request, event_id)


class InviteeView(_View):
    feature = "calendar.invitations"

    @extend_schema(
        operation_id="calendarInviteesRemove",
        summary="Take a person off an event's invitations",
        responses={204: None, **READ},
    )
    def delete(self, request: Request, event_id: str, user_id: str) -> Response:
        services.uninvite(request.user, event_id, user_id)
        return Response(status=204)


class RespondView(_View):
    feature = "calendar.invitations"

    @extend_schema(
        operation_id="calendarRespond",
        summary="Answer my invitation, or set my own reminder",
        request=schemas.RespondWrite,
        responses={200: schemas.Event, **ACTION},
    )
    def post(self, request: Request, event_id: str) -> Response:
        services.respond(request.user, event_id, body(request))
        return _event(request, event_id)


class InvitationListView(_View):
    feature = "calendar.invitations"

    @extend_schema(
        operation_id="calendarInvitations",
        summary="My invitations to events that have not ended",
        parameters=PAGE_DOC + params(("response", str, "pending, accepted, declined or tentative")),
        responses={200: paged("CalendarInvitationPage", schemas.Invitation)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"response"})
        response = found.get("response", "")
        if response and response not in Invitation.Response.values:
            raise InvalidFilter(
                details=[{"field": "response", "code": "INVALID", "message": "Unknown answer."}]
            )
        tz = services.zone()
        return page(
            request,
            self,
            services.my_invitations(request.user, response),
            lambda i: plain(bodies.invitation_row(i, tz)),
        )


class PeopleView(_View):
    @extend_schema(
        operation_id="calendarPeople",
        summary="People I can invite",
        parameters=PAGE_DOC + params(("q", str, "Part of a name")),
        responses={200: paged("CalendarPeoplePage", PersonRef)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q"})
        return page(
            request,
            self,
            services.people(request.user, found.get("q", "")),
            lambda u: plain(person(u)),
        )


class ExportView(_View):
    @extend_schema(
        operation_id="calendarExport",
        summary="Download my calendar as an .ics file (a copy, not a subscription)",
        parameters=params(
            ("from", str, "First day (default 30 days ago)"),
            ("to", str, "Last day (default one year ahead; at most 400 days)"),
        ),
        responses={(200, "text/calendar"): OpenApiTypes.BINARY},
    )
    def get(self, request: Request) -> HttpResponse:
        found = query(request, {"from", "to"})
        today = clock.now().astimezone(services.zone()).date()
        start_day = date_param(found, "from") or today - dt.timedelta(days=30)
        end_day = date_param(found, "to") or today + dt.timedelta(days=365)
        start_day, end_day = services.check_range(start_day, end_day, limit=400)
        content = services.ics(request.user, start_day, end_day)
        response = HttpResponse(content, content_type="text/calendar; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="orgflow-calendar.ics"'
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, no-store"
        return response


__all__ = ["Done"]
