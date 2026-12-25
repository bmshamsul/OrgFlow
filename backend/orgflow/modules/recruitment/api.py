"""HTTP API of Recruitment for signed-in people. The public careers routes are in ``public_api``.

Who may do what: ``recruitment.manage`` (HR) everything; ``recruitment.position.request`` asks for
positions in the departments in reach; ``recruitment.interview`` sees only the candidates of the
person's own interviews and fills in their scorecards. Anything outside a person's reach is 404.
"""

from typing import Any

from django.db.models import Count, Q
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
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
    uuid_param,
)
from orgflow.common.errors import FeatureDisabled, NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import (
    active_users_holding,
    actor,
    resolve,
    user_labels,
)
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
    current,
)
from orgflow.modules.recruitment import (
    addon,
    bodies,
    candidates,
    config,
    interviews,
    offers,
    openings,
    pdfdocs,
    policies,
    positions,
)
from orgflow.modules.recruitment.config import (
    ADDON,
    CANDIDATES,
    CAREERS,
    INTERVIEW,
    INTERVIEWS,
    MANAGE,
    OPENINGS,
    POSITIONS,
    REQUEST,
)
from orgflow.modules.recruitment.models import (
    Candidate,
    Interview,
    JobOpening,
    PositionRequest,
)

_Obj = inline_serializer("RecruitmentObject", {"id": serializers.UUIDField(required=False)})
_Write = inline_serializer("RecruitmentWrite", {"note": serializers.CharField(required=False)})
_Settings = inline_serializer(
    "RecruitmentSettings",
    {
        "retention_months": serializers.IntegerField(),
        "stages": serializers.ListField(child=serializers.DictField()),
        "criteria": serializers.ListField(child=serializers.CharField()),
        "removed_total": serializers.IntegerField(),
    },
)


def _manage(request: Request) -> bool:
    return policies.manages(request.user)


def _require_manage(request: Request) -> None:
    if not _manage(request):
        raise PermissionDenied()


class _Positions(DeclaredAPIView):
    module = "recruitment"
    feature = POSITIONS


class _Openings(DeclaredAPIView):
    module = "recruitment"
    feature = OPENINGS


class _Careers(DeclaredAPIView):
    module = "recruitment"
    feature = CAREERS


class _Candidates(DeclaredAPIView):
    module = "recruitment"
    feature = CANDIDATES


class _Interviews(DeclaredAPIView):
    module = "recruitment"
    feature = INTERVIEWS


# --- position requests --------------------------------------------------------------------------


def _visible_positions(request: Request) -> Any:
    user = request.user
    queryset = PositionRequest.objects.select_related(
        "department", "branch", "requester"
    ).select_related("opening")
    if _manage(request):
        return queryset
    reach = resolve(user, REQUEST)
    if reach.empty:
        raise PermissionDenied()
    q = Q(requester_id=getattr(user, "employee_id", None))
    if reach.all:
        return queryset
    if reach.department_ids:
        q |= Q(department_id__in=reach.department_ids)
    if reach.branch_ids:
        q |= Q(branch_id__in=reach.branch_ids)
    return queryset.filter(q)


def _position_body(request: Request, found: PositionRequest) -> dict[str, Any]:
    mine = found.requester_id == getattr(request.user, "employee_id", None)
    return bodies.position_body(found, manage=_manage(request), mine=mine)


