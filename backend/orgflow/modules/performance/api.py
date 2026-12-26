"""HTTP API of Performance reviews.

HR (``performance.cycle.manage``) runs cycles. Everyone else reaches a review only as its employee,
one of its reviewers, or a holder of ``performance.review.view_all`` in scope; for anyone else a
review does not exist (404). Salary increments sit under ``performance.increment.propose``.
"""

from typing import Any

from django.db.models import Q, prefetch_related_objects
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    bool_param,
    page,
    paged,
    params,
    plain,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import active_users_holding, resolve
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    DeclaredAPIView,
    RequiresPermission,
)
from orgflow.modules.performance import bodies, cycles, increments, policies, reviews
from orgflow.modules.performance.config import (
    CONDUCT,
    CYCLES,
    INCREMENTS,
    MANAGE,
    MODULE,
    PROPOSE,
    VIEW_ALL,
)
from orgflow.modules.performance.models import Review, ReviewCycle

_Obj = inline_serializer("PerformanceObject", {"id": serializers.UUIDField(required=False)})
_Write = inline_serializer("PerformanceWrite", {"note": serializers.CharField(required=False)})


class _Cycles(DeclaredAPIView):
    module = MODULE
    feature = CYCLES


class _Increments(DeclaredAPIView):
    module = MODULE
    feature = INCREMENTS


# --- cycles (HR) --------------------------------------------------------------------------------


def _cycle_or_404(cycle_id: str) -> ReviewCycle:
    found = cycles.get_cycle(cycle_id)
    if found is None:
        raise NotFound("Review cycle not found.")
    return found


def _cycle_response(cycle: ReviewCycle) -> dict[str, Any]:
    counts = cycles.progress([cycle.pk])[cycle.pk]
    out: dict[str, Any] = plain(bodies.cycle_body(cycle, counts))
    return out


class CycleListView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceCyclesList",
        summary="Review cycles",
        parameters=PAGE_DOC + params(("status", str, "draft, open or closed")),
        responses={200: paged("ReviewCyclePage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        queryset = ReviewCycle.objects.prefetch_related("competencies", "departments", "branches")
        if found.get("status"):
            queryset = queryset.filter(status=found["status"])
        counts: dict[Any, dict[str, int]] = {}

        def prepare(rows: list[ReviewCycle]) -> None:
            counts.update(cycles.progress([r.pk for r in rows]))

        return page(
            request,
            self,
            queryset,
            lambda r: plain(bodies.cycle_body(r, counts.get(r.pk))),
            prepare=prepare,
        )

    @extend_schema(
        operation_id="performanceCyclesCreate",
        summary="Create a review cycle (a draft)",
        request=_Write,
        responses={201: _Obj, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = cycles.create_cycle(body(request), user=request.user)
        return Response(_cycle_response(made), status=201)


class CycleDetailView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceCyclesGet",
        summary="One review cycle with its progress",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, cycle_id: str) -> Response:
        return Response(_cycle_response(_cycle_or_404(cycle_id)))

    @extend_schema(
        operation_id="performanceCyclesUpdate",
        summary="Change a cycle (a draft freely; an open one only its due dates)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, cycle_id: str) -> Response:
        cycles.update_cycle(cycle_id, body(request), user=request.user)
        return Response(_cycle_response(_cycle_or_404(cycle_id)))

    @extend_schema(
        operation_id="performanceCyclesDelete",
        summary="Delete a draft cycle",
        responses={204: None, 409: error_response("STATE_INVALID")},
    )
    def delete(self, request: Request, cycle_id: str) -> Response:
        cycles.delete_cycle(cycle_id, user=request.user)
        return Response(status=204)


class CycleOpenView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceCyclesOpen",
        summary="Open a cycle and create the reviews",
        request=None,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, cycle_id: str) -> Response:
        cycle, created, skipped = cycles.open_cycle(cycle_id, user=request.user)
        return Response(
            {
                "cycle": _cycle_response(_cycle_or_404(str(cycle.pk))),
                "created": created,
                "skipped": skipped,
            }
        )


class CycleCloseView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceCyclesClose",
        summary="Close a cycle",
        request=None,
        responses={200: _Obj, 409: error_response("STATE_INVALID")},
    )
    def post(self, request: Request, cycle_id: str) -> Response:
        cycles.close_cycle(cycle_id, user=request.user)
        return Response(_cycle_response(_cycle_or_404(cycle_id)))


class CycleReleaseView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceCyclesRelease",
        summary="Release every complete review of the cycle to its employee",
        request=None,
        responses={200: _Obj, 409: error_response("STATE_INVALID")},
    )
    def post(self, request: Request, cycle_id: str) -> Response:
        released = reviews.release_cycle(cycle_id, user=request.user)
        return Response({"released": released, "cycle": _cycle_response(_cycle_or_404(cycle_id))})


class ReviewerChoiceView(_Cycles):
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceReviewersList",
        summary="People who may be chosen as a reviewer without being above the employee",
        parameters=params(("review_id", str, "Only people who may review this review's employee")),
        responses={200: _Obj},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"review_id"})
        review_id = uuid_param(found, "review_id")
        review = reviews.get_review(review_id) if review_id is not None else None
        rows = [
            {"id": str(u.employee_id), "name": u.employee.full_name}
            for u in active_users_holding(CONDUCT)
            if u.employee is not None
            # With a review named, only people whose right reaches the person being reviewed.
            and (review is None or reviews.may_review(u, review))
        ]
        return Response({"results": rows})


