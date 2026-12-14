"""Small helpers shared by API views: allowlisted query parameters, pagination, JSON bodies."""

import datetime as dt
import decimal
import uuid
from collections.abc import Callable, Iterable, Mapping
from typing import Any

from drf_spectacular.utils import OpenApiParameter, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from orgflow.common.errors import InvalidFilter, ValidationFailed
from orgflow.common.pagination import FeedPagination, PagePagination

PAGE_PARAMS = {"page", "page_size"}
FEED_PARAMS = {"cursor", "limit"}


def query(request: Request, allowed: Iterable[str]) -> Mapping[str, str]:
    """Return the query parameters, rejecting unknown ones (api-standards.md 7)."""
    params = request.query_params
    unknown = sorted(set(params) - set(allowed))
    if unknown:
        raise InvalidFilter(
            details=[
                {"field": n, "code": "INVALID_FILTER", "message": "Unknown query parameter."}
                for n in unknown
            ]
        )
    return {k: params.get(k, "") for k in params}


def uuid_param(params: Mapping[str, str], name: str) -> uuid.UUID | None:
    raw = params.get(name)
    if raw in (None, ""):
        return None
    try:
        return uuid.UUID(raw)
    except ValueError as exc:
        raise InvalidFilter(
            details=[{"field": name, "code": "INVALID", "message": "Must be a UUID."}]
        ) from exc


def bool_param(params: Mapping[str, str], name: str) -> bool:
    raw = params.get(name, "").lower()
    if raw in ("", "false", "0"):
        return False
    if raw in ("true", "1"):
        return True
    raise InvalidFilter(
        details=[{"field": name, "code": "INVALID", "message": "Must be true or false."}]
    )


def choice_param(params: Mapping[str, str], name: str, choices: Iterable[str], default: str) -> str:
    value = params.get(name) or default
    if value not in set(choices):
        raise InvalidFilter(
            details=[
                {"field": name, "code": "INVALID", "message": "Allowed: " + ", ".join(choices)}
            ]
        )
    return value


def date_param(params: Mapping[str, str], name: str) -> dt.date | None:
    raw = params.get(name)
    if not raw:
        return None
    try:
        return dt.date.fromisoformat(raw)
    except ValueError as exc:
        raise InvalidFilter(
            details=[{"field": name, "code": "INVALID", "message": "Use YYYY-MM-DD."}]
        ) from exc


def plain(value: Any) -> Any:
    """``value`` with every ``Decimal`` as a string, as the OpenAPI schema declares (DRF's JSON
    encoder would turn a bare ``Decimal`` into a float)."""
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value


def body(request: Request) -> Mapping[str, Any]:
    if not isinstance(request.data, Mapping):
        raise ValidationFailed("The request body must be a JSON object.")
    return request.data


def page(
    request: Request,
    view: APIView,
    queryset: Any,
    serialize: Callable[[Any], Any],
    prepare: Callable[[list[Any]], None] | None = None,
) -> Response:
    """One page of ``queryset``. ``prepare`` loads related data for the whole page in bulk (it
    receives the rows before they are serialized) so serializing a row runs no query."""
    paginator = PagePagination()
    rows: list[Any] = paginator.paginate_queryset(queryset, request, view=view) or []
    if prepare is not None:
        prepare(rows)
    return paginator.get_paginated_response([serialize(r) for r in rows])


def feed(
    request: Request, view: APIView, queryset: Any, serialize: Callable[[Any], Any], ordering: str
) -> Response:
    paginator = FeedPagination()
    paginator.ordering = ordering
    rows: list[Any] = paginator.paginate_queryset(queryset, request, view=view) or []
    return paginator.get_paginated_response([serialize(r) for r in rows])


def paged(name: str, item: Any) -> Any:
    """OpenAPI schema for a page of ``item``."""
    return inline_serializer(
        name,
        {
            "count": serializers.IntegerField(),
            "page": serializers.IntegerField(),
            "page_size": serializers.IntegerField(),
            "results": item.__class__(many=True),
        },
    )


def feed_of(name: str, item: Any) -> Any:
    return inline_serializer(
        name,
        {"next": serializers.CharField(allow_null=True), "results": item.__class__(many=True)},
    )


def params(*names: tuple[str, type, str]) -> list[OpenApiParameter]:
    return [OpenApiParameter(n, t, description=d) for n, t, d in names]


PAGE_DOC = params(("page", int, "Page number"), ("page_size", int, "Page size (max 100)"))
FEED_DOC = params(("cursor", str, "Opaque cursor"), ("limit", int, "Items (max 100)"))
