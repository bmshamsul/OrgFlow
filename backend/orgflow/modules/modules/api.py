"""Module and feature configuration API (BR-10; P1-G). Toggling needs ``modules.config.manage``
(an organization-only permission, so every holder has organization scope)."""

from typing import Any

from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import query
from orgflow.common.schema import error_response
from orgflow.modules.audit.interface import Actor
from orgflow.modules.modules import reports, runtime, services
from orgflow.modules.modules.gates import AUTHENTICATED, RequiresPermission
from orgflow.modules.modules.types import ModuleManifest
from orgflow.modules.modules.views import DeclaredAPIView

MANAGE = RequiresPermission("modules.config.manage")

_Feature = inline_serializer(
    "ModuleFeature",
    {
        "key": serializers.CharField(),
        "name": serializers.CharField(),
        "enabled": serializers.BooleanField(help_text="Effective: module on and feature on."),
        "setting": serializers.BooleanField(
            help_text="The stored setting (applies while the module is on)."
        ),
        "configurable": serializers.BooleanField(),
        "default_enabled": serializers.BooleanField(),
        "requires_features": serializers.ListField(child=serializers.CharField()),
        "enable_blockers": serializers.ListField(child=serializers.CharField()),
        "disable_blockers": serializers.ListField(child=serializers.CharField()),
    },
)
_Module = inline_serializer(
    "Module",
    {
        "key": serializers.CharField(),
        "kind": serializers.ChoiceField(choices=["platform", "core", "optional"]),
        "name": serializers.CharField(),
        "description": serializers.CharField(),
        "available": serializers.BooleanField(),
        "enabled": serializers.BooleanField(),
        "configurable": serializers.BooleanField(),
        "requires": serializers.ListField(child=serializers.CharField()),
        "optional": serializers.ListField(child=serializers.CharField()),
        "enable_blockers": serializers.ListField(child=serializers.CharField()),
        "disable_blockers": serializers.ListField(child=serializers.CharField()),
        "features": _Feature.__class__(many=True),
    },
)


def module_body(m: ModuleManifest) -> dict[str, Any]:
    state = runtime.current().state
    blockers = services.module_blockers(m.key)
    features = []
    for f in m.features:
        full = f"{m.key}.{f.key}"
        fb = services.feature_blockers(full)
        features.append(
            {
                "key": full,
                "name": f.name,
                "enabled": state.is_feature_enabled(full),
                "setting": services.feature_setting(full),
                "configurable": f.configurable,
                "default_enabled": f.default_enabled,
                "requires_features": list(f.requires_features),
                "enable_blockers": fb.enable,
                "disable_blockers": fb.disable,
            }
        )
    return {
        "key": m.key,
        "kind": m.kind,
        "name": m.name,
        "description": m.description,
        "available": m.available,
        "enabled": state.is_module_enabled(m.key),
        "configurable": m.kind == "optional",
        "requires": list(m.requires),
        "optional": list(m.optional),
        "enable_blockers": blockers.enable,
        "disable_blockers": blockers.disable,
        "features": features,
    }


def _actor(request: Request) -> Actor:
    return Actor(user_id=getattr(request.user, "pk", None))


class _ModulesView(DeclaredAPIView):
    module = "modules"
    access = MANAGE


class ModuleListView(_ModulesView):
    @extend_schema(
        operation_id="modulesList",
        summary="All modules and features with state and the reasons a change is blocked",
        responses={200: inline_serializer("ModuleList", {"results": _Module.__class__(many=True)})},
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        return Response({"results": [module_body(m) for m in runtime.current().registry]})


def _module(key: str) -> ModuleManifest:
    return services.get_manifest(key)


class ModuleEnableView(_ModulesView):
    @extend_schema(
        operation_id="modulesEnable",
        summary="Enable an optional module (its hard dependencies must be on)",
        request=None,
        responses={200: _Module, 409: error_response("DEPENDENCY_VIOLATION or STATE_INVALID")},
    )
    def post(self, request: Request, key: str) -> Response:
        services.set_module(_module(key).key, True, actor=_actor(request))
        return Response(module_body(_module(key)))


class ModuleDisableView(_ModulesView):
    @extend_schema(
        operation_id="modulesDisable",
        summary="Disable an optional module (blocked while others require it); data is kept",
        request=None,
        responses={200: _Module, 409: error_response("DEPENDENCY_VIOLATION or STATE_INVALID")},
    )
    def post(self, request: Request, key: str) -> Response:
        services.set_module(_module(key).key, False, actor=_actor(request))
        return Response(module_body(_module(key)))


def _feature_module(full_key: str) -> ModuleManifest:
    services.feature_blockers(full_key)  # raises NotFound
    return runtime.current().registry.feature(full_key)[0]


class FeatureEnableView(_ModulesView):
    @extend_schema(
        operation_id="featuresEnable",
        summary="Enable a configurable feature",
        request=None,
        responses={200: _Module, 409: error_response("DEPENDENCY_VIOLATION or STATE_INVALID")},
    )
    def post(self, request: Request, key: str) -> Response:
        manifest = _feature_module(key)
        services.set_feature(key, True, actor=_actor(request))
        return Response(module_body(manifest))


class FeatureDisableView(_ModulesView):
    @extend_schema(
        operation_id="featuresDisable",
        summary="Disable a configurable feature",
        request=None,
        responses={200: _Module, 409: error_response("DEPENDENCY_VIOLATION or STATE_INVALID")},
    )
    def post(self, request: Request, key: str) -> Response:
        manifest = _feature_module(key)
        services.set_feature(key, False, actor=_actor(request))
        return Response(module_body(manifest))


_ReportDescriptor = inline_serializer(
    "ReportDescriptor",
    {
        "key": serializers.CharField(),
        "title": serializers.CharField(),
        "description": serializers.CharField(),
        "module": serializers.CharField(),
        "module_name": serializers.CharField(),
        "feature": serializers.CharField(allow_null=True),
        "permission": serializers.CharField(),
        "path": serializers.CharField(help_text="The web route that opens the report."),
        "filters": serializers.ListField(child=serializers.CharField()),
        "csv": serializers.BooleanField(),
    },
)


class ReportListView(DeclaredAPIView):
    """The Reports hub: reports of enabled modules that the caller may open (RPT-01, RPT-10)."""

    module = "modules"
    access = AUTHENTICATED

    @extend_schema(
        operation_id="reportsList",
        summary="Reports the caller may open (module and feature on, permission held in any scope)",
        responses={
            200: inline_serializer(
                "ReportList", {"results": _ReportDescriptor.__class__(many=True)}
            )
        },
    )
    def get(self, request: Request) -> Response:
        query(request, ())
        registry = runtime.current().registry
        return Response(
            {
                "results": [
                    {
                        "key": r.key,
                        "title": r.title,
                        "description": r.description,
                        "module": r.module,
                        "module_name": registry.get(r.module).name,
                        "feature": r.feature,
                        "permission": r.permission,
                        "path": r.path,
                        "filters": list(r.filters),
                        "csv": r.csv,
                    }
                    for r in reports.visible_reports(request.user)
                ]
            }
        )
