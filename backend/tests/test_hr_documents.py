"""Employee documents and HR files: types, private types, the file policy and expiry."""

import datetime as dt
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.modules.hr import config
from orgflow.modules.hr.models import EmployeeDocument, HrDocumentType
from tests.hr_world import HrWorld, V
from tests.test_files import PDF

pytestmark = pytest.mark.django_db
VIEW = ("hr.document.view", "organization")
MANAGE = ("hr.document.manage", "organization")
PRIVATE = ("hr.document_private.view", "organization")


def upload(hw: HrWorld, who: str, purpose: str = "hr.document") -> Any:
    return hw.client(who).post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("scan.pdf", PDF, content_type="application/pdf"),
            "purpose": purpose,
        },
        format="multipart",
    )


def add(hw: HrWorld, who: str, target: str, type_id: Any, **extra: Any) -> Any:
    uploaded = upload(hw, who)
    assert uploaded.status_code == 201, uploaded.content
    return hw.client(who).post(
        f"{V}hr/employees/{hw.emp(target).pk}/documents",
        {
            "document_type_id": str(type_id),
            "title": "Scan",
            "file_id": uploaded.json()["id"],
            **extra,
        },
        format="json",
    )


@pytest.fixture
def kinds(hw: HrWorld) -> dict[str, HrDocumentType]:
    return {
        "cert": config.create_document_type({"name": "Certificate"}),
        "contract": config.create_document_type(
            {"name": "Contract", "private": True, "requires_expiry": True}
        ),
    }


def test_a_document_is_added_listed_and_its_file_downloaded(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE)
    created = add(hw, "bob", "dina", kinds["cert"].pk, issued_on="2031-01-01")
    assert created.status_code == 201, created.content
    doc = created.json()
    assert doc["document_type"]["name"] == "Certificate" and doc["file"]["name"] == "scan.pdf"
    listing = hw.client("bob").get(f"{V}hr/employees/{hw.emp('dina').pk}/documents").json()
    assert listing["count"] == 1 and listing["results"][0]["id"] == doc["id"]
    download = hw.client("bob").get(f"{V}files/{doc['file']['id']}")
    assert download.status_code == 200
    # Someone with no HR permission cannot read the file; the owner can.
    assert hw.client("alice").get(f"{V}files/{doc['file']['id']}").status_code == 404
    assert hw.client("dina").get(f"{V}files/{doc['file']['id']}").status_code == 200
    assert hw.client("carol").get(f"{V}files/{doc['file']['id']}").status_code == 404


def test_private_documents_follow_the_private_permission(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE)
    refused = add(hw, "bob", "dina", kinds["contract"].pk, expires_on="2033-01-01")
    assert refused.status_code == 400  # a private type needs hr.document_private.view
    hw.grant("bob", PRIVATE)
    created = add(hw, "bob", "dina", kinds["contract"].pk, expires_on="2033-01-01")
    assert created.status_code == 201, created.content
    file_id = created.json()["file"]["id"]
    hw.grant("alice", VIEW)
    url = f"{V}hr/employees/{hw.emp('dina').pk}/documents"
    assert hw.client("alice").get(url).json()["count"] == 0  # listed only with the private right
    assert hw.client("alice").get(f"{V}files/{file_id}").status_code == 404
    assert hw.client("bob").get(url).json()["count"] == 1
    assert hw.client("bob").get(f"{V}files/{file_id}").status_code == 200
    # The employee sees their own private documents.
    assert hw.client("dina").get(f"{V}hr/me/documents").json()["count"] == 1
    assert hw.client("dina").get(f"{V}files/{file_id}").status_code == 200
    # A manager without the private right cannot edit or remove it (it is invisible to them).
    hw.grant("alice", MANAGE)
    patch = hw.client("alice").patch(
        f"{V}hr/documents/{created.json()['id']}", {"title": "x"}, format="json"
    )
    assert patch.status_code == 404


def test_a_type_that_requires_an_expiry_needs_one(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE, PRIVATE)
    missing = add(hw, "bob", "dina", kinds["contract"].pk)
    assert missing.status_code == 400
    assert missing.json()["error"]["details"][0]["field"] == "expires_on"
    backwards = add(
        hw, "bob", "dina", kinds["cert"].pk, issued_on="2031-02-01", expires_on="2031-01-01"
    )
    assert backwards.status_code == 400


def test_a_file_cannot_be_reused_or_attached_by_someone_else(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE)
    hw.grant("alice", MANAGE)
    mine = upload(hw, "bob").json()["id"]
    first = hw.client("bob").post(
        f"{V}hr/employees/{hw.emp('dina').pk}/documents",
        {"document_type_id": str(kinds["cert"].pk), "title": "A", "file_id": mine},
        format="json",
    )
    assert first.status_code == 201
    again = hw.client("bob").post(
        f"{V}hr/employees/{hw.emp('carol').pk}/documents",
        {"document_type_id": str(kinds["cert"].pk), "title": "B", "file_id": mine},
        format="json",
    )
    assert again.status_code == 400  # already attached
    stolen = hw.client("alice").post(
        f"{V}hr/employees/{hw.emp('carol').pk}/documents",
        {
            "document_type_id": str(kinds["cert"].pk),
            "title": "C",
            "file_id": upload(hw, "bob").json()["id"],
        },
        format="json",
    )
    assert stolen.status_code == 400  # uploaded by someone else


