"""Failed background jobs for administrators: list and retry."""

from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import PAGE_DOC, PAGE_PARAMS, page, paged, query
from orgflow.common.schema import error_response
from orgflow.modules.audit.interface import Actor
from orgflow.modules.jobs import services
from orgflow.modules.jobs.models import Job
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission

_FailedJob = inline_serializer(
    "FailedJob",
    {
        "id": serializers.UUIDField(),
        "task": serializers.CharField(),
        "module": serializers.CharField(),
        "args": serializers.DictField(),
        "attempts": serializers.IntegerField(),
        "max_attempts": serializers.IntegerField(),
        "last_error": serializers.CharField(),
        "created_at": serializers.DateTimeField(),
        "finished_at": serializers.DateTimeField(allow_null=True),
    },
)


def job_body(job: Job) -> dict[str, Any]:
    return {
        "id": job.pk,
        "task": job.task,
        "module": job.module,
        "args": job.args,
        "attempts": job.attempts,
        "max_attempts": job.max_attempts,
        "last_error": job.last_error,
        "created_at": job.created_at,
        "finished_at": job.finished_at,
    }


class FailedJobListView(DeclaredAPIView):
    module = "jobs"
    access = RequiresPermission("jobs.failed.view")

    @extend_schema(
        operation_id="jobsFailedList",
        summary="Failed background jobs, newest first",
        parameters=PAGE_DOC,
        responses={200: paged("FailedJobPage", _FailedJob)},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        return page(request, self, services.failed_jobs(), job_body)


class FailedJobRetryView(DeclaredAPIView):
    module = "jobs"
    access = RequiresPermission("jobs.failed.retry")

    @extend_schema(
        operation_id="jobsFailedRetry",
        summary="Queue a failed job again",
        request=None,
        responses={200: _FailedJob, 404: error_response("NOT_FOUND")},
    )
    def post(self, request: Request, job_id: str) -> Response:
        job = services.retry_failed(job_id, actor=Actor(request.user.pk))
        return Response(job_body(job))