class PositionListView(_Positions):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="recruitmentPositionsList",
        summary="Position requests I may see",
        parameters=PAGE_DOC + params(("status", str, "A status")),
        responses={200: paged("PositionRequestPage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = _visible_positions(request)
        if found.get("status"):
            queryset = queryset.filter(status=found["status"])
        return page(request, self, queryset, lambda r: plain(_position_body(request, r)))

    @extend_schema(
        operation_id="recruitmentPositionsCreate",
        summary="Ask for a position (goes for approval)",
        request=_Write,
        responses={
            201: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def post(self, request: Request) -> Response:
        if not _manage(request) and resolve(request.user, REQUEST).empty:
            raise PermissionDenied()
        made = positions.create_and_submit(body(request), user=request.user)
        found = positions.get_request(made.pk) or made
        return Response(plain(_position_body(request, found)), status=201)


def _position_or_404(request: Request, position_id: str) -> PositionRequest:
    found = positions.get_request(position_id)
    if found is None or not policies.may_view_request(request.user, found):
        raise NotFound("Position request not found.")
    return found


class PositionDetailView(_Positions):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="recruitmentPositionsGet",
        summary="One position request",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, position_id: str) -> Response:
        return Response(plain(_position_body(request, _position_or_404(request, position_id))))


class PositionCancelView(_Positions):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="recruitmentPositionsCancel",
        summary="Withdraw my position request",
        request=None,
        responses={200: _Obj, 404: error_response("NOT_FOUND"), 409: error_response("CONFLICT")},
    )
    def post(self, request: Request, position_id: str) -> Response:
        positions.cancel(position_id, user=request.user)
        found = _position_or_404(request, position_id)
        return Response(plain(_position_body(request, found)))


# --- settings and pickers ---------------------------------------------------------------------


def _settings_body() -> dict[str, Any]:
    row = config.settings_row()
    return {
        "retention_months": row.retention_months,
        "stages": row.stages or config.DEFAULT_STAGES,
        "criteria": row.criteria or config.DEFAULT_CRITERIA,
        "removed_total": row.removed_total,
    }


class SettingsView(_Openings):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentSettingsGet",
        summary="Recruitment settings",
        responses={200: _Settings},
    )
    def get(self, request: Request) -> Response:
        return Response(_settings_body())

    @extend_schema(
        operation_id="recruitmentSettingsUpdate",
        summary="Change the stage template, the scorecard criteria and the retention",
        request=_Settings,
        responses={200: _Settings, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        from orgflow.modules.recruitment import settings_service

        settings_service.update(body(request), user=request.user)
        return Response(_settings_body())


_Addon = inline_serializer(
    "RecruitmentAddon",
    {
        "enabled": serializers.BooleanField(),
        "origins": serializers.ListField(child=serializers.CharField()),
        "key": serializers.CharField(allow_blank=True),
        "public_url": serializers.CharField(),
        "max_origins": serializers.IntegerField(),
        "script_url": serializers.CharField(),
        "embed_url": serializers.CharField(),
        "snippet": serializers.CharField(),
        "iframe_snippet": serializers.CharField(),
    },
)
_AddonWrite = inline_serializer(
    "RecruitmentAddonWrite",
    {
        "enabled": serializers.BooleanField(required=False),
        "origins": serializers.ListField(child=serializers.CharField(), required=False),
    },
)


class AddonView(_Careers):
    """The careers add-on settings. Installation-style configuration (no candidate data):
    ``recruitment.addon.manage`` is held by the Administrator, HR levels and the Owner."""

    access = RequiresPermission(ADDON)

    @extend_schema(
        operation_id="recruitmentAddonGet",
        summary="The careers website add-on: switch, allowed websites, key and snippet",
        responses={200: _Addon},
    )
    def get(self, request: Request) -> Response:
        return Response(addon.describe(request._request))

    @extend_schema(
        operation_id="recruitmentAddonUpdate",
        summary="Switch the add-on on or off and set the websites that may show it",
        request=_AddonWrite,
        responses={200: _Addon, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        addon.update(body(request), user=request.user)
        return Response(addon.describe(request._request))


class AddonRotateKeyView(_Careers):
    access = RequiresPermission(ADDON)

    @extend_schema(
        operation_id="recruitmentAddonRotateKey",
        summary="Replace the add-on key (every snippet with the old key stops working)",
        request=None,
        responses={200: _Addon},
    )
    def post(self, request: Request) -> Response:
        addon.rotate_key(user=request.user)
        return Response(addon.describe(request._request))


class InterviewerListView(_Interviews):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentInterviewers",
        summary="People who can be asked to interview",
        responses={200: _Obj.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        users = [u for u in active_users_holding(INTERVIEW) if not resolve(u, INTERVIEW).empty]
        names = user_labels({u.pk for u in users})
        rows = [{"id": u.pk, "name": names.get(u.pk, u.email)} for u in users]
        return Response(sorted(rows, key=lambda r: str(r["name"]).lower()))


# --- openings ---------------------------------------------------------------------------------


def _opening_counts(ids: list[Any]) -> dict[Any, dict[str, int]]:
    out: dict[Any, dict[str, int]] = {i: {} for i in ids}
    rows = (
        Candidate.objects.filter(opening_id__in=ids, anonymized_at__isnull=True)
        .values("opening_id", "stage__name")
        .annotate(n=Count("id"))
    )
    for row in rows:
        out[row["opening_id"]][row["stage__name"]] = row["n"]
    return out


def _opening_or_404(opening_id: str) -> JobOpening:
    found = openings.get_opening(opening_id)
    if found is None:
        raise NotFound("Opening not found.")
    return found


def _opening_response(found: JobOpening) -> dict[str, Any]:
    counts = _opening_counts([found.pk])[found.pk]
    out: dict[str, Any] = plain(bodies.opening_body(found, counts=counts))
    return out


class OpeningListView(_Openings):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOpeningsList",
        summary="Job openings",
        parameters=PAGE_DOC
        + params(("status", str, "draft, published or closed"), ("q", str, "Search")),
        responses={200: paged("JobOpeningPage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status", "q"})
        queryset = JobOpening.objects.select_related("department", "branch", "hiring_manager")
        if found.get("status"):
            choice_param(found, "status", [c for c, _ in JobOpening.Status.choices], "")
            queryset = queryset.filter(status=found["status"])
        if found.get("q"):
            queryset = queryset.filter(title__icontains=found["q"][:100])
        holder: dict[str, Any] = {}

        def prepare(rows: list[JobOpening]) -> None:
            holder["counts"] = _opening_counts([r.pk for r in rows])

        return page(
            request,
            self,
            queryset,
            lambda o: plain(bodies.opening_body(o, counts=holder["counts"][o.pk])),
            prepare,
        )

    @extend_schema(
        operation_id="recruitmentOpeningsCreate",
        summary="Make a job opening (a draft)",
        request=_Write,
        responses={201: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = openings.create_opening(body(request), user=request.user)
        return Response(_opening_response(_opening_or_404(str(made.pk))), status=201)


class OpeningDetailView(_Openings):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOpeningsGet",
        summary="One job opening",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, opening_id: str) -> Response:
        return Response(_opening_response(_opening_or_404(opening_id)))

    @extend_schema(
        operation_id="recruitmentOpeningsUpdate",
        summary="Change a job opening",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request, opening_id: str) -> Response:
        openings.update_opening(opening_id, body(request), user=request.user)
        return Response(_opening_response(_opening_or_404(opening_id)))

    @extend_schema(
        operation_id="recruitmentOpeningsDelete",
        summary="Delete a draft opening without candidates",
        responses={204: None, 409: error_response("STATE_INVALID")},
    )
    def delete(self, request: Request, opening_id: str) -> Response:
        openings.delete_draft(opening_id, user=request.user)
        return Response(status=204)


def _transition(name: str, action: str, summary: str) -> type[DeclaredAPIView]:
    class _View(_Openings):
        access = RequiresPermission(MANAGE)

        @extend_schema(
            operation_id=name,
            summary=summary,
            request=None,
            responses={
                200: _Obj,
                400: error_response("VALIDATION_ERROR"),
                404: error_response("NOT_FOUND"),
                409: error_response("STATE_INVALID"),
            },
        )
        def post(self, request: Request, opening_id: str) -> Response:
            getattr(openings, action)(opening_id, user=request.user)
            return Response(_opening_response(_opening_or_404(opening_id)))

    _View.__name__ = _View.__qualname__ = name[0].upper() + name[1:] + "View"
    return _View


OpeningPublishView = _transition("recruitmentOpeningsPublish", "publish", "Publish an opening")
OpeningUnpublishView = _transition(
    "recruitmentOpeningsUnpublish", "unpublish", "Take an opening off the careers page"
)
OpeningCloseView = _transition("recruitmentOpeningsClose", "close", "Close an opening")
OpeningReopenView = _transition("recruitmentOpeningsReopen", "reopen", "Reopen a closed opening")


class OpeningStagesView(_Openings):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOpeningsStages",
        summary="Rename, add and reorder the stages of an opening",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request, opening_id: str) -> Response:
        data = body(request)
        openings.set_stages(opening_id, data.get("stages"), user=request.user)
        return Response(_opening_response(_opening_or_404(opening_id)))


# --- candidates -------------------------------------------------------------------------------


def _candidate_for(request: Request, candidate_id: str) -> tuple[Candidate, str]:
    found = candidates.get_candidate(candidate_id)
    level = policies.candidate_level(request.user, found) if found is not None else None
    if found is None or level is None:
        raise NotFound("Candidate not found.")
    return found, level


def _full(candidate_id: Any) -> Candidate:
    found = (
        Candidate.objects.select_related("opening", "opening__department", "stage")
        .prefetch_related("history", "interviews__scorecards", "interviews__candidate__opening")
        .filter(pk=candidate_id)
        .first()
    )
    if found is None:
        raise NotFound("Candidate not found.")
    return found


def _detail(request: Request, candidate_id: Any) -> dict[str, Any]:
    found = _full(candidate_id)
    level = policies.candidate_level(request.user, found)
    if level is None:
        raise NotFound("Candidate not found.")
    out: dict[str, Any] = plain(
        bodies.candidate_body(found, level=level, detail=True, user=request.user)
    )
    return out


class CandidateListView(_Candidates):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="recruitmentCandidatesList",
        summary="Candidates I may see",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Search by name or email"),
            ("opening", str, "An opening id"),
            ("state", str, "active, rejected or hired"),
        ),
        responses={200: paged("CandidatePage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q", "opening", "state"})
        user = request.user
        if not policies.manages(user) and not policies.interviews_rights(user):
            raise PermissionDenied()
        queryset = policies.visible_candidates(user)
        opening = uuid_param(found, "opening")
        if opening:
            queryset = queryset.filter(opening_id=opening)
        term = found.get("q", "").strip()[:100]
        if term:
            match = Q(name__icontains=term)
            if policies.manages(user):
                match |= Q(email__icontains=term)
            queryset = queryset.filter(match)
        state = found.get("state")
        if state:
            choice_param(found, "state", ("active", "rejected", "hired"), "")
            kinds = {"active": ["applied", "screening", "interview", "offer", "other"]}
            if state == "active":
                queryset = queryset.filter(stage__kind__in=kinds["active"])
            else:
                queryset = queryset.filter(stage__kind=state if state == "rejected" else "hired")
        level = "manage" if policies.manages(user) else "interview"
        return page(
            request,
            self,
            queryset,
            lambda c: plain(bodies.candidate_body(c, level=level)),
        )


class OpeningCandidatesView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOpeningCandidates",
        summary="The pipeline of an opening (every candidate, newest first)",
        parameters=params(("q", str, "Search"), ("include_closed", bool, "Include rejected")),
        responses={200: _Obj.__class__(many=True)},
    )
    def get(self, request: Request, opening_id: str) -> Response:
        found = query(request, {"q", "include_closed"})
        opening = _opening_or_404(opening_id)
        queryset = candidates.candidates_of(opening.pk).filter(anonymized_at__isnull=True)
        term = found.get("q", "").strip()[:100]
        if term:
            queryset = queryset.filter(Q(name__icontains=term) | Q(email__icontains=term))
        if not bool_param(found, "include_closed"):
            queryset = queryset.exclude(stage__kind="rejected")
        rows = list(queryset.order_by("-created_at")[:500])
        return Response(
            [plain(bodies.candidate_body(c, level="manage")) for c in rows],
        )

    @extend_schema(
        operation_id="recruitmentCandidatesCreate",
        summary="Add a candidate by hand",
        request=_Write,
        responses={
            201: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, opening_id: str) -> Response:
        made = candidates.create_candidate(opening_id, body(request), user=request.user)
        return Response(_detail(request, made.pk), status=201)


class CandidateDetailView(_Candidates):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="recruitmentCandidatesGet",
        summary="One candidate",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, candidate_id: str) -> Response:
        _candidate_for(request, candidate_id)
        return Response(_detail(request, candidate_id))

    @extend_schema(
        operation_id="recruitmentCandidatesUpdate",
        summary="Correct a candidate's details",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request, candidate_id: str) -> Response:
        _require_manage(request)
        candidates.update_candidate(candidate_id, body(request), user=request.user)
        return Response(_detail(request, candidate_id))


class CandidateMoveView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentCandidatesMove",
        summary="Move a candidate to another stage",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, candidate_id: str) -> Response:
        candidates.move(candidate_id, body(request), user=request.user)
        return Response(_detail(request, candidate_id))


class CandidateCvView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentCandidatesCv",
        summary="Attach or replace the CV (a file uploaded for recruitment.cv)",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, candidate_id: str) -> Response:
        candidates.attach_cv(candidate_id, body(request).get("file_id"), user=request.user)
        return Response(_detail(request, candidate_id))


class CandidateOfferView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOfferSet",
        summary="Make or change the offer",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request, candidate_id: str) -> Response:
        offers.set_offer(candidate_id, body(request), user=request.user)
        return Response(_detail(request, candidate_id))


class CandidateOfferPdfView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOfferPdf",
        summary="The offer letter as a PDF",
        responses={200: None, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, candidate_id: str) -> Any:
        found = candidates.get_candidate(candidate_id)
        offer = getattr(found, "offer", None) if found is not None else None
        if found is None or offer is None or found.anonymized_at is not None:
            raise NotFound("Offer not found.")
        return pdfdocs.blocks.pdf_response(pdfdocs.render(found, offer), pdfdocs.filename(offer))


class CandidateHireView(_Candidates):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentCandidatesHire",
        summary="Hire: create the employee and start onboarding",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, candidate_id: str) -> Response:
        # Hiring creates an employee record: it also needs the right to do that.
        if not resolve(request.user, "people.employee.create").all:
            raise PermissionDenied()
        _, employee, created = offers.hire(candidate_id, body(request), user=request.user)
        data = _detail(request, candidate_id)
        data["employee"] = {
            "id": employee.pk,
            "name": employee.full_name,
            "code": employee.employee_code,
            "created": created,
        }
        return Response(data)


