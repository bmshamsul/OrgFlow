"""Pagination shapes (api-standards.md 6)."""

from typing import Any

import pytest
from django.contrib.contenttypes.models import ContentType
from rest_framework.request import Request
from rest_framework.test import APIRequestFactory

from orgflow.common.pagination import FeedPagination, PagePagination

factory = APIRequestFactory()


def request(path: str) -> Request:
    return Request(factory.get(path))


def test_page_pagination_shape_and_limits() -> None:
    paginator = PagePagination()
    items = list(range(60))
    page = paginator.paginate_queryset(items, request("/x?page=2"))
    body = paginator.get_paginated_response(page).data
    assert body == {"count": 60, "page": 2, "page_size": 25, "results": list(range(25, 50))}
    capped = PagePagination()
    capped.paginate_queryset(items, request("/x?page_size=1000"))
    assert capped.get_paginated_response([]).data["page_size"] == 100


class _ById(FeedPagination):
    ordering = "id"


@pytest.mark.django_db
def test_feed_pagination_returns_an_opaque_cursor() -> None:
    queryset: Any = ContentType.objects.all()
    total = queryset.count()
    assert total >= 1
    paginator = _ById()
    first: list[Any] | None = paginator.paginate_queryset(queryset, request("/feed?limit=1"))
    body = paginator.get_paginated_response([c.pk for c in first or []]).data
    assert set(body) == {"next", "results"} and len(body["results"]) == 1
    if total > 1:
        assert isinstance(body["next"], str) and "/" not in body["next"]
