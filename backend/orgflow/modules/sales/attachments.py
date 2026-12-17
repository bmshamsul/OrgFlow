"""Documents attached to customers, quotations and invoices (SAL-12). Files live in the files
service; here a file is linked to, listed for and removed from a record. Reading follows the
record's own rules (BR-91)."""

from typing import Any

from django.db import transaction

from orgflow.common.errors import NotFound
from orgflow.modules.audit.interface import record
from orgflow.modules.files.interface import is_attachable, links_of, links_of_many, retire
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.sales import base, policies

FEATURE_OF = {
    policies.PARTY_OWNER: base.PARTIES,
    policies.QUOTATION_OWNER: base.QUOTATIONS,
    policies.INVOICE_OWNER: base.INVOICES,
}


def listing(owner_type: str, owner_id: Any) -> list[Any]:
    return sorted(links_of(owner_type, owner_id), key=lambda f: (f.created_at, str(f.pk)))


def listing_many(owner_type: str, owner_ids: list[Any]) -> dict[str, list[Any]]:
    return links_of_many(owner_type, owner_ids)


@requires_module(base.MODULE)
@transaction.atomic
def attach(owner_type: str, owner_id: Any, file_id: Any, *, user: Any) -> Any:
    purpose = policies.PURPOSE_OF[owner_type]
    if not is_attachable(file_id, user=user, purpose=purpose):
        raise base.fail("file_id", "NOT_FOUND", "The file was not found.")
    link_file(
        file_id,
        user=user,
        owner_module=base.MODULE,
        owner_type=owner_type,
        owner_id=owner_id,
        purpose=purpose,
    )
    found = next((f for f in listing(owner_type, owner_id) if str(f.pk) == str(file_id)), None)
    record(
        module=base.MODULE,
        action="sales_document.attach",
        entity_type=owner_type.replace("sales.", "sales_"),
        entity_id=owner_id,
        actor=base.actor_of(user),
        after={"file_id": file_id, "name": found.original_name if found else ""},
    )
    return found


@requires_module(base.MODULE)
@transaction.atomic
def detach(owner_type: str, owner_id: Any, file_id: Any, *, user: Any) -> None:
    mine = {str(f.pk): f for f in listing(owner_type, owner_id)}
    found = mine.get(str(file_id))
    if found is None:
        raise NotFound("Document not found.")
    retire(found.pk, owner_type=owner_type, owner_id=owner_id, actor=base.actor_of(user))
    record(
        module=base.MODULE,
        action="sales_document.remove",
        entity_type=owner_type.replace("sales.", "sales_"),
        entity_id=owner_id,
        actor=base.actor_of(user),
        before={"file_id": file_id, "name": found.original_name},
    )
