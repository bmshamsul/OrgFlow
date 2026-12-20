"""HTTP API of Sales: settings, tax rates, items, customers and vendors, their contacts, notes,
documents and activity. ``sales/...`` routes work on records the caller's permission reaches; a
record outside the scope is reported as not found (authorization-model.md 4)."""

from typing import Any

from django.db.models import Q
from drf_spectacular.utils import extend_schema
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
)
from orgflow.common.errors import NotFound, PermissionDenied
from orgflow.common.preview import is_previewable
from orgflow.common.schema import error_response
from orgflow.modules.accounts.interface import actor, has, user_labels
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission
from orgflow.modules.sales import (
    attachments,
    base,
    bodies,
    config,
    parties,
    policies,
    schemas,
    selectors,
    timeline,
)
from orgflow.modules.sales.models import Item, Party, PartyNote

CATALOGUE_READERS = (
    policies.QUOTATION_MANAGE,
    policies.INVOICE_MANAGE,
    policies.QUOTATION_VIEW,
    policies.INVOICE_VIEW,
    policies.ITEM_MANAGE,
    policies.TAX_MANAGE,
)


class _View(DeclaredAPIView):
    module = "sales"


class _Parties(_View):
    feature = base.PARTIES


def _require_any(request: Request, codes: tuple[str, ...]) -> None:
    if not any(has(request, c) for c in codes):
        raise PermissionDenied()


# --- settings ---------------------------------------------------------------------------------


class SettingsView(_View):
    access = RequiresPermission(policies.SETTINGS_MANAGE)

    @extend_schema(
        operation_id="salesSettingsGet", summary="Sales settings", responses={200: schemas.Settings}
    )
    def get(self, request: Request) -> Response:
        return Response(plain(bodies.settings_body(config.get_settings())))

    @extend_schema(
        operation_id="salesSettingsUpdate",
        summary="Change Sales settings (number formats, defaults, company details on documents)",
        request=schemas.SettingsWrite,
        responses={200: schemas.Settings, 400: error_response("VALIDATION_ERROR")},
    )
    def patch(self, request: Request) -> Response:
        updated = config.update_settings(body(request), actor=actor(request))
        return Response(plain(bodies.settings_body(updated)))


# --- tax rates --------------------------------------------------------------------------------


