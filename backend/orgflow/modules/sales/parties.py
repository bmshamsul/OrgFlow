"""Customers and vendors (SAL-10, SAL-11): one record type with two role flags (BR-82), contacts
and notes. Parties are organization-wide records; they are deactivated, never deleted, because
documents refer to them."""

import uuid
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import ProtectedError

from orgflow.common.errors import DependencyViolation, NotFound, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.sales import base
from orgflow.modules.sales.models import Party, PartyContact, PartyNote

FIELDS = (
    "code",
    "name",
    "legal_name",
    "is_customer",
    "is_vendor",
    "tax_id",
    "email",
    "phone",
    "website",
    "billing_address",
    "shipping_address",
    "country",
    "default_currency",
    "payment_terms_days",
    "notes",
    "is_active",
)
CONTACT_FIELDS = ("name", "title", "email", "phone", "is_primary")


def snapshot(p: Party) -> dict[str, Any]:
    return {name: getattr(p, name) for name in FIELDS}


def contact_snapshot(c: PartyContact) -> dict[str, Any]:
    return {name: getattr(c, name) for name in CONTACT_FIELDS}


def _collect(errors: list[dict[str, str]], action: Any) -> None:
    try:
        action()
    except ValidationFailed as exc:
        errors.extend(exc.details)


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    allowed = set(FIELDS) - {"code"}
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []

    def put(name: str, value: Any) -> None:
        clean[name] = value

    if creating or "name" in data:
        _collect(
            errors,
            lambda: put(
                "name", base.text(data, "name", limit=200, required=True, label="The name")
            ),
        )
    for name, limit in (
        ("legal_name", 200),
        ("tax_id", 60),
        ("website", 200),
        ("billing_address", 500),
        ("shipping_address", 500),
        ("notes", 2000),
    ):
        if name in data:
            _collect(errors, lambda n=name, lim=limit: put(n, base.text(data, n, limit=lim)))
    if "email" in data:
        _collect(errors, lambda: put("email", base.email_of(data)))
    if "phone" in data:
        _collect(errors, lambda: put("phone", base.phone_of(data)))
    if "country" in data:
        _collect(errors, lambda: put("country", base.country_of(data["country"])))
    if "default_currency" in data:
        _collect(
            errors,
            lambda: put(
                "default_currency",
                base.currency_of(data["default_currency"], "default_currency")
                if data["default_currency"]
                else "",
            ),
        )
    if "payment_terms_days" in data:
        _collect(
            errors,
            lambda: put(
                "payment_terms_days",
                int(
                    base.decimal(
                        data["payment_terms_days"],
                        "payment_terms_days",
                        places=0,
                        maximum=Decimal("365"),
                    )
                ),
            ),
        )
    for name in ("is_customer", "is_vendor", "is_active"):
        if name in data:
            _collect(errors, lambda n=name: put(n, base.bool_of(data, n, True)))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _locked(party_id: Any) -> Party:
    try:
        return Party.objects.select_for_update().get(pk=party_id)
    except (Party.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Customer or vendor not found.") from None


def get_party(party_id: Any) -> Party | None:
    try:
        return Party.objects.prefetch_related("contacts").filter(pk=party_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _check_roles(party: Party) -> None:
    if not (party.is_customer or party.is_vendor):
        raise base.fail("is_customer", "INVALID", "A record is a customer, a vendor or both.")


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def create_party(data: Mapping[str, Any], *, user: Any) -> Party:
    clean = _clean(data, creating=True)
    from orgflow.modules.sales import config

    clean.setdefault("is_customer", True)
    clean.setdefault("is_vendor", False)
    if "payment_terms_days" not in clean:
        clean["payment_terms_days"] = config.get_settings().default_payment_terms_days
    made = Party(**clean, code=f"PTY-{base.next_sequence('PTY', 0):05d}", created_by=user)
    _check_roles(made)
    made.save()
    record(
        module=base.MODULE,
        action="sales_party.create",
        entity_type="sales_party",
        entity_id=made.pk,
        actor=base.actor_of(user),
        after=snapshot(made),
    )
    return made


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def update_party(party_id: Any, data: Mapping[str, Any], *, user: Any) -> Party:
    found = _locked(party_id)
    clean = _clean(data, creating=False)
    before = snapshot(found)
    for name, value in clean.items():
        setattr(found, name, value)
    _check_roles(found)
    found.save()
    record(
        module=base.MODULE,
        action="sales_party.update",
        entity_type="sales_party",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before=before,
        after=snapshot(found),
    )
    return found


# --- contacts ---------------------------------------------------------------------------------


def _clean_contact(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    unknown = sorted(set(data) - set(CONTACT_FIELDS))
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    clean: dict[str, Any] = {}
    errors: list[dict[str, str]] = []
    if creating or "name" in data:
        _collect(
            errors,
            lambda: clean.__setitem__(
                "name", base.text(data, "name", limit=150, required=True, label="The name")
            ),
        )
    if "title" in data:
        _collect(errors, lambda: clean.__setitem__("title", base.text(data, "title", limit=100)))
    if "email" in data:
        _collect(errors, lambda: clean.__setitem__("email", base.email_of(data)))
    if "phone" in data:
        _collect(errors, lambda: clean.__setitem__("phone", base.phone_of(data)))
    if "is_primary" in data:
        _collect(
            errors, lambda: clean.__setitem__("is_primary", base.bool_of(data, "is_primary", False))
        )
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _contact(party: Party, contact_id: Any) -> PartyContact:
    try:
        return PartyContact.objects.select_for_update().get(pk=contact_id, party=party)
    except (PartyContact.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Contact not found.") from None


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def add_contact(party_id: Any, data: Mapping[str, Any], *, user: Any) -> PartyContact:
    party = _locked(party_id)
    clean = _clean_contact(data, creating=True)
    first = not party.contacts.exists()
    primary = clean.pop("is_primary", False) or first
    if primary:
        party.contacts.filter(is_primary=True).update(is_primary=False)
    made = PartyContact.objects.create(party=party, is_primary=primary, **clean)
    record(
        module=base.MODULE,
        action="sales_contact.create",
        entity_type="sales_party",
        entity_id=party.pk,
        actor=base.actor_of(user),
        after={"contact_id": made.pk, **contact_snapshot(made)},
    )
    return made


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def update_contact(
    party_id: Any, contact_id: Any, data: Mapping[str, Any], *, user: Any
) -> PartyContact:
    party = _locked(party_id)
    found = _contact(party, contact_id)
    clean = _clean_contact(data, creating=False)
    before = contact_snapshot(found)
    if clean.get("is_primary") is False and found.is_primary:
        raise base.fail("is_primary", "INVALID", "Make another contact the primary one instead.")
    if clean.get("is_primary"):
        party.contacts.filter(is_primary=True).exclude(pk=found.pk).update(is_primary=False)
    for name, value in clean.items():
        setattr(found, name, value)
    found.save()
    record(
        module=base.MODULE,
        action="sales_contact.update",
        entity_type="sales_party",
        entity_id=party.pk,
        actor=base.actor_of(user),
        before={"contact_id": found.pk, **before},
        after={"contact_id": found.pk, **contact_snapshot(found)},
    )
    return found


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def delete_contact(party_id: Any, contact_id: Any, *, user: Any) -> None:
    party = _locked(party_id)
    found = _contact(party, contact_id)
    before = {"contact_id": found.pk, **contact_snapshot(found)}
    try:
        with transaction.atomic():
            found.delete()
    except ProtectedError:
        raise DependencyViolation("This contact is on a document.") from None
    successor = party.contacts.order_by("name", "id").first()
    if before["is_primary"] and successor is not None:
        successor.is_primary = True
        successor.save(update_fields=["is_primary"])
    record(
        module=base.MODULE,
        action="sales_contact.delete",
        entity_type="sales_party",
        entity_id=party.pk,
        actor=base.actor_of(user),
        before=before,
    )


# --- notes ------------------------------------------------------------------------------------


@requires_module(base.MODULE, base.PARTIES)
@transaction.atomic
def add_note(party_id: Any, data: Mapping[str, Any], *, user: Any) -> PartyNote:
    party = _locked(party_id)
    unknown = sorted(set(data) - {"body"})
    if unknown:
        raise base.fail(unknown[0], "UNKNOWN_FIELD", "This field does not exist.")
    body = base.text(data, "body", limit=2000, required=True, label="The note")
    made = PartyNote.objects.create(party=party, body=body, author=user)
    record(
        module=base.MODULE,
        action="sales_party_note.create",
        entity_type="sales_party",
        entity_id=party.pk,
        actor=base.actor_of(user),
        after={"note_id": made.pk},
    )
    return made


def is_uuid(raw: Any) -> bool:
    try:
        uuid.UUID(str(raw))
        return True
    except ValueError:
        return False
