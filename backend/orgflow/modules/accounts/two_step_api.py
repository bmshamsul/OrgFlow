"""Two-step sign-in endpoints (setup for the signed-in person, the sign-in step, Owner reset).
Credential endpoints are POST-only, ``no-store`` and throttled like the other sign-in routes."""

import uuid
from typing import Any

from drf_spectacular.utils import (
    PolymorphicProxySerializer,
    extend_schema,
    inline_serializer,
)
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common import qr
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.schema import error_response
from orgflow.modules.accounts import roles, sessions, twostep
from orgflow.modules.accounts.access import acting_user, actor
from orgflow.modules.accounts.api import (
    NO_STORE,
    _AuthView,
    _data,
    _PublicCredentialView,
    _session,
    _throttled,
    _TokenPair,
    _user,
    _UserSummary,
    finish_token_login,
    finish_web_login,
)
from orgflow.modules.accounts.authentication import enforce_csrf
from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.roles import holds_owner
from orgflow.modules.modules.interface import AUTHENTICATED

_Status = inline_serializer(
    "TwoStepStatus",
    {
        "enabled": serializers.BooleanField(),
        "enabled_at": serializers.DateTimeField(allow_null=True),
        "recovery_codes_left": serializers.IntegerField(),
        "setup_required": serializers.BooleanField(),
    },
)
_Setup = inline_serializer(
    "TwoStepSetup",
    {
        "secret": serializers.CharField(help_text="Base32 key, shown once."),
        "uri": serializers.CharField(help_text="otpauth:// address for authenticator apps."),
        "qr": inline_serializer(
            "TwoStepQr",
            {
                "size": serializers.IntegerField(help_text="Modules per side, no quiet zone."),
                "rows": serializers.ListField(
                    child=serializers.CharField(), help_text="One string of 0 and 1 per row."
                ),
            },
        ),
    },
)
_Codes = inline_serializer(
    "TwoStepRecoveryCodes",
    {"recovery_codes": serializers.ListField(child=serializers.CharField())},
)


class _SelfView(_AuthView):
    """Acts on the signed-in person's own account; usable while the setup is still pending."""

    access = AUTHENTICATED
    allowed_with_pending_password_change = False
    allowed_with_pending_two_step = True


def _body_text(request: Request, name: str) -> Any:
    return _data(request).get(name)


class TwoStepStatusView(_SelfView):
    @extend_schema(
        operation_id="twoStepStatus", summary="Two-step sign-in status", responses=_Status
    )
    def get(self, request: Request) -> Response:
        state = twostep.status(_user(request))
        return Response(
            {
                "enabled": state.enabled,
                "enabled_at": state.enabled_at,
                "recovery_codes_left": state.recovery_codes_left,
                "setup_required": state.setup_required,
            },
            headers=NO_STORE,
        )


class TwoStepStartView(_SelfView):
    @extend_schema(
        operation_id="twoStepStart",
        summary="Start the setup: a new key and its otpauth address (replaces an unfinished one)",
        request=None,
        responses={200: _Setup, 409: error_response("STATE_INVALID (already on)")},
    )
    def post(self, request: Request) -> Response:
        result = twostep.start_setup(_user(request))
        matrix = qr.encode(result.uri)
        return Response(
            {
                "secret": result.secret,
                "uri": result.uri,
                "qr": {"size": len(matrix), "rows": qr.to_rows(matrix)},
            },
            headers=NO_STORE,
        )


