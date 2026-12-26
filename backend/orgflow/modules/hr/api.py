"""HTTP API for HR records.

Routes under ``/hr/employees/<id>/...`` work on any employee in the caller's scope for the route's
permission (out of scope: 404). Routes under ``/hr/me/...`` are self-service: they act on the
caller's own employee record and need no HR permission, because an employee's own data is theirs
(private values and private documents included); what they may change is set per field
(``employee_can_edit``).
"""

import datetime as dt
from collections.abc import Mapping
from typing import Any, cast
from uuid import UUID

from django.db.models import Q
from drf_spectacular.utils import PolymorphicProxySerializer, extend_schema, inline_serializer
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
    query,
)
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.common.shapes import file_brief
from orgflow.modules.accounts.interface import (
    active_user_for_employee,
    actor,
    in_scope_or_404,
    scope,
    user_labels,
)
from orgflow.modules.audit.interface import record
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.hr import (
    config,
    documents,
    equipment,
    exits,
    fieldtypes,
    history,
    notes,
    onboarding,
    profile_requests,
    values,
)
from orgflow.modules.hr.models import (
    EmployeeDocument,
    EmployeeNote,
    EmploymentEvent,
    HrDocumentType,
    HrField,
    HrFieldSection,
    OnboardingChecklist,
    OnboardingTask,
    OnboardingTemplate,
)
from orgflow.modules.hr.values import Rights
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.people.interface import Employee
from orgflow.modules.people.interface import employee as find_employee

PROFILE_VIEW = "hr.profile.view"
PROFILE_UPDATE = "hr.profile.update"
PRIVATE_VIEW = "hr.private.view"
PRIVATE_UPDATE = "hr.private.update"
FIELD_MANAGE = "hr.field.manage"
DOCUMENT_VIEW = "hr.document.view"
DOCUMENT_MANAGE = "hr.document.manage"
DOCUMENT_PRIVATE = "hr.document_private.view"
EQUIPMENT_VIEW = "hr.equipment.view"
EQUIPMENT_MANAGE = "hr.equipment.manage"
HISTORY_VIEW = "hr.history.view"
HISTORY_MANAGE = "hr.history.manage"
ONBOARDING_VIEW = "hr.onboarding.view"
ONBOARDING_MANAGE = "hr.onboarding.manage"
EXIT_MANAGE = "hr.exit.manage"

_Obj = serializers.DictField()
_Objs = serializers.ListField(child=serializers.DictField())
_Ok = inline_serializer("HrOk", {"ok": serializers.BooleanField()})
_Profile = inline_serializer(
    "HrProfile",
    {
        "employee": serializers.DictField(allow_null=True),
        "sections": _Objs,
        "completeness": _Obj,
        "completion": _Obj,
        "can_edit": serializers.BooleanField(),
        "can_sign_in": serializers.BooleanField(required=False),
    },
)
_RequestItem = inline_serializer(
    "HrProfileRequestItem",
    {
        "id": serializers.UUIDField(),
        "kind": serializers.CharField(),
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "satisfied": serializers.BooleanField(),
        "satisfied_at": serializers.DateTimeField(allow_null=True),
        "field": serializers.DictField(required=False),
        "document_type": serializers.DictField(required=False),
    },
)
_ProfileRequest = inline_serializer(
    "HrProfileRequest",
    {
        "id": serializers.UUIDField(),
        "employee_id": serializers.UUIDField(),
        "status": serializers.CharField(),
        "note": serializers.CharField(),
        "requested_by": serializers.DictField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "closed_at": serializers.DateTimeField(allow_null=True),
        "items": _RequestItem.__class__(many=True),
    },
)
_ProfileRequestWrite = inline_serializer(
    "HrProfileRequestWrite",
    {
        "fields": serializers.ListField(child=serializers.CharField(), required=False),
        "document_types": serializers.ListField(child=serializers.UUIDField(), required=False),
        "note": serializers.CharField(required=False),
    },
)
_Changed = inline_serializer("HrValuesChanged", {"changed": serializers.IntegerField()})
_ProfileOrChanged = PolymorphicProxySerializer(
    "HrProfileOrChanged",
    serializers=[_Profile, _Changed],
    resource_type_field_name=None,
)
_Definitions = inline_serializer("HrDefinitions", {"sections": _Objs, "fields": _Objs})
_Field = inline_serializer(
    "HrField",
    {
        "id": serializers.UUIDField(),
        "key": serializers.CharField(),
        "label": serializers.CharField(),
        "help_text": serializers.CharField(),
        "section_id": serializers.UUIDField(),
        "field_type": serializers.CharField(),
        "options": _Objs,
        "validation": _Obj,
        "required": serializers.BooleanField(),
        "on_onboarding": serializers.BooleanField(),
        "private": serializers.BooleanField(),
        "employee_can_edit": serializers.BooleanField(),
        "is_active": serializers.BooleanField(),
        "is_system": serializers.BooleanField(),
        "order": serializers.IntegerField(),
    },
)
_FieldWrite = inline_serializer(
    "HrFieldWrite",
    {
        "key": serializers.CharField(required=False),
        "label": serializers.CharField(required=False),
        "help_text": serializers.CharField(required=False),
        "section_id": serializers.UUIDField(required=False),
        "field_type": serializers.CharField(required=False),
        "options": _Objs,
        "validation": _Obj,
        "required": serializers.BooleanField(required=False),
        "on_onboarding": serializers.BooleanField(required=False),
        "private": serializers.BooleanField(required=False),
        "employee_can_edit": serializers.BooleanField(required=False),
        "is_active": serializers.BooleanField(required=False),
    },
)
_Section = inline_serializer(
    "HrSection",
    {
        "id": serializers.UUIDField(),
        "key": serializers.CharField(),
        "name": serializers.CharField(),
        "order": serializers.IntegerField(),
        "is_active": serializers.BooleanField(),
    },
)
_SectionWrite = inline_serializer(
    "HrSectionWrite",
    {
        "name": serializers.CharField(required=False),
        "is_active": serializers.BooleanField(required=False),
    },
)
_Reorder = inline_serializer(
    "HrReorder",
    {
        "section_id": serializers.UUIDField(required=False),
        "ids": serializers.ListField(child=serializers.UUIDField()),
    },
)
_Values = inline_serializer(
    "HrValuesWrite",
    {"values": _Obj, "onboarding": serializers.BooleanField(required=False)},
)
_FieldType = inline_serializer(
    "HrFieldType",
    {
        "type": serializers.CharField(),
        "label": serializers.CharField(),
        "has_options": serializers.BooleanField(),
        "limits": serializers.ListField(child=serializers.CharField()),
    },
)
_DocType = inline_serializer(
    "HrDocumentType",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "private": serializers.BooleanField(),
        "requires_expiry": serializers.BooleanField(),
        "required": serializers.BooleanField(),
        "is_active": serializers.BooleanField(),
    },
)
_DocTypeWrite = inline_serializer(
    "HrDocumentTypeWrite",
    {
        "name": serializers.CharField(required=False),
        "private": serializers.BooleanField(required=False),
        "requires_expiry": serializers.BooleanField(required=False),
        "required": serializers.BooleanField(required=False),
        "is_active": serializers.BooleanField(required=False),
    },
)
_Document = inline_serializer(
    "HrDocument",
    {
        "id": serializers.UUIDField(),
        "employee": _Obj,
        "document_type": _Obj,
        "title": serializers.CharField(),
        "issued_on": serializers.DateField(allow_null=True),
        "expires_on": serializers.DateField(allow_null=True),
        "expired": serializers.BooleanField(),
        "file": serializers.DictField(allow_null=True),
        "created_at": serializers.DateTimeField(),
    },
)
_DocumentWrite = inline_serializer(
    "HrDocumentWrite",
    {
        "document_type_id": serializers.UUIDField(required=False),
        "title": serializers.CharField(required=False),
        "file_id": serializers.UUIDField(required=False),
        "issued_on": serializers.DateField(required=False, allow_null=True),
        "expires_on": serializers.DateField(required=False, allow_null=True),
    },
)
_Event = inline_serializer(
    "HrEmploymentEvent",
    {
        "id": serializers.UUIDField(),
        "kind": serializers.CharField(),
        "effective_date": serializers.DateField(),
        "details": _Obj,
        "created_by": serializers.DictField(allow_null=True),
        "created_at": serializers.DateTimeField(),
    },
)
_EventWrite = inline_serializer(
    "HrEmploymentEventWrite",
    {
        "kind": serializers.ChoiceField(choices=["note", "confirmation"], required=False),
        "effective_date": serializers.DateField(required=False),
        "text": serializers.CharField(required=False),
    },
)
_Template = inline_serializer(
    "HrOnboardingTemplate",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "is_default": serializers.BooleanField(),
        "tasks": _Objs,
    },
)
_TemplateWrite = inline_serializer(
    "HrOnboardingTemplateWrite",
    {
        "name": serializers.CharField(required=False),
        "is_active": serializers.BooleanField(required=False),
        "is_default": serializers.BooleanField(required=False),
        "tasks": _Objs,
    },
)
_Checklist = inline_serializer(
    "HrOnboardingChecklist",
    {
        "id": serializers.UUIDField(),
        "employee": _Obj,
        "template_name": serializers.CharField(),
        "status": serializers.CharField(),
        "started_on": serializers.DateField(),
        "progress": _Obj,
        "tasks": _Objs,
    },
)
_StartChecklist = inline_serializer("HrStartChecklist", {"template_id": serializers.UUIDField()})
_TaskWrite = inline_serializer(
    "HrOnboardingTaskWrite",
    {
        "done": serializers.BooleanField(required=False),
        "note": serializers.CharField(required=False),
        "file_id": serializers.UUIDField(required=False, allow_null=True),
        "not_needed": serializers.BooleanField(required=False),
        "reason": serializers.CharField(required=False),
    },
)
_Equipment = inline_serializer(
    "HrEquipment",
    {
        "id": serializers.UUIDField(),
        "employee_id": serializers.UUIDField(),
        "kind": serializers.CharField(),
        "make_model": serializers.CharField(),
        "serial_or_tag": serializers.CharField(),
        "issued_on": serializers.DateField(),
        "condition": serializers.CharField(),
        "note": serializers.CharField(),
        "returned_on": serializers.DateField(allow_null=True),
        "return_note": serializers.CharField(),
        "status": serializers.CharField(),
        "created_at": serializers.DateTimeField(),
    },
)
_EquipmentWrite = inline_serializer(
    "HrEquipmentWrite",
    {
        "kind": serializers.CharField(required=False),
        "make_model": serializers.CharField(required=False),
        "serial_or_tag": serializers.CharField(required=False),
        "issued_on": serializers.DateField(required=False),
        "condition": serializers.CharField(required=False),
        "note": serializers.CharField(required=False, allow_blank=True),
        "returned_on": serializers.DateField(required=False, allow_null=True),
        "return_note": serializers.CharField(required=False, allow_blank=True),
    },
)
_Task = inline_serializer(
    "HrOnboardingTask",
    {
        "id": serializers.UUIDField(),
        "checklist_id": serializers.UUIDField(),
        "employee": _Obj,
        "title": serializers.CharField(),
        "description": serializers.CharField(),
        "assignee_rule": serializers.CharField(),
        "kind": serializers.CharField(),
        "assignee": serializers.DictField(allow_null=True),
        "due_on": serializers.DateField(allow_null=True),
        "overdue": serializers.BooleanField(),
        "done_at": serializers.DateTimeField(allow_null=True),
        "done_by": serializers.DictField(allow_null=True),
        "note": serializers.CharField(),
        "document_type": serializers.DictField(allow_null=True),
        "equipment_kind": serializers.CharField(),
        "evidence": serializers.DictField(allow_null=True),
        "not_needed": serializers.DictField(allow_null=True),
    },
)


