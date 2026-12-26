"""HTTP API of Training.

Everybody signed in may browse the catalogue and ask for a training. Writes to the catalogue need
``training.catalogue.manage``; enrolment, attendance, completion and certificate files need
``training.enrolment.manage`` over the person (or being the session's trainer for attendance and
completion); the report needs ``training.report.view``. A person's records are visible to the
person, the people above them in the reporting line and HR in scope; for anyone else they do not
exist (404).
"""

import datetime as dt
from typing import Any

from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common import clock
from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    bool_param,
    choice_param,
    date_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import InvalidFilter, NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.files.interface import links_of
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
)
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.people.interface import employee as get_employee
from orgflow.modules.training import (
    access,
    bodies,
    catalogue,
    certificates,
    enrolments,
    interface,
    policies,
    reports,
    requests,
)
from orgflow.modules.training.config import (
    CATALOGUE,
    CATALOGUE_MANAGE,
    CERTIFICATES,
    ENROL,
    MODULE,
    REPORT,
    REQUESTS,
)
from orgflow.modules.training.models import (
    Certificate,
    Course,
    Enrolment,
    EnrolmentEvent,
    Session,
    TrainingRequest,
)

_Obj = inline_serializer("TrainingObject", {"id": serializers.UUIDField(required=False)})
_Write = inline_serializer("TrainingWrite", {"note": serializers.CharField(required=False)})
SCOPES = ("mine", "team", "all")
_SCOPE_DOC = params(("scope", str, "mine (default), team (people who report to me) or all (HR)"))


class _Catalogue(DeclaredAPIView):
    module = MODULE
    feature = CATALOGUE


class _Requests(DeclaredAPIView):
    module = MODULE
    feature = REQUESTS


class _Certificates(DeclaredAPIView):
    module = MODULE
    feature = CERTIFICATES


def _holds(request: Request, code: str) -> bool:
    return not resolve(request.user, code).empty


def _catalogue_manager(request: Request) -> bool:
    return _holds(request, CATALOGUE_MANAGE)


def _sees_costs(request: Request) -> bool:
    return _catalogue_manager(request) or _holds(request, ENROL)


def _need(request: Request, code: str) -> None:
    if not _holds(request, code):
        raise PermissionDenied()


def _my_enrolments(request: Request, session_ids: list[Any]) -> dict[Any, Enrolment]:
    me = access.employee_id_of(request.user)
    if me is None or not session_ids:
        return {}
    return {
        e.session_id: e
        for e in Enrolment.objects.filter(employee_id=me, session_id__in=session_ids).exclude(
            status=Enrolment.Status.CANCELLED
        )
    }


# --- courses -----------------------------------------------------------------------------------


def _course_or_404(request: Request, course_id: str) -> Course:
    found = catalogue.get_course(course_id)
    if found is None or (not found.is_active and not _sees_costs(request)):
        raise NotFound("Course not found.")
    return found


def _course_response(request: Request, found: Course) -> dict[str, Any]:
    out: dict[str, Any] = plain(bodies.course_body(found, manage=_sees_costs(request)))
    return out