# --- reviews ------------------------------------------------------------------------------------


def _row(request: Request, review: Review) -> dict[str, Any]:
    out: dict[str, Any] = plain(bodies.row_body(review, policies.rights(request.user, review)))
    return out


def _filtered(request: Request, queryset: Any, found: Any) -> Any:
    if found.get("status"):
        if found["status"] not in Review.Status.values:
            from orgflow.common.errors import InvalidFilter

            raise InvalidFilter(
                details=[{"field": "status", "code": "INVALID", "message": "Unknown status."}]
            )
        queryset = queryset.filter(status=found["status"])
    cycle_id = uuid_param(found, "cycle_id")
    if cycle_id is not None:
        queryset = queryset.filter(cycle_id=cycle_id)
    if bool_param(found, "needs_reviewer"):
        queryset = queryset.filter(
            manager__isnull=True,
            status__in=[Review.Status.SELF_REVIEW, Review.Status.MANAGER_REVIEW],
        )
    return queryset


_LIST_PARAMS = PAGE_DOC + params(
    ("status", str, "A review status"),
    ("cycle_id", str, "A cycle id"),
    ("needs_reviewer", bool, "Only reviews with no manager yet"),
)


class ReviewListView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = AUTHENTICATED

    @extend_schema(
        operation_id="performanceReviewsList",
        summary="Reviews I may see as HR (view all in scope, or cycle manager: status only)",
        parameters=_LIST_PARAMS,
        responses={200: paged("ReviewPage", _Obj), 403: error_response("PERMISSION_DENIED")},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status", "cycle_id", "needs_reviewer"})
        if not policies.manages(request.user) and resolve(request.user, VIEW_ALL).empty:
            raise PermissionDenied()
        queryset = _filtered(request, policies.reviews_for(request.user), found)
        me = policies.employee_id_of(request.user)
        # The person's own review belongs in "mine"; as HR they see everyone else's.
        if me is not None:
            queryset = queryset.exclude(employee_id=me)
        return page(request, self, queryset, lambda r: _row(request, r))


class MyReviewsView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = AUTHENTICATED

    @extend_schema(
        operation_id="performanceReviewsMine",
        summary="My own reviews",
        parameters=_LIST_PARAMS,
        responses={200: paged("MyReviewPage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status", "cycle_id", "needs_reviewer"})
        me = policies.employee_id_of(request.user)
        queryset = Review.objects.select_related("cycle", "employee", "manager", "signoff_by")
        queryset = _filtered(
            request, queryset.filter(employee_id=me) if me else queryset.none(), found
        )
        return page(request, self, queryset, lambda r: _row(request, r))


class AssignedReviewsView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = AUTHENTICATED

    @extend_schema(
        operation_id="performanceReviewsAssigned",
        summary="Reviews where I am the manager or the sign-off",
        parameters=_LIST_PARAMS + params(("waiting", bool, "Only those waiting for me now")),
        responses={200: paged("AssignedReviewPage", _Obj)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status", "cycle_id", "needs_reviewer", "waiting"})
        me = policies.employee_id_of(request.user)
        queryset = Review.objects.select_related("cycle", "employee", "manager", "signoff_by")
        if me is None:
            queryset = queryset.none()
        elif bool_param(found, "waiting"):
            queryset = queryset.filter(
                Q(manager_id=me, status=Review.Status.MANAGER_REVIEW)
                | Q(signoff_by_id=me, status=Review.Status.SIGNOFF),
                cycle__status=ReviewCycle.Status.OPEN,
            )
        else:
            queryset = queryset.filter(Q(manager_id=me) | Q(signoff_by_id=me))
        queryset = _filtered(request, queryset, found)
        return page(request, self, queryset, lambda r: _row(request, r))


def _review_or_404(request: Request, review_id: str) -> tuple[Review, policies.Rights]:
    found = reviews.get_review(review_id)
    if found is None:
        raise NotFound("Review not found.")
    rights = policies.rights(request.user, found)
    if not rights.involved:
        raise NotFound("Review not found.")
    return found, rights


def _detail(request: Request, review_id: str) -> dict[str, Any]:
    found, rights = _review_or_404(request, review_id)
    prefetch_related_objects([found], "submissions", "cycle__competencies")
    out: dict[str, Any] = plain(bodies.detail_body(request.user, found, rights))
    return out


class ReviewDetailView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = AUTHENTICATED

    @extend_schema(
        operation_id="performanceReviewsGet",
        summary="One review (what I may read of it)",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, review_id: str) -> Response:
        query(request, set())
        return Response(_detail(request, review_id))


class ReviewStepView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = AUTHENTICATED

    @extend_schema(
        operation_id="performanceReviewsDraft",
        summary="Save a draft of a step (self, manager, signoff or acknowledge)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def put(self, request: Request, review_id: str, step: str) -> Response:
        reviews.save_draft(review_id, step, body(request), user=request.user)
        return Response(_detail(request, review_id))

    @extend_schema(
        operation_id="performanceReviewsSubmit",
        summary="Submit a step; an empty body submits the saved draft",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, review_id: str, step: str) -> Response:
        reviews.submit(review_id, step, body(request), user=request.user)
        return Response(_detail(request, review_id))


class ReviewReviewerView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceReviewsReviewer",
        summary="Choose or replace the reviewer (manager, sign-off)",
        request=_Write,
        responses={
            200: _Obj,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, review_id: str) -> Response:
        reviews.set_reviewer(review_id, body(request), user=request.user)
        return Response(_detail(request, review_id))


class ReviewReleaseView(DeclaredAPIView):
    module = MODULE
    feature = CYCLES
    access = RequiresPermission(MANAGE)

    @extend_schema(
        operation_id="performanceReviewsRelease",
        summary="Release a complete review to the employee",
        request=None,
        responses={
            200: _Obj,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, review_id: str) -> Response:
        reviews.release(review_id, user=request.user)
        return Response(_detail(request, review_id))


# --- increments ---------------------------------------------------------------------------------


def _increments_response(review: Review) -> dict[str, Any]:
    rows = increments.proposals_of(review)
    states = increments.statuses(rows)
    out: dict[str, Any] = plain(
        {"results": [bodies.increment_body(r, states.get(str(r.salary_change_id))) for r in rows]}
    )
    return out


class ReviewIncrementsView(_Increments):
    access = RequiresPermission(PROPOSE)

    @extend_schema(
        operation_id="performanceIncrementsList",
        summary="Increment proposals made from a review",
        responses={200: _Obj, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, review_id: str) -> Response:
        found = reviews.get_review(review_id)
        if found is None or not increments.may_see(request.user, found):
            raise NotFound("Review not found.")
        return Response(_increments_response(found))

    @extend_schema(
        operation_id="performanceIncrementsPropose",
        summary="Propose a salary increment (a second person approves it in Payroll)",
        request=_Write,
        responses={
            202: _Obj,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, review_id: str) -> Response:
        increments.propose(review_id, body(request), user=request.user)
        found = reviews.get_review(review_id)
        if found is None:
            raise NotFound("Review not found.")
        return Response(_increments_response(found), status=202)