def test_a_removed_document_is_gone_and_its_file_unreadable(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE)
    doc = add(hw, "bob", "dina", kinds["cert"].pk).json()
    assert hw.client("bob").delete(f"{V}hr/documents/{doc['id']}").status_code == 204
    assert (
        hw.client("bob").get(f"{V}hr/employees/{hw.emp('dina').pk}/documents").json()["count"] == 0
    )
    assert hw.client("bob").get(f"{V}files/{doc['file']['id']}").status_code == 404
    assert EmployeeDocument.objects.filter(pk=doc["id"], is_active=False).exists()  # kept


def test_documents_can_be_edited_and_the_change_is_audited(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    from orgflow.modules.audit.models import AuditEntry

    hw.grant("bob", VIEW, MANAGE)
    doc = add(hw, "bob", "dina", kinds["cert"].pk).json()
    changed = hw.client("bob").patch(
        f"{V}hr/documents/{doc['id']}",
        {"title": "Renewed", "expires_on": "2032-01-01"},
        format="json",
    )
    assert changed.status_code == 200 and changed.json()["title"] == "Renewed"
    assert AuditEntry.objects.filter(action="hr_document.update", entity_id=doc["id"]).count() == 1


def test_expiring_documents_are_listed_within_scope_and_without_private_ones(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE, PRIVATE)
    soon = (dt.date(2031, 3, 3) + dt.timedelta(days=10)).isoformat()
    later = (dt.date(2031, 3, 3) + dt.timedelta(days=200)).isoformat()
    add(hw, "bob", "dina", kinds["cert"].pk, expires_on=soon)
    add(hw, "bob", "carol", kinds["cert"].pk, expires_on=later)
    add(hw, "bob", "alice", kinds["contract"].pk, expires_on=soon)
    seen = hw.client("bob").get(f"{V}hr/documents/expiring?days=30").json()
    assert {d["employee"]["full_name"] for d in seen["results"]} == {"Dina", "Alice"}
    assert hw.client("bob").get(f"{V}hr/documents/expiring?days=365").json()["count"] == 3
    hw.grant("carol", VIEW)  # scope below: nothing private
    assert hw.client("carol").get(f"{V}hr/documents/expiring?days=30").json()["count"] == 1
    assert hw.client("bob").get(f"{V}hr/documents/expiring?days=0").status_code == 400
    assert hw.client("bob").get(f"{V}hr/documents/expiring?bogus=1").status_code == 400


def test_an_expired_document_is_marked_and_stays_in_the_list(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    hw.grant("bob", VIEW, MANAGE)
    add(hw, "bob", "dina", kinds["cert"].pk, expires_on="2031-01-01")
    row = hw.client("bob").get(f"{V}hr/documents/expiring?days=1").json()["results"][0]
    assert row["expired"] is True


def test_documents_need_the_documents_feature(
    hw: HrWorld, kinds: dict[str, HrDocumentType]
) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    hw.grant("bob", VIEW, MANAGE)
    module_services.set_feature("hr.documents", False, actor=SYSTEM_ACTOR)
    response = hw.client("bob").get(f"{V}hr/employees/{hw.emp('dina').pk}/documents")
    assert response.status_code == 403 and response.json()["error"]["code"] == "FEATURE_DISABLED"
    assert upload(hw, "bob").status_code == 403


def test_a_file_field_value_follows_the_field_privacy(hw: HrWorld) -> None:
    from orgflow.modules.hr.models import HrFieldSection

    section = HrFieldSection.objects.get(key="personal")
    config.create_field(
        {
            "label": "Police report",
            "key": "police_report",
            "field_type": "file",
            "section_id": str(section.pk),
            "private": True,
        }
    )
    config.create_field(
        {
            "label": "Photo ID",
            "key": "photo_id",
            "field_type": "file",
            "section_id": str(section.pk),
        }
    )
    hw.grant("bob", ("hr.profile.view", "organization"), ("hr.profile.update", "organization"))
    file_id = upload(hw, "bob", purpose="hr.field_file").json()["id"]
    saved = hw.client("bob").put(
        f"{V}hr/employees/{hw.emp('dina').pk}/values",
        {"values": {"photo_id": file_id}},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    shown = {f["key"]: f for s in saved.json()["sections"] for f in s["fields"]}["photo_id"]
    assert shown["file"]["name"] == "scan.pdf"
    assert hw.client("bob").get(f"{V}files/{file_id}").status_code == 200
    assert hw.client("dina").get(f"{V}files/{file_id}").status_code == 200  # their own
    assert hw.client("alice").get(f"{V}files/{file_id}").status_code == 404
    # A private file field needs the private rights to change.
    other = upload(hw, "bob", purpose="hr.field_file").json()["id"]
    denied = hw.client("bob").put(
        f"{V}hr/employees/{hw.emp('dina').pk}/values",
        {"values": {"police_report": other}},
        format="json",
    )
    assert denied.status_code == 400
