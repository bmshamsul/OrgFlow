from typing import Any

from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from orgflow.common.errors import Conflict
from orgflow.modules.modules.interface import (
    AUTHENTICATED,
    PUBLIC,
    SYSTEM,
    DeclaredAPIView,
    RequiresPermission,
)


class _Ok(DeclaredAPIView):
    def get(self, request: Request) -> Response:
        return Response({"ok": True})


class APublic(_Ok):
    module = "dummy_a"
    access = PUBLIC


class AAuthenticated(_Ok):
    module = "dummy_a"
    access = AUTHENTICATED


class APermission(_Ok):
    module = "dummy_a"
    access = RequiresPermission("dummy_a.item.view")


class ABeta(_Ok):
    module = "dummy_a"
    feature = "dummy_a.beta"
    access = RequiresPermission("dummy_a.item.view")


class BPublic(_Ok):
    module = "dummy_b"
    access = PUBLIC


class _Payload(serializers.Serializer[Any]):
    name = serializers.CharField(max_length=5)
    tags = serializers.ListField(child=serializers.IntegerField())


class Validate(DeclaredAPIView):
    module = SYSTEM
    access = PUBLIC

    def post(self, request: Request) -> Response:
        _Payload(data=request.data).is_valid(raise_exception=True)
        return Response(status=204)


class Crash(DeclaredAPIView):
    module = SYSTEM
    access = PUBLIC

    def get(self, request: Request) -> Response:
        raise RuntimeError("database password=hunter2 leaked in an exception")


class DomainConflict(DeclaredAPIView):
    module = SYSTEM
    access = PUBLIC

    def get(self, request: Request) -> Response:
        raise Conflict(
            "Already exists.", details=[{"field": "name", "code": "DUPLICATE", "message": "x"}]
        )


class Undeclared(APIView):
    def get(self, request: Request) -> Response:
        return Response({})


class UnknownModule(DeclaredAPIView):
    module = "nope"
    access = PUBLIC


class WrongPermissionOwner(DeclaredAPIView):
    module = "dummy_b"
    access = RequiresPermission("dummy_a.item.view")


class NoGate(APIView):
    module = "dummy_a"
    access = PUBLIC
    permission_classes: list[Any] = []


class AList(DeclaredAPIView):
    """List, detail, create, update, action and download shapes of one dummy_a resource."""

    module = "dummy_a"
    access = {
        "GET": RequiresPermission("dummy_a.item.view"),
        "POST": RequiresPermission("dummy_a.item.create"),
    }

    def get(self, request: Request) -> Response:
        return Response({"results": []})

    def post(self, request: Request) -> Response:
        return Response({"id": "new"}, status=201)


class ADetail(DeclaredAPIView):
    module = "dummy_a"
    access = {
        "GET": RequiresPermission("dummy_a.item.view"),
        "PATCH": RequiresPermission("dummy_a.item.create"),
    }

    def get(self, request: Request, item: str) -> Response:
        return Response({"id": item})

    def patch(self, request: Request, item: str) -> Response:
        return Response({"id": item})


class AAction(DeclaredAPIView):
    module = "dummy_a"
    access = RequiresPermission("dummy_a.item.create")

    def post(self, request: Request, item: str) -> Response:
        return Response({"id": item, "done": True})


class ADownload(DeclaredAPIView):
    module = "dummy_a"
    access = RequiresPermission("dummy_a.item.view")

    def get(self, request: Request, item: str) -> Any:
        from django.http import HttpResponse

        return HttpResponse(b"file", content_type="application/octet-stream")


class BList(DeclaredAPIView):
    """dummy_b shows dummy_a information only when dummy_a is on (soft dependency)."""

    module = "dummy_b"
    access = RequiresPermission("dummy_b.item.view")

    def get(self, request: Request) -> Response:
        from orgflow.modules.modules.interface import current

        return Response({"results": [], "with_a": current().state.is_module_enabled("dummy_a")})
