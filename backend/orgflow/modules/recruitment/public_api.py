"""The public careers routes: no sign-in, no session, no cookie.

* Only published fields are returned (never an id, never the salary range unless HR ticked
  "show salary range").
* ``apply`` is limited per address (5 applications an hour) and per opening (100 an hour), takes
  one PDF or Word file of at most 10 MB checked by content, needs the visitor's consent, drops
  a form whose hidden field is filled in, and answers a repeat from the same address exactly like
  a first application so nobody can learn who applied.
* These views read no authentication (``authentication_classes = []``), so the session CSRF check
  never applies and no cookie is set or read.
"""

from collections.abc import Mapping
from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from orgflow.common.api import params, query
from orgflow.common.errors import NotFound, PayloadTooLarge
from orgflow.common.middleware import client_ip
from orgflow.common.schema import error_response
from orgflow.modules.modules.interface import PUBLIC, DeclaredAPIView
from orgflow.modules.recruitment import public
from orgflow.modules.recruitment.config import CAREERS

NO_STORE = {"Cache-Control": "no-store"}
# A little above the file limit: the rest of the form is small.
MAX_BODY_BYTES = 11 * 1024 * 1024

_Opening = inline_serializer(
    "CareersOpening",
    {
        "slug": serializers.CharField(),
        "title": serializers.CharField(),
        "department": serializers.CharField(),
        "office": serializers.CharField(),
        "location": serializers.CharField(),
        "employment_type": serializers.CharField(),
        "closing_date": serializers.DateField(allow_null=True),
        "published_on": serializers.DateField(allow_null=True),
    },
)
_Detail = inline_serializer(
    "CareersOpeningDetail",
    {
        "organization": serializers.DictField(),
        "opening": serializers.DictField(),
    },
)
_List = inline_serializer(
    "CareersList",
    {"organization": serializers.DictField(), "results": _Opening.__class__(many=True)},
)
_Applied = inline_serializer("CareersApplied", {"message": serializers.CharField()})
_Apply = inline_serializer(
    "CareersApply",
    {
        "name": serializers.CharField(),
        "email": serializers.EmailField(),
        "phone": serializers.CharField(required=False),
        "cover_note": serializers.CharField(required=False),
        "cv": serializers.FileField(),
        "consent": serializers.CharField(),
        "website": serializers.CharField(required=False),
    },
)


class _IpThrottle(SimpleRateThrottle):
    """Counts by the client address the proxy recorded (not by a header the visitor can write)."""

    def get_cache_key(self, request: Any, view: Any) -> str | None:
        ip = client_ip(request) or "unknown"
        return f"throttle_{self.scope}_{ip}"


class ReadThrottle(_IpThrottle):
    scope = "careers_read"
    rate = "120/min"


class ApplyThrottle(_IpThrottle):
    scope = "careers_apply"
    rate = "5/hour"


class _Careers(DeclaredAPIView):
    module = "recruitment"
    feature = CAREERS
    access = PUBLIC
    authentication_classes: list[Any] = []


class OpeningsView(_Careers):
    throttle_classes = [ReadThrottle]

    @extend_schema(
        operation_id="careersOpenings",
        summary="Published openings that accept applications",
        parameters=params(("q", str, "Search")),
        responses={200: _List},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"q"})
        rows = [public.listing(o) for o in public.open_openings(found.get("q", ""))]
        return Response(
            {"organization": {"name": public.organization_name()}, "results": rows},
            headers=NO_STORE,
        )


class OpeningView(_Careers):
    throttle_classes = [ReadThrottle]

    @extend_schema(
        operation_id="careersOpening",
        summary="One published opening",
        responses={200: _Detail, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, slug: str) -> Response:
        found = public.find_published(slug)
        if found is None:
            raise NotFound("This opening is not available.")
        return Response(
            {"organization": {"name": public.organization_name()}, "opening": public.detail(found)},
            headers=NO_STORE,
        )


class ApplyView(_Careers):
    throttle_classes = [ApplyThrottle]
    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        operation_id="careersApply",
        summary="Apply for a published opening",
        request={"multipart/form-data": _Apply},
        responses={
            202: _Applied,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            413: error_response("PAYLOAD_TOO_LARGE"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request, slug: str) -> Response:
        try:
            length = int(request.META.get("CONTENT_LENGTH") or 0)
        except ValueError:
            length = 0
        if length > MAX_BODY_BYTES:
            raise PayloadTooLarge("The application is larger than the allowed size.")
        data = request.data if isinstance(request.data, Mapping) else {}
        opening = public.apply(slug, data, request.FILES)
        return Response(
            {"message": f"Thank you, we received your application for {opening.title}."},
            status=202,
            headers=NO_STORE,
        )