class _View(DeclaredAPIView):
    module = "hr"


class _Profiles(_View):
    feature = "hr.profiles"


class _Documents(_View):
    feature = "hr.documents"


class _History(_View):
    feature = "hr.history"


class _Onboarding(_View):
    feature = "hr.onboarding"


# --- shared helpers -----------------------------------------------------------------------------


def _own_id(request: Request) -> Any:
    return getattr(request.user, "employee_id", None)


def _employee(request: Request, code: str, employee_id: Any) -> Employee:
    """The employee if the caller's scope for ``code`` reaches them (else 404)."""
    target = find_employee(employee_id, include_inactive=True)
    in_scope_or_404(
        target is not None and scope(request, code).contains_employee(target),
        "Employee not found.",
    )
    if target is None:
        raise NotFound("Employee not found.")
    return target


def _own_employee(request: Request) -> Employee | None:
    employee_id = _own_id(request)
    return find_employee(employee_id, include_inactive=True) if employee_id else None


def _rights(request: Request, target: Employee) -> Rights:
    """The caller's rights over ``target``'s profile through HR permissions."""
    see_private = _own_id(request) == target.pk or scope(request, PRIVATE_VIEW).contains_employee(
        target
    )
    update = scope(request, PROFILE_UPDATE).contains_employee(target)
    update_private = (
        update
        and scope(request, PRIVATE_UPDATE).contains_employee(target)
        and scope(request, PRIVATE_VIEW).contains_employee(target)
    )
    return Rights(
        see_private=see_private,
        update=update,
        update_private=update_private,
        see_private_documents=_own_id(request) == target.pk
        or scope(request, DOCUMENT_PRIVATE).contains_employee(target),
    )


def _own_rights(me: Employee) -> Rights:
    """Your own profile: every field is yours to see; you may edit the fields marked for it and
    the ones HR asked you for."""
    return Rights(self_service=True, requested=profile_requests.requested_field_ids(me.pk))


def _any_rights(request: Request) -> Rights:
    """Rights for definitions: whether the caller holds the permission for anyone."""
    manage = not scope(request, FIELD_MANAGE).empty
    return Rights(
        see_private=manage
        or not scope(request, PRIVATE_VIEW).empty
        or not scope(request, PRIVATE_UPDATE).empty,
        update=not scope(request, PROFILE_UPDATE).empty,
        update_private=not scope(request, PRIVATE_UPDATE).empty
        and not scope(request, PRIVATE_VIEW).empty,
    )


def _employee_ref(e: Employee) -> dict[str, Any]:
    return {"id": e.pk, "employee_code": e.employee_code, "full_name": e.full_name}