class TaxRateListView(_View):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(policies.TAX_MANAGE)}

    @extend_schema(
        operation_id="salesTaxRatesList",
        summary="Tax rates (inactive ones only for managers)",
        parameters=params(("include_inactive", bool, "Include inactive rates (managers only)")),
        responses={200: schemas.TaxRate.__class__(many=True)},
    )
    def get(self, request: Request) -> Response:
        _require_any(request, CATALOGUE_READERS)
        found = query(request, {"include_inactive"})
        include = bool_param(found, "include_inactive") and has(request, policies.TAX_MANAGE)
        return Response(
            plain([bodies.tax_body(t) for t in selectors.tax_rates(include_inactive=include)])
        )

    @extend_schema(
        operation_id="salesTaxRatesCreate",
        summary="Add a tax rate",
        request=schemas.TaxRateWrite,
        responses={201: schemas.TaxRate, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = config.create_tax_rate(body(request), actor=actor(request))
        return Response(plain(bodies.tax_body(made, used=False)), status=201)


class TaxRateDetailView(_View):
    access = {
        "PATCH": RequiresPermission(policies.TAX_MANAGE),
        "DELETE": RequiresPermission(policies.TAX_MANAGE),
    }

    @extend_schema(
        operation_id="salesTaxRatesUpdate",
        summary="Change a tax rate (documents already made keep the rate they had)",
        request=schemas.TaxRateWrite,
        responses={200: schemas.TaxRate, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def patch(self, request: Request, tax_id: str) -> Response:
        return Response(
            plain(
                bodies.tax_body(config.update_tax_rate(tax_id, body(request), actor=actor(request)))
            )
        )

    @extend_schema(
        operation_id="salesTaxRatesDelete",
        summary="Delete a tax rate that is not used",
        responses={204: None, 409: error_response("DEPENDENCY_VIOLATION"), **schemas.READ},
    )
    def delete(self, request: Request, tax_id: str) -> Response:
        config.delete_tax_rate(tax_id, actor=actor(request))
        return Response(status=204)


# --- items ------------------------------------------------------------------------------------


class ItemListView(_View):
    access = {"GET": AUTHENTICATED, "POST": RequiresPermission(policies.ITEM_MANAGE)}

    @extend_schema(
        operation_id="salesItemsList",
        summary="The catalogue of products and services",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Part of the code or name"),
            ("kind", str, "product or service"),
            ("include_inactive", bool, "Include inactive items (managers only)"),
        ),
        responses={200: paged("SalesItemPage", schemas.Item)},
    )
    def get(self, request: Request) -> Response:
        _require_any(request, CATALOGUE_READERS)
        found = query(request, PAGE_PARAMS | {"q", "kind", "include_inactive"})
        include = bool_param(found, "include_inactive") and has(request, policies.ITEM_MANAGE)
        queryset = selectors.items(include_inactive=include)
        if found.get("q"):
            queryset = queryset.filter(
                Q(name__icontains=found["q"]) | Q(code__icontains=found["q"])
            )
        if found.get("kind"):
            queryset = queryset.filter(kind=choice_param(found, "kind", Item.Kind.values, ""))
        return page(request, self, queryset, lambda i: plain(bodies.item_body(i)))

    @extend_schema(
        operation_id="salesItemsCreate",
        summary="Add an item (the code is given when left out)",
        request=schemas.ItemWrite,
        responses={201: schemas.Item, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = config.create_item(body(request), actor=actor(request))
        return Response(plain(bodies.item_body(made, used=False)), status=201)


class ItemDetailView(_View):
    access = {
        "GET": AUTHENTICATED,
        "PATCH": RequiresPermission(policies.ITEM_MANAGE),
        "DELETE": RequiresPermission(policies.ITEM_MANAGE),
    }

    @extend_schema(
        operation_id="salesItemsGet",
        summary="One item",
        responses={200: schemas.Item, **schemas.READ},
    )
    def get(self, request: Request, item_id: str) -> Response:
        _require_any(request, CATALOGUE_READERS)
        found = (
            Item.objects.select_related("default_tax").filter(pk=item_id).first()
            if _uuid(item_id)
            else None
        )
        if found is None or (not found.is_active and not has(request, policies.ITEM_MANAGE)):
            raise NotFound("Item not found.")
        return Response(plain(bodies.item_body(found)))

    @extend_schema(
        operation_id="salesItemsUpdate",
        summary="Change an item (documents already made keep what they had)",
        request=schemas.ItemWrite,
        responses={200: schemas.Item, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def patch(self, request: Request, item_id: str) -> Response:
        updated = config.update_item(item_id, body(request), actor=actor(request))
        return Response(plain(bodies.item_body(updated)))

    @extend_schema(
        operation_id="salesItemsDelete",
        summary="Delete an item that is on no document",
        responses={204: None, 409: error_response("DEPENDENCY_VIOLATION"), **schemas.READ},
    )
    def delete(self, request: Request, item_id: str) -> Response:
        config.delete_item(item_id, actor=actor(request))
        return Response(status=204)


def _uuid(raw: str) -> bool:
    return parties.is_uuid(raw)


# --- parties ----------------------------------------------------------------------------------

_ROLE = ("customer", "vendor")


def _party_or_404(party_id: str) -> Party:
    found = parties.get_party(party_id) if _uuid(party_id) else None
    if found is None:
        raise NotFound("Customer or vendor not found.")
    return found


def _party_detail(party_id: Any) -> dict[str, Any]:
    return plain(bodies.party_body(_party_or_404(str(party_id)), detail=True))  # type: ignore[no-any-return]


class PartyListView(_Parties):
    access = {
        "GET": RequiresPermission(policies.PARTY_VIEW),
        "POST": RequiresPermission(policies.PARTY_MANAGE),
    }

    @extend_schema(
        operation_id="salesPartiesList",
        summary="Customers and vendors",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Part of the name, code, email or phone"),
            ("role", str, "customer or vendor"),
            ("active", bool, "Only active (true) or only inactive (false) records"),
        ),
        responses={200: paged("SalesPartyPage", schemas.Party)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q", "role", "active"})
        queryset = selectors.parties()
        text = found.get("q", "").strip()
        if text:
            queryset = queryset.filter(
                Q(name__icontains=text)
                | Q(legal_name__icontains=text)
                | Q(code__icontains=text)
                | Q(email__icontains=text)
                | Q(phone__icontains=text)
            )
        if found.get("role"):
            role = choice_param(found, "role", _ROLE, "")
            queryset = (
                queryset.filter(is_customer=True)
                if role == "customer"
                else queryset.filter(is_vendor=True)
            )
        if found.get("active"):
            queryset = queryset.filter(is_active=bool_param(found, "active"))
        return page(request, self, queryset, lambda p: plain(bodies.party_body(p)))

    @extend_schema(
        operation_id="salesPartiesCreate",
        summary="Add a customer or vendor",
        request=schemas.PartyWrite,
        responses={201: schemas.Party, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        made = parties.create_party(body(request), user=request.user)
        return Response(_party_detail(made.pk), status=201)


class PartyDetailView(_Parties):
    access = {
        "GET": RequiresPermission(policies.PARTY_VIEW),
        "PATCH": RequiresPermission(policies.PARTY_MANAGE),
    }

    @extend_schema(
        operation_id="salesPartiesGet",
        summary="One customer or vendor with its contacts",
        responses={200: schemas.Party, **schemas.READ},
    )
    def get(self, request: Request, party_id: str) -> Response:
        return Response(_party_detail(_party_or_404(party_id).pk))

    @extend_schema(
        operation_id="salesPartiesUpdate",
        summary="Change a customer or vendor (make it inactive instead of deleting it)",
        request=schemas.PartyWrite,
        responses={200: schemas.Party, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def patch(self, request: Request, party_id: str) -> Response:
        updated = parties.update_party(party_id, body(request), user=request.user)
        return Response(_party_detail(updated.pk))


class ContactListView(_Parties):
    access = RequiresPermission(policies.PARTY_MANAGE)

    @extend_schema(
        operation_id="salesContactsCreate",
        summary="Add a contact person",
        request=schemas.ContactWrite,
        responses={201: schemas.Contact, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def post(self, request: Request, party_id: str) -> Response:
        made = parties.add_contact(party_id, body(request), user=request.user)
        return Response(plain(bodies.contact_body(made)), status=201)


class ContactDetailView(_Parties):
    access = RequiresPermission(policies.PARTY_MANAGE)

    @extend_schema(
        operation_id="salesContactsUpdate",
        summary="Change a contact person",
        request=schemas.ContactWrite,
        responses={200: schemas.Contact, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def patch(self, request: Request, party_id: str, contact_id: str) -> Response:
        updated = parties.update_contact(party_id, contact_id, body(request), user=request.user)
        return Response(plain(bodies.contact_body(updated)))

    @extend_schema(
        operation_id="salesContactsDelete",
        summary="Remove a contact that is on no document",
        responses={204: None, 409: error_response("DEPENDENCY_VIOLATION"), **schemas.READ},
    )
    def delete(self, request: Request, party_id: str, contact_id: str) -> Response:
        parties.delete_contact(party_id, contact_id, user=request.user)
        return Response(status=204)


class NoteListView(_Parties):
    access = {
        "GET": RequiresPermission(policies.PARTY_VIEW),
        "POST": RequiresPermission(policies.PARTY_MANAGE),
    }

    @extend_schema(
        operation_id="salesPartyNotesList",
        summary="Notes on a customer or vendor, newest first",
        parameters=PAGE_DOC,
        responses={200: paged("SalesPartyNotePage", schemas.Note), **schemas.READ},
    )
    def get(self, request: Request, party_id: str) -> Response:
        found = _party_or_404(party_id)
        holder: dict[str, Any] = {}

        def prepare(rows: list[PartyNote]) -> None:
            holder["names"] = user_labels({n.author_id for n in rows})

        return page(
            request,
            self,
            PartyNote.objects.filter(party=found),
            lambda n: plain(bodies.note_body(n, holder["names"])),
            prepare,
        )

    @extend_schema(
        operation_id="salesPartyNotesCreate",
        summary="Add a note (notes are never edited or deleted)",
        request=schemas.NoteBody,
        responses={201: schemas.Note, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def post(self, request: Request, party_id: str) -> Response:
        made = parties.add_note(party_id, body(request), user=request.user)
        return Response(plain(bodies.note_body(made, user_labels({made.author_id}))), status=201)


class ActivityView(_Parties):
    access = RequiresPermission(policies.PARTY_VIEW)

    @extend_schema(
        operation_id="salesPartyActivity",
        summary="What happened with a customer or vendor, newest first (at most 100 entries): "
        "quotations, invoices, payments, notes and documents the caller may see",
        responses={200: schemas.Activity.__class__(many=True), **schemas.READ},
    )
    def get(self, request: Request, party_id: str) -> Response:
        return Response(plain(timeline.party_timeline(_party_or_404(party_id), request.user)))


# --- documents (files) ------------------------------------------------------------------------


def file_body(f: Any) -> dict[str, Any]:
    return {
        "id": f.pk,
        "name": f.original_name,
        "size": f.size,
        "content_type": f.content_type,
        "uploaded_at": f.created_at,
        "previewable": is_previewable(f.content_type),
        "can_download": True,
    }


class PartyDocumentListView(_Parties):
    access = {
        "GET": RequiresPermission(policies.PARTY_VIEW),
        "POST": RequiresPermission(policies.PARTY_MANAGE),
    }

    @extend_schema(
        operation_id="salesPartyDocumentsList",
        summary="Documents attached to a customer or vendor",
        responses={200: schemas.Document.__class__(many=True), **schemas.READ},
    )
    def get(self, request: Request, party_id: str) -> Response:
        found = _party_or_404(party_id)
        return Response(
            plain([file_body(f) for f in attachments.listing(policies.PARTY_OWNER, found.pk)])
        )

    @extend_schema(
        operation_id="salesPartyDocumentsAttach",
        summary="Attach an uploaded file (purpose sales.party_document)",
        request=schemas.FileLinkBody,
        responses={201: schemas.Document, 400: error_response("VALIDATION_ERROR"), **schemas.READ},
    )
    def post(self, request: Request, party_id: str) -> Response:
        found = _party_or_404(party_id)
        file = attachments.attach(
            policies.PARTY_OWNER, found.pk, body(request).get("file_id"), user=request.user
        )
        return Response(plain(file_body(file)), status=201)


class PartyDocumentDetailView(_Parties):
    access = RequiresPermission(policies.PARTY_MANAGE)

    @extend_schema(
        operation_id="salesPartyDocumentsRemove",
        summary="Remove a document from a customer or vendor",
        responses={204: None, **schemas.READ},
    )
    def delete(self, request: Request, party_id: str, file_id: str) -> Response:
        found = _party_or_404(party_id)
        attachments.detach(policies.PARTY_OWNER, found.pk, file_id, user=request.user)
        return Response(status=204)
