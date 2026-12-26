"""File storage (BR-90 to BR-92): upload gates, type sniffing, size, authorized download, path
safety and purging."""

import datetime as dt
import io
import zipfile
from pathlib import Path
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.common import clock
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files import services
from orgflow.modules.files.models import FileLink, FileObject
from orgflow.modules.files.sniff import sniff
from orgflow.modules.files.storage import LocalDiskStorage, StorageError
from orgflow.modules.modules import services as module_services
from tests.leave_world import LeaveWorld, V, day

pytestmark = pytest.mark.django_db
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PURPOSE = "leave.attachment"
# (content, kind key, file name, content type)
MEDIA = [
    (b"GIF89a\x01\x00\x01\x00" + b"\x00" * 20, "gif", "a.gif", "image/gif"),
    (b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00" + b"\x00" * 20, "mp4", "a.mp4", "video/mp4"),
    (b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00" + b"\x00" * 20, "mp4", "a.mp4", "video/mp4"),
    (
        b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01B\x82\x84webm" + b"\x00" * 20,
        "webm",
        "a.webm",
        "video/webm",
    ),
    (b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 20, "mp3", "a.mp3", "audio/mpeg"),
    (b"\xff\xfb\x90\x64" + b"\x00" * 20, "mp3", "a.mp3", "audio/mpeg"),
    (b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00" + b"\x00" * 20, "m4a", "a.m4a", "audio/mp4"),
    (b"OggS\x00\x02" + b"\x00" * 20, "ogg", "a.ogg", "audio/ogg"),
    (b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 20, "wav", "a.wav", "audio/wav"),
]
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


def office(kind: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml" if kind == "docx" else "xl/workbook.xml", "<x/>")
    return buffer.getvalue()


def upload(
    lw: LeaveWorld,
    who: str = "dina",
    content: bytes = PDF,
    name: str = "note.pdf",
    purpose: str = PURPOSE,
    content_type: str = "application/pdf",
) -> Any:
    lw.grant(who, ("leave.application.apply", "own"))
    return lw.client(who).post(
        f"{V}files",
        {"file": SimpleUploadedFile(name, content, content_type=content_type), "purpose": purpose},
        format="multipart",
    )


# --- sniffing and limits -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("content", "key"),
    [
        (PDF, "pdf"),
        (PNG, "png"),
        (b"\xff\xd8\xff\xe0" + b"0" * 20, "jpeg"),
        (b"RIFF\x00\x00\x00\x00WEBPVP8 ", "webp"),
        (office("docx"), "docx"),
        (office("xlsx"), "xlsx"),
        (b"plain text, with accents: \xc3\xa9", "txt"),
        *[(content, key) for content, key, *_ in MEDIA],
    ],
)
def test_allowed_types_are_recognized_by_content(content: bytes, key: str) -> None:
    kind = sniff(content)
    assert kind is not None and kind.key == key


@pytest.mark.parametrize(
    "content",
    [
        b"MZ\x90\x00" + b"\x00" * 30,  # a Windows executable
        b"\x7fELF" + b"\x00" * 30,
        b"<html><script>alert(1)</script></html>\x00",
        b"PK\x03\x04" + b"\x00" * 30,  # a broken zip
        b"\xff\xfe\x00\x01 not utf-8 \x80\x81",
        b"",
    ],
)
def test_other_content_is_not_recognized(content: bytes) -> None:
    assert sniff(content) is None


def test_matroska_and_unframed_bytes_are_not_taken_for_media() -> None:
    assert sniff(b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01B\x82\x88matroska" + b"\x00" * 20) is None
    assert sniff(b"\xff\xfe\x00\x01 not utf-8 \x80\x81") is None


def test_a_zip_that_is_not_an_office_document_is_rejected() -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("run.sh", "#!/bin/sh")
    assert sniff(buffer.getvalue()) is None


def test_upload_stores_the_file_and_its_metadata(lw: LeaveWorld, files_dir: Path) -> None:
    response = upload(lw)
    assert response.status_code == 201, response.content
    body = response.json()
    row = FileObject.objects.get(pk=body["id"])
    assert body["name"] == "note.pdf" and body["content_type"] == "application/pdf"
    assert row.size == len(PDF) and len(row.sha256) == 64
    assert row.uploaded_by_id == lw.w.users["dina"].pk and row.purpose == PURPOSE
    assert (files_dir / row.storage_key).read_bytes() == PDF
    assert AuditEntry.objects.filter(action="file.upload", entity_id=str(row.pk)).exists()


def test_the_client_content_type_is_not_trusted(lw: LeaveWorld) -> None:
    response = upload(lw, content=b"MZ\x90\x00" + b"\x00" * 30, content_type="application/pdf")
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["code"] == "TYPE_NOT_ALLOWED"
    assert not FileObject.objects.exists()


def test_the_file_name_must_match_the_content(lw: LeaveWorld) -> None:
    response = upload(lw, content=PNG, name="holiday.pdf")
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["code"] == "TYPE_MISMATCH"
    assert upload(lw, content=PNG, name="holiday").status_code == 201  # no extension is fine
    assert upload(lw, content=PNG, name="photo.PNG").status_code == 201


def test_oversize_files_are_rejected(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_MAX_BYTES = 2048
    assert upload(lw, content=PDF + b"x" * 3000).status_code == 413
    assert upload(lw, content=PDF + b"x" * 100).status_code == 201
    assert not FileObject.objects.filter(size__gt=2048).exists()


def test_installation_can_narrow_the_allowed_types(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_ALLOWED_TYPES = ("pdf",)
    assert upload(lw, content=PNG, name="a.png").status_code == 400
    assert upload(lw).status_code == 201


def test_empty_and_missing_uploads_are_rejected(lw: LeaveWorld) -> None:
    assert upload(lw, content=b"").status_code == 400
    lw.grant("carol", ("leave.application.apply", "own"))
    assert (
        lw.client("carol").post(f"{V}files", {"purpose": PURPOSE}, format="multipart").status_code
        == 400
    )


def test_file_names_are_made_safe(lw: LeaveWorld, files_dir: Path) -> None:
    response = upload(lw, name='../../etc/pass"wd\r\nX-Evil: 1.pdf')
    assert response.status_code == 201
    name = response.json()["name"]
    assert "/" not in name and "\r" not in name and "\n" not in name and '"' not in name
    row = FileObject.objects.get()
    assert ".." not in row.storage_key and not row.storage_key.startswith("/")
    assert all(p.is_relative_to(files_dir) for p in files_dir.rglob("*"))


def test_storage_refuses_keys_that_leave_the_directory(tmp_path: Path) -> None:
    store = LocalDiskStorage(tmp_path / "store")
    for key in ("../x", "a/../../x", "/etc/passwd", "", "a\\b", "a\x00b"):
        with pytest.raises(StorageError):
            store.save(key, b"x")
    store.save("2031/03/abc", b"data")
    assert store.read("2031/03/abc") == b"data" and store.exists("2031/03/abc")
    link = tmp_path / "store" / "evil"
    link.symlink_to(tmp_path)
    with pytest.raises(StorageError):
        store.read("evil/secret")
    store.delete("2031/03/abc")
    assert not store.exists("2031/03/abc")
    assert not list((tmp_path / "store" / "2031" / "03").glob(".upload-*"))


# --- gates -------------------------------------------------------------------------------------


def test_upload_needs_the_purposes_permission(lw: LeaveWorld) -> None:
    client = lw.client("dina")  # no role at all
    response = client.post(
        f"{V}files",
        {"file": SimpleUploadedFile("a.pdf", PDF), "purpose": PURPOSE},
        format="multipart",
    )
    assert response.status_code == 403 and response.json()["error"]["code"] == "PERMISSION_DENIED"


def test_upload_is_blocked_while_the_consumer_is_disabled(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    response = upload(lw)
    assert response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"
    assert not FileObject.objects.exists()
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    module_services.set_feature("leave.applications", False, actor=SYSTEM_ACTOR)
    response = upload(lw)
    assert response.status_code == 403 and response.json()["error"]["code"] == "FEATURE_DISABLED"


@pytest.mark.parametrize("purpose", ["", "unknown.thing", "hr.contract", "leave.*"])
def test_unregistered_purposes_are_rejected(lw: LeaveWorld, purpose: str) -> None:
    response = upload(lw, purpose=purpose)
    assert response.status_code == 400 and FileObject.objects.count() == 0


def test_anonymous_upload_and_download_are_refused(lw: LeaveWorld) -> None:
    from rest_framework.test import APIClient

    assert APIClient().post(f"{V}files", {}, format="multipart").status_code == 401
    assert APIClient().get(f"{V}files/00000000-0000-0000-0000-000000000000").status_code == 401


def test_every_purpose_in_a_manifest_has_a_policy() -> None:
    from orgflow.modules.files.apps import check_purpose_policies

    assert check_purpose_policies() == []


def test_a_manifest_purpose_without_a_policy_fails_the_startup_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from orgflow.modules.files import policies
    from orgflow.modules.files.apps import check_purpose_policies

    monkeypatch.setattr(policies, "_policies", {})
    problems = check_purpose_policies()
    assert {p.id for p in problems} == {"orgflow.E002"}
    text = " ".join(p.msg for p in problems)
    assert all(purpose in text for purpose in ("leave.attachment", "hr.document", "hr.field_file"))


def test_a_purpose_is_registered_by_exactly_one_module() -> None:
    from orgflow.modules.modules.interface import (
        ModuleManifest,
        ModuleRegistry,
        RegistryError,
        current,
    )

    clash = ModuleManifest(
        key="dummy_files",
        kind="optional",
        name="Dummy",
        description="x",
        consumes={"files": ("dummy_files.thing",), "approvals": ("leave.application",)},
    )
    with pytest.raises(RegistryError, match="must start with 'dummy_files.'"):
        ModuleRegistry([*current().registry, clash])
    twice = ModuleManifest(
        key="dummy_twice",
        kind="optional",
        name="Dummy",
        description="x",
        consumes={"files": ("dummy_twice.thing",)},
    )
    again = ModuleManifest(
        key="dummy_again",
        kind="optional",
        name="Dummy",
        description="x",
        consumes={"files": ("dummy_twice.thing",)},
    )
    with pytest.raises(RegistryError, match="registered by both"):
        ModuleRegistry([*current().registry, twice, again])


# --- download authorization (BR-91) ------------------------------------------------------------


def attach(lw: LeaveWorld, who: str = "dina") -> tuple[Any, Any]:
    """Dina uploads a certificate and applies for sick leave with it."""
    file_id = upload(lw, who).json()["id"]
    user = lw.user(who)
    from orgflow.modules.leave import services as leave

    app = leave.apply(
        user.employee_id,
        {
            "leave_type_id": str(lw.sick.pk),
            "start_date": day(0),
            "end_date": day(1),
            "attachment_file_id": file_id,
        },
        user=user,
    )
    return FileObject.objects.get(pk=file_id), app


def test_an_unlinked_file_is_visible_only_to_its_uploader(lw: LeaveWorld) -> None:
    file_id = upload(lw, "dina").json()["id"]
    assert lw.client("dina").get(f"{V}files/{file_id}").status_code == 200
    lw.grant("bob", ("leave.application.view", "organization"))
    assert lw.client("bob").get(f"{V}files/{file_id}").status_code == 404
    assert lw.client("dan").get(f"{V}files/{file_id}").status_code == 404  # the Administrator too


def test_a_linked_file_follows_the_leave_application(lw: LeaveWorld) -> None:
    file, app = attach(lw)
    assert FileLink.objects.filter(
        file=file, owner_id=str(app.pk), owner_type="leave.application"
    ).exists()
    url = f"{V}files/{file.pk}"
    # The employee, the approver (through the request) and a viewer whose scope reaches Dina.
    assert lw.client("dina").get(url).status_code == 200
    assert lw.client("carol").get(url).status_code == 200
    lw.grant("bob", ("leave.application.view", "organization"))
    assert lw.client("bob").get(url).status_code == 404  # sees that Dina is away, not why (F4)
    lw.grant("bob", ("leave.application.view_detail", "organization"))
    assert lw.client("bob").get(url).status_code == 200
    # A superior of the requester (Alice, two levels up) may read it with the request.
    assert lw.client("alice").get(url).status_code == 200
    # Everybody else gets 404, not 403.
    assert lw.client("dan").get(url).status_code == 404


def test_a_viewer_with_a_narrow_scope_cannot_read_files_outside_it(lw: LeaveWorld) -> None:
    file, _ = attach(lw)
    lw.grant("bob", ("leave.application.view", "own"))  # Bob's own applications only
    assert lw.client("bob").get(f"{V}files/{file.pk}").status_code == 404


def test_download_headers_and_content(lw: LeaveWorld) -> None:
    file, _ = attach(lw)
    response = lw.client("dina").get(f"{V}files/{file.pk}")
    assert response.content == PDF
    assert response["Content-Type"] == "application/pdf"
    assert (
        response["Content-Disposition"].startswith("attachment;")
        and "note.pdf" in response["Content-Disposition"]
    )
    assert response["X-Content-Type-Options"] == "nosniff"
    assert "no-store" in response["Cache-Control"]


def test_download_is_blocked_while_the_owner_module_is_disabled(lw: LeaveWorld) -> None:
    file, _ = attach(lw)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    response = lw.client("dina").get(f"{V}files/{file.pk}")
    assert response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"


def test_missing_or_malformed_ids_are_404(lw: LeaveWorld) -> None:
    client = lw.client("dina")
    for file_id in ("00000000-0000-0000-0000-000000000000", "not-a-uuid", "..%2f..%2fetc"):
        assert client.get(f"{V}files/{file_id}").status_code == 404


def test_a_missing_blob_is_404_not_500(lw: LeaveWorld, files_dir: Path) -> None:
    file, _ = attach(lw)
    (files_dir / file.storage_key).unlink()
    assert lw.client("dina").get(f"{V}files/{file.pk}").status_code == 404


def test_x_accel_redirect_when_configured(lw: LeaveWorld, settings: Any) -> None:
    file, _ = attach(lw)
    settings.ORGFLOW_FILES_ACCEL_PREFIX = "/protected-files"
    response = lw.client("dina").get(f"{V}files/{file.pk}")
    assert response["X-Accel-Redirect"] == f"/protected-files/{file.storage_key}"
    assert response.content == b""
    assert response["Content-Disposition"].startswith("attachment;")


def test_a_file_can_be_attached_once_and_only_by_its_uploader(lw: LeaveWorld) -> None:
    from orgflow.common.errors import ValidationFailed
    from orgflow.modules.leave import services as leave

    file, app = attach(lw)
    carol = lw.user("carol")
    for who, file_id in ((carol, file.pk),):  # attached already, and not carol's
        with pytest.raises(ValidationFailed):
            leave.apply(
                who.employee_id,
                {
                    "leave_type_id": str(lw.sick.pk),
                    "start_date": day(7),
                    "end_date": day(7),
                    "attachment_file_id": str(file_id),
                },
                user=who,
            )
    assert FileLink.objects.filter(file=file).count() == 1


def test_a_type_that_requires_an_attachment_refuses_applications_without_one(
    lw: LeaveWorld,
) -> None:
    from orgflow.common.errors import ValidationFailed
    from orgflow.modules.leave import services as leave

    leave.update_type(lw.sick.pk, {"requires_attachment": True})
    with pytest.raises(ValidationFailed) as info:
        lw.apply("dina", 0, leave_type=lw.sick)
    assert {d["code"] for d in info.value.details} == {"ATTACHMENT_REQUIRED"}


# --- purge -------------------------------------------------------------------------------------


def test_purge_removes_only_old_unlinked_uploads(
    lw: LeaveWorld, files_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from django.core.management import call_command

    old = FileObject.objects.get(pk=upload(lw).json()["id"])
    linked, _ = attach(lw)
    later = clock.now() + dt.timedelta(hours=25)
    monkeypatch.setattr(clock, "now", lambda: later)
    fresh = FileObject.objects.get(pk=upload(lw).json()["id"])
    out = io.StringIO()
    call_command("purge_unlinked_files", stdout=out)
    assert "Removed 1 unlinked file(s)." in out.getvalue()
    assert not FileObject.objects.filter(pk=old.pk).exists()
    assert not (files_dir / old.storage_key).exists()
    assert FileObject.objects.filter(pk__in=[linked.pk, fresh.pk]).count() == 2
    assert (files_dir / linked.storage_key).exists() and (files_dir / fresh.storage_key).exists()
    assert AuditEntry.objects.filter(action="file.purge", entity_id=str(old.pk)).exists()
    assert services.purge_unlinked() == 0


def test_an_unlinked_file_follows_its_purpose_module_too(lw: LeaveWorld) -> None:
    file_id = upload(lw, "dina").json()["id"]
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    response = lw.client("dina").get(f"{V}files/{file_id}")
    assert response.json()["error"]["code"] == "MODULE_DISABLED"
    assert lw.client("bob").get(f"{V}files/{file_id}").status_code == 404  # still no oracle
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    assert lw.client("dina").get(f"{V}files/{file_id}").status_code == 200


@pytest.mark.parametrize(("content", "key", "name", "content_type"), MEDIA)
def test_gif_video_and_audio_uploads_are_accepted(
    lw: LeaveWorld, content: bytes, key: str, name: str, content_type: str
) -> None:
    response = upload(lw, content=content, name=name, content_type="application/octet-stream")
    assert response.status_code == 201, response.content
    assert response.json()["content_type"] == content_type
    assert response.json()["previewable"] is True


def test_media_needs_a_matching_name_and_svg_and_programs_stay_refused(lw: LeaveWorld) -> None:
    gif = MEDIA[0][0]
    assert upload(lw, content=gif, name="a.pdf").json()["error"]["details"][0]["code"] == (
        "TYPE_MISMATCH"
    )
    for content, name in [
        (SVG, "a.svg"),
        (SVG, "a.png"),
        (b"MZ\x90\x00" + b"\x00" * 30, "a.mp4"),
        (b"\x7fELF" + b"\x00" * 30, "a.wav"),
    ]:
        response = upload(lw, content=content, name=name)
        assert response.status_code == 400, name
        # SVG is plain text to the sniffer: refused by name, and never shown inline as a picture.
        assert response.json()["error"]["details"][0]["code"] in (
            "TYPE_NOT_ALLOWED",
            "TYPE_MISMATCH",
        )
    assert upload(lw, content=SVG, name="a.txt").json()["previewable"] is False


def test_an_installation_can_leave_media_out(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_ALLOWED_TYPES = ("pdf", "png")
    assert upload(lw, content=MEDIA[0][0], name="a.gif").status_code == 400


def test_narrow_purposes_take_no_media() -> None:
    from orgflow.modules.files.policies import policy_for

    def media_allowed(purpose: str) -> bool:
        found = policy_for(purpose)
        assert found is not None
        return found.allow_media

    assert not media_allowed("payroll.import") and not media_allowed("payroll.payslip")
    assert media_allowed("documents.file") and media_allowed("leave.attachment")