def _values_of(request: Request) -> Mapping[str, Any]:
    data = body(request)
    unknown = sorted(set(data) - {"values", "onboarding"})
    if unknown:
        raise ValidationFailed(
            details=[config.error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    submitted = data.get("values")
    if not isinstance(submitted, Mapping):
        raise ValidationFailed(
            details=[config.error("values", "REQUIRED", "Send an object of values.")]
        )
    return submitted


def _flag(data: Mapping[str, Any], name: str) -> bool:
    found = data.get(name, False)
    if not isinstance(found, bool):
        raise ValidationFailed(details=[config.error(name, "INVALID", "Must be true or false.")])
    return found


# --- configuration: sections, fields, document types ---------------------------------------------


def section_body(s: HrFieldSection) -> dict[str, Any]:
    return {"id": s.pk, "key": s.key, "name": s.name, "order": s.order, "is_active": s.is_active}


def doctype_body(t: HrDocumentType) -> dict[str, Any]:
    return {
        "id": t.pk,
        "name": t.name,
        "private": t.private,
        "requires_expiry": t.requires_expiry,
        "required": t.required,
        "is_active": t.is_active,
    }


class FieldTypesView(_Profiles):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrFieldTypesList",
        summary="The field types an HR field can have",
        responses={200: _FieldType.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response(
            [
                {
                    "type": key,
                    "label": spec["label"],
                    "has_options": bool(spec.get("options")),
                    "limits": list(spec["limits"]),
                }
                for key, spec in fieldtypes.TYPES.items()
            ]
        )


class FieldListView(_Profiles):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(FIELD_MANAGE)}

    @extend_schema(
        operation_id="hrFieldsList",
        summary="Field definitions the caller may see (onboarding: the ones to fill)",
        parameters=params(
            ("onboarding", bool, "Only the fields to fill when adding an employee"),
            ("include_inactive", bool, "Include inactive fields and sections (managers only)"),
        ),
        responses={200: _Definitions},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"onboarding", "include_inactive"})
        manage = not scope(request, FIELD_MANAGE).empty
        return Response(
            values.definitions(
                rights=_any_rights(request),
                onboarding=bool_param(found, "onboarding"),
                include_inactive=manage and bool_param(found, "include_inactive"),
            )
        )

    @extend_schema(
        operation_id="hrFieldsCreate",
        summary="Add a field",
        request=_FieldWrite,
        responses={
            201: _Field,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = config.create_field(body(request), actor=actor(request))
        return Response(values.field_body(created), status=201)


class FieldDetailView(_Profiles):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrFieldsGet",
        summary="A field definition",
        responses={200: _Field, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, field_id: str) -> Response:
        try:
            found = HrField.objects.filter(pk=field_id).first()
        except Exception:
            found = None
        if found is None:
            raise NotFound("Field not found.")
        return Response(values.field_body(found))

    @extend_schema(
        operation_id="hrFieldsUpdate",
        summary="Change a field (options can be added, relabelled or retired)",
        request=_FieldWrite,
        responses={
            200: _Field,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, field_id: str) -> Response:
        return Response(
            values.field_body(
                config.update_field(
                    field_id,
                    body(request),
                    actor=actor(request),
                    may_unprivate=scope(request, PRIVATE_VIEW).all,
                )
            )
        )

    @extend_schema(
        operation_id="hrFieldsDelete",
        summary="Delete a field that has no values (otherwise make it inactive)",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, field_id: str) -> Response:
        config.delete_field(field_id, actor=actor(request))
        return Response(status=204)


class FieldReorderView(_Profiles):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrFieldsReorder",
        summary="Set the order of the fields of one section",
        request=_Reorder,
        responses={200: _Field.__class__(many=True), 409: error_response("CONFLICT")},
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        ordered = config.reorder_fields(
            data.get("section_id"), data.get("ids"), actor=actor(request)
        )
        return Response([values.field_body(f) for f in ordered])


class SectionListView(_Profiles):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrSectionsCreate",
        summary="Add a section",
        request=_SectionWrite,
        responses={
            201: _Section,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        return Response(
            section_body(config.create_section(body(request), actor=actor(request))), status=201
        )


class SectionDetailView(_Profiles):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrSectionsUpdate",
        summary="Rename or deactivate a section",
        request=_SectionWrite,
        responses={
            200: _Section,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, section_id: str) -> Response:
        return Response(
            section_body(config.update_section(section_id, body(request), actor=actor(request)))
        )

    @extend_schema(
        operation_id="hrSectionsDelete",
        summary="Delete an empty section",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, section_id: str) -> Response:
        config.delete_section(section_id, actor=actor(request))
        return Response(status=204)


class SectionReorderView(_Profiles):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrSectionsReorder",
        summary="Set the order of the sections",
        request=_Reorder,
        responses={200: _Section.__class__(many=True), 409: error_response("CONFLICT")},
    )
    def post(self, request: Request) -> Response:
        ordered = config.reorder_sections(body(request).get("ids"), actor=actor(request))
        return Response([section_body(s) for s in ordered])


class DocumentTypeListView(_Documents):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(FIELD_MANAGE)}

    @extend_schema(
        operation_id="hrDocumentTypesList",
        summary="Document types (inactive ones only for managers)",
        parameters=params(("include_inactive", bool, "Include inactive types (managers only)")),
        responses={200: _DocType.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"include_inactive"})
        include = bool_param(found, "include_inactive") and not scope(request, FIELD_MANAGE).empty
        queryset = HrDocumentType.objects.all()
        return Response(
            [doctype_body(t) for t in (queryset if include else queryset.filter(is_active=True))]
        )

    @extend_schema(
        operation_id="hrDocumentTypesCreate",
        summary="Add a document type",
        request=_DocTypeWrite,
        responses={
            201: _DocType,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        return Response(
            doctype_body(config.create_document_type(body(request), actor=actor(request))),
            status=201,
        )


class DocumentTypeDetailView(_Documents):
    access = RequiresPermission(FIELD_MANAGE)

    @extend_schema(
        operation_id="hrDocumentTypesUpdate",
        summary="Change a document type",
        request=_DocTypeWrite,
        responses={
            200: _DocType,
            403: error_response("PERMISSION_DENIED"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, type_id: str) -> Response:
        return Response(
            doctype_body(
                config.update_document_type(
                    type_id,
                    body(request),
                    actor=actor(request),
                    may_unprivate=scope(request, DOCUMENT_PRIVATE).all,
                )
            )
        )

    @extend_schema(
        operation_id="hrDocumentTypesDelete",
        summary="Delete a document type that was never used",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, type_id: str) -> Response:
        config.delete_document_type(type_id, actor=actor(request))
        return Response(status=204)


# --- profile values -----------------------------------------------------------------------------


class ValuesValidateView(_Profiles):
    access = RequiresPermission(PROFILE_UPDATE)

    @extend_schema(
        operation_id="hrValuesValidate",
        summary="Check the onboarding values of an employee that is about to be created",
        request=_Values,
        responses={200: _Ok, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        values.validate_values(_values_of(request), rights=_any_rights(request), user=request.user)
        return Response({"ok": True})


class EmployeeProfileView(_Profiles):
    access = RequiresPermission(PROFILE_VIEW)

    @extend_schema(
        operation_id="hrEmployeeProfileGet",
        summary="An employee's HR profile (private fields only with hr.private.view)",
        responses={200: _Profile, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, PROFILE_VIEW, employee_id)
        rights = _rights(request, target)
        if rights.see_private and _own_id(request) != target.pk:
            # The private values (national ID, bank, health...) are in this answer (F10).
            record(
                module="hr",
                action="hr_private.view",
                entity_type="hr.profile",
                entity_id=target.pk,
                actor=actor(request),
                security=True,
            )
        return Response(
            {
                **values.build_profile(target, rights),
                # False: the person has no active account, so HR fills in and uploads for them.
                "can_sign_in": active_user_for_employee(target.pk) is not None,
            }
        )


class EmployeeValuesView(_Profiles):
    access = RequiresPermission(PROFILE_UPDATE)

    @extend_schema(
        operation_id="hrEmployeeValuesUpdate",
        summary="Save a batch of profile values (all or nothing)",
        request=_Values,
        responses={
            200: _ProfileOrChanged,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def put(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, PROFILE_UPDATE, employee_id)
        rights = _rights(request, target)
        changed = values.set_values(
            target.pk,
            _values_of(request),
            rights=rights,
            user=request.user,
            onboarding=_flag(body(request), "onboarding"),
            actor=actor(request),
        )
        # Saving needs hr.profile.update, which does not include reading the profile back: send it
        # only to a caller whose hr.profile.view reaches this employee.
        if scope(request, PROFILE_VIEW).contains_employee(target):
            return Response(values.build_profile(target, rights))
        return Response({"changed": changed})


class MyProfileView(_Profiles):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyProfileGet",
        summary="Your own HR profile (private fields included: it is your data)",
        responses={200: _Profile},
    )
    def get(self, request: Request) -> Response:
        me = _own_employee(request)
        if me is None:
            return Response(
                {
                    "employee": None,
                    "sections": [],
                    "completeness": {"required": 0, "filled": 0, "missing": [], "complete": True},
                    "completion": {
                        "complete": True,
                        "missing": [],
                        "hidden": 0,
                        "filled": 0,
                        "total": 0,
                        "percent": 100,
                    },
                    "can_edit": False,
                }
            )
        return Response(values.build_profile(me, _own_rights(me)))


class MyValuesView(_Profiles):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyValuesUpdate",
        summary="Save the profile fields you may edit yourself",
        request=_Values,
        responses={200: _Profile, 400: error_response("VALIDATION_ERROR")},
    )
    def put(self, request: Request) -> Response:
        me = _own_employee(request)
        if me is None:
            raise ValidationFailed(
                details=[
                    config.error(
                        "values", "NO_EMPLOYEE", "Your account is not linked to an employee."
                    )
                ]
            )
        rights = _own_rights(me)
        values.set_values(
            me.pk,
            _values_of(request),
            rights=rights,
            user=request.user,
            actor=actor(request),
        )
        return Response(values.build_profile(me, rights))


# --- requests for fields and documents ----------------------------------------------------------


def _request_view(
    request: Request, target: Employee, found: Any, *, own: bool = False
) -> dict[str, Any]:
    return profile_requests.request_body(
        found,
        hide_private_fields=not own and not scope(request, PRIVATE_VIEW).contains_employee(target),
        hide_private_documents=not own and not _may_private_documents(request, target),
        with_definitions=own,
    )


class EmployeeRequestsView(_Profiles):
    access = {
        "GET": RequiresPermission(PROFILE_VIEW),
        "POST": RequiresPermission(PROFILE_UPDATE),
    }

    @extend_schema(
        operation_id="hrEmployeeRequestsList",
        summary="Requests for fields and documents made to an employee (newest first)",
        responses={200: _ProfileRequest.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, PROFILE_VIEW, employee_id)
        profile_requests.sync(target.pk, actor=actor(request))
        return Response(
            [
                _request_view(request, target, found)
                for found in profile_requests.requests_of(target.pk)
            ]
        )

    @extend_schema(
        operation_id="hrEmployeeRequestsCreate",
        summary="Ask the employee to fill fields and upload documents",
        request=_ProfileRequestWrite,
        responses={
            201: _ProfileRequest,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, PROFILE_UPDATE, employee_id)
        rights = _rights(request, target)
        created = profile_requests.create_request(
            target.pk,
            body(request),
            user=request.user,
            may_edit_field=rights.may_edit,
            may_use_private_documents=_may_private_documents(request, target),
            actor=actor(request),
        )
        fresh = profile_requests.requests_of(target.pk)
        shown = next(r for r in fresh if r.pk == created.pk)
        return Response(_request_view(request, target, shown), status=201)


class EmployeeRequestCancelView(_Profiles):
    access = RequiresPermission(PROFILE_UPDATE)

    @extend_schema(
        operation_id="hrEmployeeRequestsCancel",
        summary="Withdraw an open request",
        request=None,
        responses={
            200: _ProfileRequest,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, employee_id: str, request_id: str) -> Response:
        target = _employee(request, PROFILE_UPDATE, employee_id)
        cancelled = profile_requests.cancel_request(target.pk, request_id, actor=actor(request))
        shown = next(r for r in profile_requests.requests_of(target.pk) if r.pk == cancelled.pk)
        return Response(_request_view(request, target, shown))


class MyRequestsView(_Profiles):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyRequestsList",
        summary="What HR has asked you to fill in or upload (open requests)",
        responses={200: _ProfileRequest.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        me = _own_employee(request)
        if me is None:
            return Response([])
        profile_requests.sync(me.pk, actor=actor(request))
        return Response(
            [
                _request_view(request, me, found, own=True)
                for found in profile_requests.requests_of(me.pk, open_only=True)
            ]
        )


# --- documents ----------------------------------------------------------------------------------


def _may_private_documents(request: Request, target: Employee) -> bool:
    return scope(request, DOCUMENT_PRIVATE).contains_employee(target)


def _document_page(request: Request, view: Any, queryset: Any, *, with_employee: bool) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[EmployeeDocument]) -> None:
        holder["files"] = links_of_many(documents.OWNER_TYPE, [r.pk for r in rows])
        holder["today"] = history.today()

    def serialize(d: EmployeeDocument) -> dict[str, Any]:
        return document_body(d, holder["files"], with_employee=with_employee, today=holder["today"])

    return page(request, view, queryset, serialize, prepare)


def document_body(
    d: EmployeeDocument,
    files: Mapping[str, list[Any]],
    *,
    with_employee: bool = True,
    today: dt.date | None = None,
) -> dict[str, Any]:
    today = today or history.today()
    linked = files.get(str(d.pk), [])
    return {
        "id": d.pk,
        "employee": _employee_ref(d.employee) if with_employee else {"id": d.employee_id},
        "document_type": {
            "id": d.document_type_id,
            "name": d.document_type.name,
            "private": d.document_type.private,
        },
        "title": d.title,
        "issued_on": d.issued_on,
        "expires_on": d.expires_on,
        "expired": bool(d.expires_on and d.expires_on < today),
        "file": (file_brief(linked[0]) if linked else None),
        "created_at": d.created_at,
    }


class EmployeeDocumentsView(_Documents):
    access = {
        "GET": RequiresPermission(DOCUMENT_VIEW),
        "POST": RequiresPermission(DOCUMENT_MANAGE),
    }

    @extend_schema(
        operation_id="hrEmployeeDocumentsList",
        summary="An employee's documents (private types only with hr.document_private.view)",
        parameters=PAGE_DOC,
        responses={200: paged("HrDocumentPage", _Document), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        query(request, PAGE_PARAMS)
        target = _employee(request, DOCUMENT_VIEW, employee_id)
        queryset = documents.documents_of(target.pk).select_related("employee")
        if not _may_private_documents(request, target):
            queryset = queryset.filter(document_type__private=False)
        return _document_page(request, self, queryset, with_employee=False)

    @extend_schema(
        operation_id="hrEmployeeDocumentsCreate",
        summary="Add a document (upload the file first with purpose hr.document)",
        request=_DocumentWrite,
        responses={
            201: _Document,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, DOCUMENT_MANAGE, employee_id)
        created = documents.add_document(
            target.pk,
            body(request),
            user=request.user,
            may_use_private=_may_private_documents(request, target),
            actor=actor(request),
        )
        fresh = documents.get_document(created.pk)
        if fresh is None:
            raise NotFound("Document not found.")
        files = links_of_many(documents.OWNER_TYPE, [fresh.pk])
        return Response(document_body(fresh, files, with_employee=False), status=201)


class DocumentDetailView(_Documents):
    access = RequiresPermission(DOCUMENT_MANAGE)

    def _document(self, request: Request, document_id: str) -> EmployeeDocument:
        found = documents.get_document(document_id)
        in_scope_or_404(
            found is not None
            and found.is_active
            and scope(request, DOCUMENT_MANAGE).contains_employee(found.employee)
            and (
                not found.document_type.private or _may_private_documents(request, found.employee)
            ),
            "Document not found.",
        )
        if found is None:
            raise NotFound("Document not found.")
        return found

    @extend_schema(
        operation_id="hrDocumentsUpdate",
        summary="Change a document's title or dates",
        request=_DocumentWrite,
        responses={200: _Document, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, document_id: str) -> Response:
        found = self._document(request, document_id)
        documents.update_document(found.pk, body(request), actor=actor(request))
        fresh = documents.get_document(found.pk)
        if fresh is None:
            raise NotFound("Document not found.")
        return Response(
            document_body(
                fresh, links_of_many(documents.OWNER_TYPE, [fresh.pk]), with_employee=False
            )
        )

    @extend_schema(
        operation_id="hrDocumentsDelete",
        summary="Remove a document from the employee's file",
        responses={204: None, 404: error_response("NOT_FOUND")},
    )
    def delete(self, request: Request, document_id: str) -> Response:
        found = self._document(request, document_id)
        documents.remove_document(found.pk, actor=actor(request))
        return Response(status=204)


class ExpiringDocumentsView(_Documents):
    access = RequiresPermission(DOCUMENT_VIEW)

    @extend_schema(
        operation_id="hrDocumentsExpiring",
        summary="Documents that expire within N days or already expired (active employees)",
        parameters=PAGE_DOC + params(("days", int, "Days ahead, 1 to 365 (default 30)")),
        responses={200: paged("HrExpiringDocumentPage", _Document)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"days"})
        raw = found.get("days", "30")
        if not raw.isdigit() or not 1 <= int(raw) <= 365:
            raise ValidationFailed(details=[config.error("days", "INVALID", "Use 1 to 365 days.")])
        limit = history.today() + dt.timedelta(days=int(raw))
        view = scope(request, DOCUMENT_VIEW)
        queryset = (
            EmployeeDocument.objects.filter(
                is_active=True,
                expires_on__isnull=False,
                expires_on__lte=limit,
                employee__status="active",
            )
            .select_related("employee", "document_type")
            .order_by("expires_on", "id")
        )
        if not view.all:
            queryset = queryset.filter(view.employee_q("employee__"))
        private = scope(request, DOCUMENT_PRIVATE)
        if not private.all:
            queryset = queryset.filter(
                Q(document_type__private=False)
                | (Q(document_type__private=True) & private.employee_q("employee__"))
            )
        return _document_page(request, self, queryset, with_employee=True)


class MyDocumentsView(_Documents):
    access = {"GET": AUTHENTICATED, "POST": AUTHENTICATED}

    @extend_schema(
        operation_id="hrMyDocumentsList",
        summary="Your own documents",
        parameters=PAGE_DOC,
        responses={200: paged("HrMyDocumentPage", _Document)},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        employee_id = _own_id(request)
        queryset = (
            documents.documents_of(employee_id).select_related("employee")
            if employee_id
            else EmployeeDocument.objects.none()
        )
        return _document_page(request, self, queryset, with_employee=False)

    @extend_schema(
        operation_id="hrMyDocumentsCreate",
        summary="Add a document HR asked you for (upload the file first with purpose "
        "hr.request_document)",
        request=_DocumentWrite,
        responses={
            201: _Document,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def post(self, request: Request) -> Response:
        me = _own_employee(request)
        if me is None:
            raise ValidationFailed(
                details=[
                    config.error(
                        "document_type_id",
                        "NO_EMPLOYEE",
                        "Your account is not linked to an employee.",
                    )
                ]
            )
        created = documents.add_document(
            me.pk,
            body(request),
            user=request.user,
            may_use_private=True,
            actor=actor(request),
            purpose=documents.REQUEST_PURPOSE,
            requested_only=True,
        )
        fresh = documents.get_document(created.pk)
        if fresh is None:
            raise NotFound("Document not found.")
        files = links_of_many(documents.OWNER_TYPE, [fresh.pk])
        return Response(document_body(fresh, files, with_employee=False), status=201)


# --- history ------------------------------------------------------------------------------------


def _event_page(request: Request, view: Any, queryset: Any) -> Response:
    holder: dict[str, Any] = {}

    def prepare(rows: list[EmploymentEvent]) -> None:
        holder["labels"] = user_labels({r.created_by_id for r in rows if r.created_by_id})

    def serialize(e: EmploymentEvent) -> dict[str, Any]:
        return {
            "id": e.pk,
            "kind": e.kind,
            "effective_date": e.effective_date,
            "details": e.details,
            "created_by": (
                {"id": e.created_by_id, "display_name": holder["labels"].get(e.created_by_id, "")}
                if e.created_by_id
                else None
            ),
            "created_at": e.created_at,
        }

    return page(request, view, queryset, serialize, prepare)


class EmployeeHistoryView(_History):
    access = {
        "GET": RequiresPermission(HISTORY_VIEW),
        "POST": RequiresPermission(HISTORY_MANAGE),
    }

    @extend_schema(
        operation_id="hrEmployeeHistoryList",
        summary="An employee's employment history, newest first",
        parameters=PAGE_DOC,
        responses={200: paged("HrHistoryPage", _Event), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        query(request, PAGE_PARAMS)
        target = _employee(request, HISTORY_VIEW, employee_id)
        return _event_page(request, self, EmploymentEvent.objects.filter(employee_id=target.pk))

    @extend_schema(
        operation_id="hrEmployeeHistoryCreate",
        summary="Add a note or a confirmation to the history",
        request=_EventWrite,
        responses={
            201: _Event,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, HISTORY_MANAGE, employee_id)
        event = history.add_entry(target.pk, body(request), user=request.user, actor=actor(request))
        user_id = cast(UUID, request.user.pk)
        labels = user_labels([user_id])
        return Response(
            {
                "id": event.pk,
                "kind": event.kind,
                "effective_date": event.effective_date,
                "details": event.details,
                "created_by": {
                    "id": user_id,
                    "display_name": labels.get(user_id, ""),
                },
                "created_at": event.created_at,
            },
            status=201,
        )


class MyHistoryView(_History):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyHistoryList",
        summary="Your own employment history",
        parameters=PAGE_DOC,
        responses={200: paged("HrMyHistoryPage", _Event)},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        employee_id = _own_id(request)
        queryset = (
            EmploymentEvent.objects.filter(employee_id=employee_id)
            if employee_id
            else EmploymentEvent.objects.none()
        )
        return _event_page(request, self, queryset)


# --- onboarding ---------------------------------------------------------------------------------


def template_body(t: OnboardingTemplate, labels: Mapping[Any, str]) -> dict[str, Any]:
    return {
        "id": t.pk,
        "name": t.name,
        "purpose": t.purpose,
        "is_active": t.is_active,
        "is_default": t.is_default,
        "tasks": [
            {
                "title": task.title,
                "description": task.description,
                "assignee_rule": task.assignee_rule,
                "assignee_user": (
                    {
                        "id": task.assignee_user_id,
                        "display_name": labels.get(task.assignee_user_id, ""),
                    }
                    if task.assignee_user_id
                    else None
                ),
                "due_offset_days": task.due_offset_days,
                "kind": task.kind,
                "document_type": (
                    {"id": task.document_type_id, "name": task.document_type.name}
                    if task.document_type is not None
                    else None
                ),
                "equipment_kind": task.equipment_kind,
            }
            for task in t.tasks.all()
        ],
    }


def _template_labels(rows: list[OnboardingTemplate]) -> dict[Any, str]:
    return user_labels(
        {task.assignee_user_id for t in rows for task in t.tasks.all() if task.assignee_user_id}
    )


def task_body(
    task: OnboardingTask,
    labels: Mapping[Any, str],
    today: dt.date,
    evidence: Mapping[Any, Any] | None = None,
) -> dict[str, Any]:
    def person(user_id: Any) -> dict[str, Any] | None:
        return {"id": user_id, "display_name": labels.get(user_id, "")} if user_id else None

    return {
        "id": task.pk,
        "checklist_id": task.checklist_id,
        "title": task.title,
        "description": task.description,
        "assignee_rule": task.assignee_rule,
        "kind": task.kind,
        "assignee": person(task.assignee_user_id),
        "due_on": task.due_on,
        "overdue": bool(task.done_at is None and task.due_on and task.due_on < today),
        "done_at": task.done_at,
        "done_by": person(task.done_by_id),
        "note": task.note,
        "document_type": (
            {"id": task.document_type_id, "name": task.document_type.name}
            if task.document_type is not None
            else None
        ),
        "equipment_kind": task.equipment_kind,
        "evidence": (evidence or {}).get(task.pk),
        "not_needed": (
            {
                "at": task.waived_at,
                "by": person(task.waived_by_id),
                "reason": task.waive_reason,
            }
            if task.waived_at
            else None
        ),
    }


def _evidence_bodies(request: Request, tasks: list[OnboardingTask]) -> dict[Any, Any]:
    """What finished each done task, as the caller may see it: the equipment record and the
    account e-mail to anyone who sees the task, a document and an evidence file only when the
    caller could open them anyway (the record's own rules)."""
    from orgflow.modules.hr import policies

    found = onboarding.evidence_for(tasks)
    manual = [t.pk for t in tasks if t.kind == "manual" and t.done_file_id]
    files = links_of_many(onboarding.EVIDENCE_OWNER, manual) if manual else {}
    doc_ids = [v["document"].pk for v in found.values() if v.get("document") is not None]
    doc_files = links_of_many(documents.OWNER_TYPE, doc_ids) if doc_ids else {}
    out: dict[Any, Any] = {}
    for task in tasks:
        entry = found.get(task.pk)
        if task.kind == "manual" and task.done_file_id:
            linked = files.get(str(task.pk), [])
            visible = linked and policies.can_read_evidence(
                request.user, onboarding.EVIDENCE_OWNER, str(task.pk)
            )
            out[task.pk] = {"file": file_brief(linked[0]) if visible else None}
        elif entry is not None and task.kind == "equipment":
            item = entry["equipment"]
            out[task.pk] = {"equipment": equipment.body(item) if item else None}
        elif entry is not None and task.kind == "account":
            out[task.pk] = {"account_email": entry["account_email"]}
        elif entry is not None and task.kind == "document":
            doc = entry["document"]
            shown = doc is not None and policies.can_read_document(
                request.user, documents.OWNER_TYPE, str(doc.pk)
            )
            linked = doc_files.get(str(doc.pk), []) if shown else []
            out[task.pk] = {
                "document": (
                    {
                        "id": doc.pk,
                        "title": doc.title,
                        "file": file_brief(linked[0]) if linked else None,
                    }
                    if shown
                    else None
                )
            }
    return out


def checklist_body(
    c: OnboardingChecklist,
    labels: Mapping[Any, str],
    today: dt.date,
    evidence: Mapping[Any, Any] | None = None,
) -> dict[str, Any]:
    tasks = list(c.tasks.all())
    done = sum(1 for t in tasks if t.done_at)
    return {
        "id": c.pk,
        "employee": _employee_ref(c.employee),
        "template_name": c.template_name,
        "purpose": c.purpose,
        "status": c.status,
        "started_on": c.started_on,
        "progress": {"done": done, "total": len(tasks)},
        "tasks": [task_body(t, labels, today, evidence) for t in tasks],
    }


def _checklist_labels(rows: list[OnboardingChecklist]) -> dict[Any, str]:
    ids: set[Any] = set()
    for c in rows:
        for t in c.tasks.all():
            ids.update(i for i in (t.assignee_user_id, t.done_by_id, t.waived_by_id) if i)
    return user_labels(ids)


class TemplateListView(_Onboarding):
    access = {
        "GET": RequiresPermission(ONBOARDING_VIEW),
        "POST": RequiresPermission(FIELD_MANAGE),
    }

    @extend_schema(
        operation_id="hrOnboardingTemplatesList",
        summary="Onboarding templates",
        responses={200: _Template.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        purpose = request.query_params.get("purpose")
        rows = list(onboarding.templates())
        if purpose in ("onboarding", "offboarding"):
            rows = [t for t in rows if t.purpose == purpose]
        labels = _template_labels(rows)
        return Response([template_body(t, labels) for t in rows])

    @extend_schema(
        operation_id="hrOnboardingTemplatesCreate",
        summary="Add an onboarding template",
        request=_TemplateWrite,
        responses={
            201: _Template,
            400: error_response("VALIDATION_ERROR"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        created = onboarding.create_template(body(request), actor=actor(request))
        fresh = onboarding.templates().get(pk=created.pk)
        return Response(template_body(fresh, _template_labels([fresh])), status=201)


class TemplateDetailView(_Onboarding):
    access = {
        "GET": RequiresPermission(ONBOARDING_VIEW),
        "PATCH": RequiresPermission(FIELD_MANAGE),
        "DELETE": RequiresPermission(FIELD_MANAGE),
    }

    @extend_schema(
        operation_id="hrOnboardingTemplatesGet",
        summary="An onboarding template",
        responses={200: _Template, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, template_id: str) -> Response:
        try:
            found = onboarding.templates().filter(pk=template_id).first()
        except Exception:
            found = None
        if found is None:
            raise NotFound("Onboarding template not found.")
        return Response(template_body(found, _template_labels([found])))

    @extend_schema(
        operation_id="hrOnboardingTemplatesUpdate",
        summary="Change an onboarding template (tasks are replaced as a list)",
        request=_TemplateWrite,
        responses={
            200: _Template,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def patch(self, request: Request, template_id: str) -> Response:
        updated = onboarding.update_template(template_id, body(request), actor=actor(request))
        fresh = onboarding.templates().get(pk=updated.pk)
        return Response(template_body(fresh, _template_labels([fresh])))

    @extend_schema(
        operation_id="hrOnboardingTemplatesDelete",
        summary="Delete an onboarding template",
        responses={
            204: None,
            404: error_response("NOT_FOUND"),
            409: error_response("DEPENDENCY_VIOLATION"),
        },
    )
    def delete(self, request: Request, template_id: str) -> Response:
        onboarding.delete_template(template_id, actor=actor(request))
        return Response(status=204)


class EmployeeOnboardingView(_Onboarding):
    access = {
        "GET": RequiresPermission(ONBOARDING_VIEW),
        "POST": RequiresPermission(ONBOARDING_MANAGE),
    }

    @extend_schema(
        operation_id="hrEmployeeOnboardingList",
        summary="An employee's onboarding checklists",
        responses={200: _Checklist.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, ONBOARDING_VIEW, employee_id)
        # A profile task follows the profile (also a salary set meanwhile), so settle it on read.
        onboarding.sync_automatic_tasks(target.pk, actor=actor(request))
        rows = list(onboarding.checklists_of(target.pk).select_related("employee"))
        labels = _checklist_labels(rows)
        today = history.today()
        proofs = _evidence_bodies(request, [t for c in rows for t in c.tasks.all()])
        return Response([checklist_body(c, labels, today, proofs) for c in rows])

    @extend_schema(
        operation_id="hrEmployeeOnboardingStart",
        summary="Start a checklist from a template",
        request=_StartChecklist,
        responses={
            201: _Checklist,
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, ONBOARDING_MANAGE, employee_id)
        data = body(request)
        unknown = sorted(set(data) - {"template_id"})
        if unknown:
            raise ValidationFailed(
                details=[config.error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
            )
        created = onboarding.start_checklist(
            target.pk, data.get("template_id"), user=request.user, actor=actor(request)
        )
        fresh = onboarding.checklists_of(target.pk).select_related("employee").get(pk=created.pk)
        return Response(
            checklist_body(fresh, _checklist_labels([fresh]), history.today()), status=201
        )


class ChecklistCancelView(_Onboarding):
    access = RequiresPermission(ONBOARDING_MANAGE)

    @extend_schema(
        operation_id="hrOnboardingChecklistCancel",
        summary="Cancel a checklist that is in progress",
        request=None,
        responses={
            200: _Checklist,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, checklist_id: str) -> Response:
        found = onboarding.get_checklist(checklist_id)
        in_scope_or_404(
            found is not None
            and scope(request, ONBOARDING_MANAGE).contains_employee(found.employee),
            "Checklist not found.",
        )
        if found is None:
            raise NotFound("Checklist not found.")
        onboarding.cancel_checklist(found.pk, actor=actor(request))
        fresh = (
            onboarding.checklists_of(found.employee_id).select_related("employee").get(pk=found.pk)
        )
        return Response(checklist_body(fresh, _checklist_labels([fresh]), history.today()))


class TaskView(_Onboarding):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrOnboardingTaskUpdate",
        summary="Mark a task done or not done, or change its note",
        request=_TaskWrite,
        responses={
            200: _Task,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, task_id: str) -> Response:
        task = onboarding.update_task(
            task_id,
            body(request),
            user=request.user,
            manages=_manages(request, task_id),
            actor=actor(request),
        )
        labels = user_labels(
            {i for i in (task.assignee_user_id, task.done_by_id, task.waived_by_id) if i}
        )
        proofs = _evidence_bodies(request, [task])
        result = task_body(task, labels, history.today(), proofs)
        result["employee"] = _employee_ref(task.checklist.employee)
        return Response(result)


def _manages(request: Request, task_id: Any) -> bool:
    """Whether the caller manages onboarding for the task's employee (404 is left to the
    service, which also hides tasks the caller may not act on)."""
    try:
        task = (
            OnboardingTask.objects.select_related("checklist__employee").filter(pk=task_id).first()
        )
    except Exception:
        return False
    if task is None:
        return False
    return scope(request, ONBOARDING_MANAGE).contains_employee(task.checklist.employee)


class MyTasksView(_Onboarding):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyOnboardingTasks",
        summary="Onboarding tasks you have to do",
        parameters=params(("include_done", bool, "Include finished tasks")),
        responses={200: _Task.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"include_done"})
        if _own_id(request):
            onboarding.sync_automatic_tasks(_own_id(request), actor=actor(request))
        rows = onboarding.my_tasks(request.user, include_done=bool_param(found, "include_done"))
        if onboarding.settle_account_tasks(rows, actor=actor(request)):
            rows = onboarding.my_tasks(request.user, include_done=bool_param(found, "include_done"))
        labels = user_labels(
            {i for t in rows for i in (t.assignee_user_id, t.done_by_id, t.waived_by_id) if i}
        )
        today = history.today()
        out = []
        proofs = _evidence_bodies(request, rows)
        for task in rows:
            item = task_body(task, labels, today, proofs)
            item["employee"] = _employee_ref(task.checklist.employee)
            out.append(item)
        return Response(out)


# --- equipment ----------------------------------------------------------------------------------


class _EquipmentView(_View):
    feature = "hr.profiles"


class EmployeeEquipmentView(_EquipmentView):
    access = {
        "GET": RequiresPermission(EQUIPMENT_VIEW),
        "POST": RequiresPermission(EQUIPMENT_MANAGE),
    }

    @extend_schema(
        operation_id="hrEmployeeEquipmentList",
        summary="Equipment issued to an employee (issued first, then returned)",
        responses={200: _Equipment.__class__(many=True), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        query(request, set())
        target = _employee(request, EQUIPMENT_VIEW, employee_id)
        return Response([equipment.body(e) for e in equipment.equipment_of(target.pk)])

    @extend_schema(
        operation_id="hrEmployeeEquipmentCreate",
        summary="Record equipment issued to an employee",
        request=_EquipmentWrite,
        responses={
            201: _Equipment,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, EQUIPMENT_MANAGE, employee_id)
        created = equipment.add_equipment(
            target.pk, body(request), user=request.user, actor=actor(request)
        )
        return Response(equipment.body(created), status=201)


class EmployeeEquipmentDetailView(_EquipmentView):
    access = {"PATCH": RequiresPermission(EQUIPMENT_MANAGE)}

    @extend_schema(
        operation_id="hrEmployeeEquipmentUpdate",
        summary="Change an equipment record, or return it (returned_on and return_note)",
        request=_EquipmentWrite,
        responses={
            200: _Equipment,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def patch(self, request: Request, employee_id: str, equipment_id: str) -> Response:
        target = _employee(request, EQUIPMENT_MANAGE, employee_id)
        found = equipment.get_equipment(target.pk, equipment_id)
        if found is None:
            raise NotFound("Equipment not found.")
        updated = equipment.update_equipment(
            target.pk, found.pk, body(request), actor=actor(request)
        )
        return Response(equipment.body(updated))


class MyEquipmentView(_EquipmentView):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrMyEquipmentList",
        summary="Equipment issued to you",
        responses={200: _Equipment.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        query(request, set())
        employee_id = _own_id(request)
        if not employee_id:
            return Response([])
        return Response([equipment.body(e) for e in equipment.equipment_of(employee_id)])


# --- notes about employees (PO decision 2026-12-21 08:52) -----------------------------------------

_Note = inline_serializer(
    "HrEmployeeNote",
    {
        "id": serializers.UUIDField(),
        "body": serializers.CharField(),
        "visibility": serializers.ChoiceField(choices=["shared", "private"]),
        "author": _Obj,
        "created_at": serializers.DateTimeField(),
    },
)
_NoteWrite = inline_serializer(
    "HrEmployeeNoteWrite",
    {
        "body": serializers.CharField(),
        "visibility": serializers.ChoiceField(choices=["shared", "private"], required=False),
    },
)
_NoteRights = inline_serializer(
    "HrEmployeeNoteRights",
    {"can_read": serializers.BooleanField(), "can_add": serializers.BooleanField()},
)


def _note_target(request: Request, employee_id: Any) -> Employee:
    """The employee, if the caller may read and add notes about them: ``hr.note.manage`` reaches
    them, or the caller is above them in the reporting line. Never your own record. Anything else
    is a 404."""
    target = find_employee(employee_id, include_inactive=True)
    in_scope_or_404(
        target is not None
        and notes.may_use(
            request.user,
            target,
            hr_reaches=scope(request, notes.NOTE_MANAGE).contains_employee(target),
        ),
        "Employee not found.",
    )
    if target is None:
        raise NotFound("Employee not found.")
    return target


class EmployeeNotesView(_Profiles):
    # Superiors need no permission, so the gate only asks for a signed-in user; the rule above
    # decides (404 for everybody else, the Administrator included).
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrEmployeeNotesList",
        summary="Notes about an employee, newest first",
        parameters=PAGE_DOC,
        responses={200: paged("HrEmployeeNotePage", _Note), 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        query(request, PAGE_PARAMS)
        target = _note_target(request, employee_id)
        return page(
            request,
            self,
            notes.visible_notes(target.pk, request.user),
            _note_body,
        )

    @extend_schema(
        operation_id="hrEmployeeNotesCreate",
        summary="Add a note about an employee (it cannot be edited or deleted)",
        request=_NoteWrite,
        responses={
            201: _Note,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _note_target(request, employee_id)
        note = notes.add_note(target, body(request), user=request.user, actor=actor(request))
        return Response(_note_body(note), status=201)


def _note_body(n: EmployeeNote) -> dict[str, Any]:
    return {
        "id": n.pk,
        "body": n.body,
        "visibility": n.visibility,
        "author": {
            "id": n.author_id,
            "display_name": n.author_name,
            "job_title": n.author_job_title,
        },
        "created_at": n.created_at,
    }


class EmployeeNoteRightsView(_Profiles):
    access = AUTHENTICATED

    @extend_schema(
        operation_id="hrEmployeeNoteRights",
        summary="Whether you may read and add notes about this employee",
        responses={200: _NoteRights, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        target = find_employee(employee_id, include_inactive=True)
        allowed = target is not None and notes.may_use(
            request.user,
            target,
            hr_reaches=scope(request, notes.NOTE_MANAGE).contains_employee(target),
        )
        # Somebody who may open the person's page is told "no" (so the page shows no tab);
        # anyone else gets the same 404 as everywhere.
        visible = target is not None and (
            _own_id(request) == target.pk
            or scope(request, "people.employee.view").contains_employee(target)
        )
        in_scope_or_404(allowed or visible, "Employee not found.")
        return Response({"can_read": allowed, "can_add": allowed})


# --- exits and offboarding ----------------------------------------------------------------------


class _Exits(_View):
    feature = "hr.exits"


_ExitBody = inline_serializer(
    "HrExit",
    {
        "id": serializers.UUIDField(allow_null=True),
        "status": serializers.CharField(),
        "exit_type": serializers.DictField(required=False),
        "notice_given_on": serializers.DateField(allow_null=True, required=False),
        "last_working_day": serializers.DateField(required=False),
        "rehire_eligible": serializers.BooleanField(allow_null=True, required=False),
        "deactivate_account": serializers.BooleanField(required=False),
        "ended_at": serializers.DateTimeField(allow_null=True, required=False),
        "account_deactivated_at": serializers.DateTimeField(allow_null=True, required=False),
        "settlement_status": serializers.CharField(allow_null=True, required=False),
        "checklist_id": serializers.UUIDField(allow_null=True, required=False),
        "can_see_private": serializers.BooleanField(),
        "reason": serializers.CharField(required=False),
        "interview_notes": serializers.CharField(required=False),
    },
)
_ExitTypeBody = inline_serializer(
    "HrExitType",
    {
        "id": serializers.UUIDField(),
        "key": serializers.CharField(),
        "name": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "order": serializers.IntegerField(),
    },
)


def exit_type_body(t: Any) -> dict[str, Any]:
    return {"id": t.pk, "key": t.key, "name": t.name, "is_active": t.is_active, "order": t.order}


def exit_body(request: Request, found: Any) -> dict[str, Any]:
    private = _own_id(request) == found.employee_id or scope(
        request, PRIVATE_VIEW
    ).contains_employee(found.employee)
    out: dict[str, Any] = {
        "id": found.pk,
        "employee": _employee_ref(found.employee),
        "status": found.status,
        "exit_type": {"key": found.exit_type.key, "name": found.exit_type.name},
        "notice_given_on": found.notice_given_on,
        "last_working_day": found.last_working_day,
        "rehire_eligible": found.rehire_eligible,
        "deactivate_account": found.deactivate_account,
        "ended_at": found.ended_at,
        "account_deactivated_at": found.account_deactivated_at,
        "settlement_status": exits.settlement_status(found.employee_id),
        "checklist_id": found.checklist_id,
        "can_see_private": private,
    }
    if private:
        out["reason"] = found.reason
        out["interview_notes"] = found.interview_notes
    return out


class ExitTypeListView(_Exits):
    access = {
        "GET": RequiresPermission(EXIT_MANAGE),
        "POST": RequiresPermission(FIELD_MANAGE),
    }

    @extend_schema(
        operation_id="hrExitTypesList",
        summary="Exit types (resignation, termination, ...)",
        responses={200: _ExitTypeBody.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        return Response([exit_type_body(t) for t in exits.exit_types()])

    @extend_schema(
        operation_id="hrExitTypesCreate",
        summary="Add an exit type",
        request=inline_serializer("HrExitTypeWrite", {"name": serializers.CharField()}),
        responses={201: _ExitTypeBody, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        created = exits.create_exit_type(body(request), actor=actor(request))
        return Response(exit_type_body(created), status=201)


class ExitTypeDetailView(_Exits):
    access = {"PATCH": RequiresPermission(FIELD_MANAGE)}

    @extend_schema(
        operation_id="hrExitTypesUpdate",
        summary="Rename, reorder, switch off or on an exit type",
        request=inline_serializer(
            "HrExitTypePatch",
            {
                "name": serializers.CharField(required=False),
                "is_active": serializers.BooleanField(required=False),
                "order": serializers.IntegerField(required=False),
            },
        ),
        responses={200: _ExitTypeBody, 404: error_response("NOT_FOUND")},
    )
    def patch(self, request: Request, type_id: str) -> Response:
        updated = exits.update_exit_type(type_id, body(request), actor=actor(request))
        return Response(exit_type_body(updated))


_ExitWrite = inline_serializer(
    "HrExitWrite",
    {
        "exit_type": serializers.CharField(required=False),
        "notice_given_on": serializers.DateField(required=False, allow_null=True),
        "last_working_day": serializers.DateField(required=False),
        "reason": serializers.CharField(required=False, allow_blank=True),
        "rehire_eligible": serializers.BooleanField(required=False, allow_null=True),
        "interview_notes": serializers.CharField(required=False, allow_blank=True),
        "deactivate_account": serializers.BooleanField(required=False),
        "replacement_manager_id": serializers.UUIDField(required=False, allow_null=True),
        "template_id": serializers.UUIDField(required=False, allow_null=True),
    },
)


class EmployeeExitView(_Exits):
    access = {
        "GET": RequiresPermission(EXIT_MANAGE),
        "POST": RequiresPermission(EXIT_MANAGE),
        "PATCH": RequiresPermission(EXIT_MANAGE),
    }

    @extend_schema(
        operation_id="hrEmployeeExitGet",
        summary="The exit of an employee (status none when there is none)",
        responses={200: _ExitBody, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, EXIT_MANAGE, employee_id)
        found = exits.exit_of(target.pk)
        if found is None:
            # Not an error: a page asks before an exit exists (status "none").
            return Response({"id": None, "status": "none", "can_see_private": False})
        onboarding.sync_automatic_tasks(target.pk, actor=actor(request))
        return Response(exit_body(request, found))

    @extend_schema(
        operation_id="hrEmployeeExitStart",
        summary="Start an exit: the offboarding checklist, and employment ends on the last day",
        request=_ExitWrite,
        responses={
            201: _ExitBody,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, EXIT_MANAGE, employee_id)
        data = dict(body(request))
        if ({"reason", "interview_notes"} & set(data)) and not scope(
            request, PRIVATE_UPDATE
        ).contains_employee(target):
            from orgflow.common.errors import PermissionDenied

            raise PermissionDenied("Only people who may edit private HR details can record these.")
        created = exits.start_exit(target.pk, data, user=request.user, actor=actor(request))
        return Response(exit_body(request, created), status=201)

    @extend_schema(
        operation_id="hrEmployeeExitUpdate",
        summary="Change the exit (dates, type, rehire, private notes)",
        request=_ExitWrite,
        responses={
            200: _ExitBody,
            400: error_response("VALIDATION_ERROR"),
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def patch(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, EXIT_MANAGE, employee_id)
        found = exits.exit_of(target.pk)
        if found is None:
            raise NotFound("No exit is recorded for this employee.")
        updated = exits.update_exit(
            found.pk,
            body(request),
            may_edit_private=scope(request, PRIVATE_UPDATE).contains_employee(target),
            actor=actor(request),
        )
        return Response(exit_body(request, updated))


class EmployeeExitCancelView(_Exits):
    access = RequiresPermission(EXIT_MANAGE)

    @extend_schema(
        operation_id="hrEmployeeExitCancel",
        summary="Cancel an exit that has not ended employment",
        request=None,
        responses={
            200: _ExitBody,
            404: error_response("NOT_FOUND"),
            409: error_response("STATE_INVALID"),
        },
    )
    def post(self, request: Request, employee_id: str) -> Response:
        target = _employee(request, EXIT_MANAGE, employee_id)
        found = exits.exit_of(target.pk)
        if found is None:
            raise NotFound("No exit is recorded for this employee.")
        cancelled = exits.cancel_exit(found.pk, actor=actor(request))
        fresh = exits.get_exit(cancelled.pk)
        return Response(exit_body(request, fresh))