# --- interviews -------------------------------------------------------------------------------


def _interview_or_404(request: Request, interview_id: str) -> Interview:
    found = interviews.get_interview(interview_id)
    if found is None or policies.may_see_scorecards_of(request.user, found) == "none":
        raise NotFound("Interview not found.")
    return found


def _interview_response(request: Request, interview_id: Any) -> dict[str, Any]:
    found = interviews.get_interview(interview_id)
    if found is None:
        raise NotFound("Interview not found.")
    out: dict[str, Any] = plain(bodies.interview_body(found, request.user))
    return out


class CandidateInterviewsView(_Interviews):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentInterviewsCreate",
        summary="Schedule an interview",
        request=_Write,
        responses={201: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request, candidate_id: str) -> Response:
        made = interviews.schedule(candidate_id, body(request), user=request.user)
        return Response(_interview_response(request, made.pk), status=201)


class InterviewDetailView(_Interviews):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(MANAGE),
        "DELETE": RequiresPermission(MANAGE),
    }

    @extend_schema(
        operation_id="recruitmentInterviewsGet",
        summary="An interview I am on (HR: any)",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, interview_id: str) -> Response:
        _interview_or_404(request, interview_id)
        return Response(_interview_response(request, interview_id))

    @extend_schema(
        operation_id="recruitmentInterviewsUpdate",
        summary="Change an interview",
        request=_Write,
        responses={200: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request, interview_id: str) -> Response:
        interviews.update_interview(interview_id, body(request), user=request.user)
        return Response(_interview_response(request, interview_id))

    @extend_schema(
        operation_id="recruitmentInterviewsCancel",
        summary="Cancel an interview",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, interview_id: str) -> Response:
        interviews.cancel(interview_id, user=request.user)
        return Response(_interview_response(request, interview_id))


class OpeningInterviewsView(_Interviews):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="recruitmentOpeningInterviews",
        summary="The interviews of an opening, soonest first",
        responses={200: _Obj.__class__(many=True)},
    )
    def get(self, request: Request, opening_id: str) -> Response:
        opening = _opening_or_404(opening_id)
        rows = (
            Interview.objects.filter(candidate__opening=opening)
            .select_related("candidate", "candidate__opening")
            .prefetch_related("scorecards")
            .order_by("scheduled_at")[:200]
        )
        return Response([plain(bodies.interview_body(i, request.user)) for i in rows])


class MyInterviewsView(_Interviews):
    access = RequiresPermission(INTERVIEW)

    @extend_schema(
        operation_id="recruitmentInterviewsMine",
        summary="Interviews I am on",
        responses={200: _Obj.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        rows = (
            Interview.objects.filter(
                scorecards__interviewer_id=request.user.pk, status=Interview.Status.SCHEDULED
            )
            .select_related("candidate", "candidate__opening")
            .order_by("scheduled_at")[:100]
        )
        return Response([plain(bodies.interview_body(i, request.user)) for i in rows])


class ScorecardView(_Interviews):
    access = RequiresPermission(INTERVIEW)

    @extend_schema(
        operation_id="recruitmentScorecardSave",
        summary="Save or submit my scorecard",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def put(self, request: Request, interview_id: str) -> Response:
        interviews.save_scorecard(interview_id, body(request), user=request.user)
        return Response(_interview_response(request, interview_id))


__all__ = ["FeatureDisabled", "actor", "current"]