class CourseListView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingCoursesList",
        summary="The course catalogue (people who cannot manage it see active courses only)",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Part of the title or provider"),
            ("active", bool, "Only active (true) or only inactive (false) courses"),
            ("delivery_mode", str, "in_person or online"),
        ),
        responses={200: paged("TrainingCoursePage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q", "active", "delivery_mode"})
        queryset = Course.objects.all()
        if not _sees_costs(request):
            queryset = queryset.filter(is_active=True)
        elif found.get("active"):
            queryset = queryset.filter(is_active=bool_param(found, "active"))
        if found.get("q"):
            from django.db.models import Q

            queryset = queryset.filter(
                Q(title__icontains=found["q"][:100]) | Q(provider__icontains=found["q"][:100])
            )
        if found.get("delivery_mode"):
            if found["delivery_mode"] not in Course.Mode.values:
                raise InvalidFilter(
                    details=[{"field": "delivery_mode", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(delivery_mode=found["delivery_mode"])
        manage = _sees_costs(request)
        return page(request, self, queryset, lambda c: plain(bodies.course_body(c, manage=manage)))

    @extend_schema(
        operation_id="trainingCoursesCreate",
        summary="Add a course to the catalogue",
        request=_Write,
        responses={
            201: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        _need(request, CATALOGUE_MANAGE)
        made = catalogue.create_course(body(request), user=request.user)
        return Response(_course_response(request, made), status=201)


class CourseDetailView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingCoursesGet",
        summary="One course",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, course_id: str) -> Response:
        return Response(_course_response(request, _course_or_404(request, course_id)))

    @extend_schema(
        operation_id="trainingCoursesUpdate",
        summary="Change a course (switch it off instead of deleting it)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, course_id: str) -> Response:
        _need(request, CATALOGUE_MANAGE)
        catalogue.update_course(course_id, body(request), user=request.user)
        return Response(_course_response(request, _course_or_404(request, course_id)))


# --- sessions ----------------------------------------------------------------------------------


def _session_or_404(request: Request, session_id: str) -> Session:
    found = catalogue.get_session(session_id)
    if found is None:
        raise NotFound("Session not found.")
    if not _sees_costs(request) and (
        found.status != Session.Status.SCHEDULED
        and not _is_trainer(request, found)
        and not _my_enrolments(request, [found.pk])
    ):
        raise NotFound("Session not found.")
    return found


def _is_trainer(request: Request, session: Session) -> bool:
    return session.trainer_id is not None and session.trainer_id == access.employee_id_of(
        request.user
    )


def _session_rows(request: Request, rows: list[Session]) -> list[dict[str, Any]]:
    mine = _my_enrolments(request, [s.pk for s in rows])
    manage = _sees_costs(request)
    return [
        plain(
            bodies.session_body(
                s, manage=manage, mine=mine.get(s.pk), trainer_view=_is_trainer(request, s)
            )
        )
        for s in rows
    ]


def _session_response(request: Request, found: Session) -> dict[str, Any]:
    return _session_rows(request, [found])[0]


def _paged_sessions(view: DeclaredAPIView, request: Request, queryset: Any) -> Response:
    from orgflow.common.pagination import PagePagination

    paginator = PagePagination()
    rows: list[Any] = list(paginator.paginate_queryset(queryset, request, view=view) or [])
    return paginator.get_paginated_response(_session_rows(request, rows))


class CourseSessionsView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingCourseSessionsList",
        summary="Sessions of a course (people who cannot manage see upcoming scheduled ones)",
        parameters=PAGE_DOC,
        responses={200: paged("TrainingCourseSessionPage", _Obj), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, course_id: str) -> Response:
        query(request, PAGE_PARAMS)
        course = _course_or_404(request, course_id)
        queryset = catalogue.sessions_qs().filter(course=course)
        if not _sees_costs(request):
            queryset = queryset.filter(status=Session.Status.SCHEDULED, starts_at__gte=clock.now())
        return _paged_sessions(self, request, queryset)

    @extend_schema(
        operation_id="trainingCourseSessionsCreate",
        summary="Schedule a session of a course",
        request=_Write,
        responses={
            201: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, course_id: str) -> Response:
        _need(request, CATALOGUE_MANAGE)
        made = catalogue.create_session(course_id, body(request), user=request.user)
        return Response(_session_response(request, catalogue.get_session(made.pk) or made), 201)


class SessionListView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingSessionsList",
        summary="Sessions (people who cannot manage see upcoming scheduled ones)",
        parameters=PAGE_DOC
        + params(
            ("course_id", str, "A course id"),
            ("status", str, "scheduled, completed or cancelled (managers)"),
            ("from", str, "Starting on or after this date"),
            ("to", str, "Starting on or before this date"),
            ("open", bool, "Only sessions I can still ask for"),
        ),
        responses={200: paged("TrainingSessionPage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"course_id", "status", "from", "to", "open"})
        queryset = catalogue.sessions_qs()
        manage = _sees_costs(request)
        if not manage:
            queryset = queryset.filter(status=Session.Status.SCHEDULED, starts_at__gte=clock.now())
        elif found.get("status"):
            if found["status"] not in Session.Status.values:
                raise InvalidFilter(
                    details=[{"field": "status", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(status=found["status"])
        course_id = uuid_param(found, "course_id")
        if course_id is not None:
            queryset = queryset.filter(course_id=course_id)
        start, end = date_param(found, "from"), date_param(found, "to")
        if start is not None:
            queryset = queryset.filter(starts_at__date__gte=start)
        if end is not None:
            queryset = queryset.filter(starts_at__date__lte=end)
        if bool_param(found, "open"):
            now = clock.now()
            from django.db.models import Q

            queryset = queryset.filter(
                Q(enrol_deadline__isnull=True) | Q(enrol_deadline__gte=now),
                status=Session.Status.SCHEDULED,
                starts_at__gt=now,
            )
        return _paged_sessions(self, request, queryset)


class SessionDetailView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingSessionsGet",
        summary="One session",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, session_id: str) -> Response:
        return Response(_session_response(request, _session_or_404(request, session_id)))

    @extend_schema(
        operation_id="trainingSessionsUpdate",
        summary="Change a scheduled session",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, session_id: str) -> Response:
        _need(request, CATALOGUE_MANAGE)
        changed = catalogue.update_session(session_id, body(request), user=request.user)
        return Response(_session_response(request, changed))


class SessionCancelView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingSessionsCancel",
        summary="Cancel a scheduled session and every enrolment in it",
        request=_Write,
        responses={
            200: _Obj,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, session_id: str) -> Response:
        _need(request, CATALOGUE_MANAGE)
        changed = catalogue.cancel_session(session_id, body(request), user=request.user)
        return Response(_session_response(request, changed))


def _everybody_in_reach(request: Request, session: Any) -> bool:
    """Completing a session closes it for everybody taking part: a holder of the enrolment right
    may do it only when every one of them is inside their scope (F13). A department-scoped HR
    user cannot close another department's session."""
    held = (
        Enrolment.objects.filter(session=session)
        .exclude(status=Enrolment.Status.CANCELLED)
        .select_related("employee")
    )
    return all(access.in_reach(request.user, row.employee) for row in held)


class SessionCompleteView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingSessionsComplete",
        summary="Mark a session that has started as completed (closes its waiting list)",
        request=None,
        responses={
            200: _Obj,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, session_id: str) -> Response:
        found = catalogue.get_session(session_id)
        if found is None:
            raise NotFound("Session not found.")
        if not (
            _catalogue_manager(request)
            or _is_trainer(request, found)
            or (_holds(request, ENROL) and _everybody_in_reach(request, found))
        ):
            raise NotFound("Session not found.")
        changed = catalogue.complete_session(session_id, user=request.user)
        return Response(_session_response(request, changed))


# --- enrolments --------------------------------------------------------------------------------


def _enrolment_queryset() -> Any:
    return Enrolment.objects.select_related(
        "session", "session__course", "employee", "employee__department"
    )


def _enrolment_rows(rows: list[Enrolment]) -> list[dict[str, Any]]:
    today = organization_today()
    positions = bodies.positions_of(rows)
    certs = {
        c.enrolment_id: c for c in Certificate.objects.filter(enrolment_id__in=[r.pk for r in rows])
    }
    return [
        plain(
            bodies.enrolment_body(r, positions=positions, certificate=certs.get(r.pk), today=today)
        )
        for r in rows
    ]


def _paged_enrolments(view: DeclaredAPIView, request: Request, queryset: Any) -> Response:
    from orgflow.common.pagination import PagePagination

    paginator = PagePagination()
    rows: list[Any] = list(paginator.paginate_queryset(queryset, request, view=view) or [])
    return paginator.get_paginated_response(_enrolment_rows(rows))


def _scoped(request: Request, queryset: Any, scope: str, prefix: str = "employee__") -> Any:
    """Narrow ``queryset`` to what ``scope`` means for this person (mine, team, all)."""
    me = access.employee_id_of(request.user)
    if scope == "mine":
        return queryset.filter(**{f"{prefix}id": me}) if me else queryset.none()
    if scope == "team":
        team = access.team_ids(request.user)
        return queryset.filter(**{f"{prefix}id__in": team}) if team else queryset.none()
    if not access.is_hr(request.user):
        raise PermissionDenied()
    return queryset.filter(access.hr_q(request.user, prefix))


class SessionEnrolmentsView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingSessionEnrolmentsList",
        summary="The roster of a session (HR in scope, or the session's trainer)",
        parameters=PAGE_DOC + params(("status", str, "enrolled, waitlisted or cancelled")),
        responses={200: paged("TrainingRosterPage", _Obj), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, session_id: str) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        session = catalogue.get_session(session_id)
        if session is None:
            raise NotFound("Session not found.")
        queryset = _enrolment_queryset().filter(session=session)
        if not _is_trainer(request, session):
            if not access.is_hr(request.user):
                raise NotFound("Session not found.")
            queryset = queryset.filter(access.hr_q(request.user))
        if found.get("status"):
            if found["status"] not in Enrolment.Status.values:
                raise InvalidFilter(
                    details=[{"field": "status", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(status=found["status"])
        else:
            queryset = queryset.exclude(status=Enrolment.Status.CANCELLED)
        return _paged_enrolments(self, request, queryset)

    @extend_schema(
        operation_id="trainingSessionEnrol",
        summary="Enrol people (employee_ids) or a department (department_id)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, session_id: str) -> Response:
        _need(request, ENROL)
        return Response(enrolments.enrol(session_id, body(request), user=request.user))


class EnrolmentListView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEnrolmentsList",
        summary="Enrolments: mine, my team's or (HR) everyone's in scope",
        parameters=PAGE_DOC
        + _SCOPE_DOC
        + params(
            ("when", str, "upcoming or history"),
            ("status", str, "enrolled, waitlisted or cancelled"),
            ("outcome", str, "completed or not_completed"),
            ("course_id", str, "A course id"),
            ("session_id", str, "A session id"),
            ("employee_id", str, "A person"),
        ),
        responses={
            200: paged("TrainingEnrolmentPage", _Obj),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(
            request,
            PAGE_PARAMS
            | {"scope", "when", "status", "outcome", "course_id", "session_id", "employee_id"},
        )
        scope = choice_param(found, "scope", SCOPES, "mine")
        queryset = _scoped(request, _enrolment_queryset(), scope)
        when = choice_param(found, "when", ("upcoming", "history", ""), "")
        if when == "upcoming":
            queryset = queryset.filter(
                status__in=[Enrolment.Status.ENROLLED, Enrolment.Status.WAITLISTED],
                session__status=Session.Status.SCHEDULED,
                session__ends_at__gte=clock.now(),
            ).order_by("session__starts_at", "id")
        elif when == "history":
            from django.db.models import Q

            queryset = queryset.filter(
                Q(session__ends_at__lt=clock.now())
                | Q(status=Enrolment.Status.CANCELLED)
                | ~Q(session__status=Session.Status.SCHEDULED)
            ).order_by("-session__starts_at", "id")
        else:
            queryset = queryset.order_by("-session__starts_at", "id")
        if found.get("status"):
            if found["status"] not in Enrolment.Status.values:
                raise InvalidFilter(
                    details=[{"field": "status", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(status=found["status"])
        elif when != "history":
            queryset = queryset.exclude(status=Enrolment.Status.CANCELLED)
        if found.get("outcome"):
            if found["outcome"] not in ("completed", "not_completed"):
                raise InvalidFilter(
                    details=[{"field": "outcome", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(outcome=found["outcome"])
        for name, column in (
            ("course_id", "session__course_id"),
            ("session_id", "session_id"),
            ("employee_id", "employee_id"),
        ):
            wanted = uuid_param(found, name)
            if wanted is not None:
                queryset = queryset.filter(**{column: wanted})
        return _paged_enrolments(self, request, queryset)


def _enrolment_or_404(request: Request, enrolment_id: str) -> Enrolment:
    found = enrolments.get_enrolment(enrolment_id)
    if found is None or not enrolments.may_open(request.user, found):
        raise NotFound("Enrolment not found.")
    return found


class EnrolmentDetailView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEnrolmentsGet",
        summary="One enrolment with its history",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, enrolment_id: str) -> Response:
        found = _enrolment_or_404(request, enrolment_id)
        events = EnrolmentEvent.objects.filter(enrolment=found).order_by("created_at", "id")
        out = bodies.enrolment_body(
            found,
            positions=bodies.positions_of([found]),
            certificate=Certificate.objects.filter(enrolment=found).first(),
            today=organization_today(),
            with_events=True,
            events=events,
        )
        return Response(plain(out))


class EnrolmentCancelView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEnrolmentsCancel",
        summary="Cancel an enrolment (the person before the session starts; HR in scope)",
        request=None,
        responses={
            200: _Obj,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, enrolment_id: str) -> Response:
        done = enrolments.cancel(enrolment_id, user=request.user)
        return Response(_enrolment_rows([done])[0])


class EnrolmentAttendanceView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEnrolmentsAttendance",
        summary="Record present, absent or excused (HR in scope or the trainer)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def put(self, request: Request, enrolment_id: str) -> Response:
        done = enrolments.record_attendance(enrolment_id, body(request), user=request.user)
        return Response(_enrolment_rows([done])[0])


class EnrolmentCompletionView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEnrolmentsCompletion",
        summary="Record completed or not completed, with an optional score and feedback",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def put(self, request: Request, enrolment_id: str) -> Response:
        done = enrolments.record_completion(enrolment_id, body(request), user=request.user)
        return Response(_enrolment_rows([done])[0])


# --- requests ----------------------------------------------------------------------------------


def _request_rows(rows: list[TrainingRequest]) -> list[dict[str, Any]]:
    return [plain(bodies.request_body(r)) for r in rows]


class RequestListView(_Requests):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingRequestsList",
        summary="Training requests: mine, my team's or (HR) everyone's in scope",
        parameters=PAGE_DOC + _SCOPE_DOC + params(("status", str, "A status")),
        responses={
            200: paged("TrainingRequestPage", _Obj),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"scope", "status"})
        scope = choice_param(found, "scope", SCOPES, "mine")
        queryset = _scoped(
            request,
            TrainingRequest.objects.select_related(
                "employee", "employee__department", "course", "session"
            ),
            scope,
        )
        if found.get("status"):
            if found["status"] not in TrainingRequest.Status.values:
                raise InvalidFilter(
                    details=[{"field": "status", "code": "INVALID", "message": "Unknown."}]
                )
            queryset = queryset.filter(status=found["status"])
        return page(request, self, queryset, lambda r: plain(bodies.request_body(r)))

    @extend_schema(
        operation_id="trainingRequestsCreate",
        summary="Ask for a training (goes to my manager for approval)",
        request=_Write,
        responses={
            201: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        made = requests.create_and_submit(body(request), user=request.user)
        return Response(plain(bodies.request_body(made)), status=201)


def _request_or_404(request: Request, request_id: str) -> TrainingRequest:
    found = requests.get_request(request_id)
    if found is None or not policies.may_view_request(request.user, found):
        raise NotFound("Training request not found.")
    return found


class RequestDetailView(_Requests):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingRequestsGet",
        summary="One training request",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, request_id: str) -> Response:
        return Response(plain(bodies.request_body(_request_or_404(request, request_id))))


class RequestCancelView(_Requests):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingRequestsCancel",
        summary="Withdraw my training request",
        request=None,
        responses={
            200: _Obj,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, request_id: str) -> Response:
        requests.cancel(request_id, user=request.user)
        return Response(plain(bodies.request_body(_request_or_404(request, request_id))))


# --- certificates ------------------------------------------------------------------------------


class CertificateListView(_Certificates):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingCertificatesList",
        summary="Certificates: mine, my team's or (HR) everyone's in scope",
        parameters=PAGE_DOC
        + _SCOPE_DOC
        + params(
            ("expiring", bool, "Only those that run out within 30 days"),
            ("status", str, "valid, expired or void"),
        ),
        responses={
            200: paged("TrainingCertificatePage", _Obj),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"scope", "expiring", "status"})
        scope = choice_param(found, "scope", SCOPES, "mine")
        queryset = _scoped(
            request,
            Certificate.objects.select_related("employee", "employee__department", "course"),
            scope,
        )
        today = organization_today()
        if bool_param(found, "expiring"):
            queryset = queryset.filter(
                status=Certificate.Status.VALID,
                expires_on__gte=today,
                expires_on__lte=today + dt.timedelta(days=30),
            ).order_by("expires_on", "id")
        if found.get("status"):
            wanted = found["status"]
            if wanted not in Certificate.Status.values:
                raise InvalidFilter(
                    details=[{"field": "status", "code": "INVALID", "message": "Unknown."}]
                )
            if wanted == "expired":
                from django.db.models import Q

                queryset = queryset.filter(
                    Q(status="expired") | Q(status="valid", expires_on__lt=today)
                )
            elif wanted == "valid":
                from django.db.models import Q

                queryset = queryset.filter(
                    Q(expires_on__isnull=True) | Q(expires_on__gte=today), status="valid"
                )
            else:
                queryset = queryset.filter(status=wanted)
        from orgflow.common.pagination import PagePagination

        paginator = PagePagination()
        rows: list[Any] = list(paginator.paginate_queryset(queryset, request, view=self) or [])
        return paginator.get_paginated_response(
            [plain(b) for b in bodies.certificate_bodies(rows, today)]
        )


class CertificateFileView(_Certificates):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingCertificateFile",
        summary="Attach the scan of a certificate (upload it with purpose training.certificate)",
        request=inline_serializer("TrainingCertificateFile", {"file_id": serializers.UUIDField()}),
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, certificate_id: str) -> Response:
        data = body(request)
        from orgflow.common import inputs

        file_id = inputs.uuid_of(data.get("file_id"), "file_id")
        found = certificates.attach_file(certificate_id, file_id, user=request.user)
        files = list(links_of(certificates.ENTITY, found.pk))
        return Response(plain(bodies.certificate_body(found, organization_today(), files)))


# --- history -----------------------------------------------------------------------------------


class EmployeeHistoryView(_Catalogue):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="trainingEmployeeHistory",
        summary="A person's training history and certificates (the person, their managers, HR)",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        query(request, set())
        person = get_employee(employee_id, include_inactive=True)
        if person is None or not access.may_see(request.user, person):
            raise NotFound("Employee not found.")
        return Response(
            plain(
                {
                    "employee": bodies.person(person),
                    "enrolments": interface.history_of(person.pk),
                    "certificates": interface.certificates_of(person.pk),
                }
            )
        )


# --- reports -----------------------------------------------------------------------------------

_REPORT_PARAMS = params(
    ("from", str, "First day (default: 1 January this year)"),
    ("to", str, "Last day (default: today)"),
    ("group", str, "employee or department"),
)


def _report(request: Request) -> dict[str, Any]:
    found = query(request, {"from", "to", "group"})
    return reports.summary(
        request.user,
        start=date_param(found, "from"),
        end=date_param(found, "to"),
        group=choice_param(found, "group", reports.GROUPS, "department"),
    )


class ReportSummaryView(_Catalogue):
    access = RequiresPermission(REPORT)

    @extend_schema(
        operation_id="trainingReportSummary",
        summary="Hours, completion rate and expiring certificates for the people in reach",
        parameters=_REPORT_PARAMS,
        responses={200: _Obj, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> Response:
        return Response(plain(_report(request)))


class ReportExportView(_Catalogue):
    access = RequiresPermission(REPORT)

    @extend_schema(
        operation_id="trainingReportExport",
        summary="The same report as a CSV file",
        parameters=_REPORT_PARAMS,
        responses={(200, "text/csv"): OpenApiTypes.STR, 400: error_response("INVALID_FILTER")},
    )
    def get(self, request: Request) -> HttpResponse:
        report = _report(request)
        response = HttpResponse(reports.to_csv(report), content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = (
            f'attachment; filename="training-{report["from"]}-{report["to"]}-{report["group"]}.csv"'
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response