class TwoStepConfirmView(_SelfView):
    @extend_schema(
        operation_id="twoStepConfirm",
        summary="Check the first code, switch two-step on and return the recovery codes (once)",
        request=inline_serializer("TwoStepConfirm", {"code": serializers.CharField()}),
        responses={
            200: _Codes,
            400: error_response("VALIDATION_ERROR (wrong code)"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        try:
            codes = twostep.confirm_setup(
                _user(request), _body_text(request, "code"), channel=_session(request).kind
            )
        except twostep.TwoStepThrottled as exc:
            return _throttled(exc.wait)
        return Response({"recovery_codes": codes}, headers=NO_STORE)


class TwoStepDisableView(_SelfView):
    allowed_with_pending_two_step = False

    @extend_schema(
        operation_id="twoStepDisable",
        summary="Switch two-step off (needs the password and a code or a recovery code)",
        request=inline_serializer(
            "TwoStepDisable",
            {
                "password": serializers.CharField(),
                "code": serializers.CharField(required=False),
                "recovery_code": serializers.CharField(required=False),
            },
        ),
        responses={
            204: None,
            400: error_response("VALIDATION_ERROR (wrong password or code)"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        try:
            twostep.disable(
                _user(request),
                password=_body_text(request, "password"),
                code=_body_text(request, "code"),
                recovery_code=_body_text(request, "recovery_code"),
                channel=_session(request).kind,
            )
        except twostep.TwoStepThrottled as exc:
            return _throttled(exc.wait)
        return Response(status=204, headers=NO_STORE)


class TwoStepRecoveryCodesView(_SelfView):
    allowed_with_pending_two_step = False

    @extend_schema(
        operation_id="twoStepRecoveryCodes",
        summary="Make ten new recovery codes (the old ones stop working)",
        request=inline_serializer(
            "TwoStepRenew",
            {"password": serializers.CharField(), "code": serializers.CharField()},
        ),
        responses={
            200: _Codes,
            400: error_response("VALIDATION_ERROR (wrong password or code)"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        try:
            codes = twostep.regenerate_recovery_codes(
                _user(request),
                password=_body_text(request, "password"),
                code=_body_text(request, "code"),
                channel=_session(request).kind,
            )
        except twostep.TwoStepThrottled as exc:
            return _throttled(exc.wait)
        return Response({"recovery_codes": codes}, headers=NO_STORE)


class TwoStepVerifyView(_PublicCredentialView):
    """The second sign-in step. The challenge decides the client type, so the same route finishes
    a web session (cookie, CSRF required) or issues the mobile tokens."""

    @extend_schema(
        operation_id="twoStepVerify",
        summary="Finish a sign-in with a code or a recovery code",
        request=inline_serializer(
            "TwoStepVerify",
            {
                "challenge": serializers.CharField(),
                "code": serializers.CharField(required=False),
                "recovery_code": serializers.CharField(required=False),
            },
        ),
        responses={
            200: PolymorphicProxySerializer(
                component_name="TwoStepVerified",
                serializers=[_UserSummary, _TokenPair],
                resource_type_field_name=None,
            ),
            401: error_response("INVALID_TWO_STEP_CODE or TWO_STEP_CHALLENGE_INVALID"),
            403: error_response("CSRF_FAILED"),
            429: error_response("RATE_LIMITED"),
        },
    )
    def post(self, request: Request) -> Response:
        data = _data(request)
        try:
            if twostep.challenge_channel(data.get("challenge")) == "web":
                enforce_csrf(request)
            done = twostep.complete_challenge(
                data.get("challenge"),
                code=data.get("code"),
                recovery_code=data.get("recovery_code"),
            )
        except twostep.TwoStepThrottled as exc:
            return _throttled(exc.wait)
        if done.channel == "web":
            return finish_web_login(request, done.user)
        return finish_token_login(request, done.user, done.device_label)


class UserTwoStepResetView(_AuthView):
    """An Owner removes another person's two-step sign-in (lost phone). Nobody else can."""

    access = AUTHENTICATED
    feature = "accounts.users"

    @extend_schema(
        operation_id="usersTwoStepReset",
        summary="Owner only: remove a person's two-step sign-in; their sessions end",
        request=None,
        responses={
            204: None,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, user_id: str) -> Response:
        who = acting_user(request)
        if not holds_owner(who):
            raise PermissionDenied("Only an Owner can reset someone's two-step sign-in.")
        target = User.objects.filter(pk=user_id).first() if _is_uuid(user_id) else None
        if target is None:
            raise NotFound("User not found.")
        with roles.manageable_target(who, target, "user.two_step_reset"):
            twostep.reset(target, actor=actor(request))
            sessions.revoke_all(target, reason="two_step_reset")
        return Response(status=204, headers=NO_STORE)


def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True
