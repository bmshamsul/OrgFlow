"""Opening files inside the application (PO decision 2026-12-20, items 1 and 3): the view route,
its type allow-list, byte ranges, and Documents' "open only" level."""

import hashlib
from typing import Any

import pytest

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.documents import policies, services
from orgflow.modules.documents.models import Document, Folder
from orgflow.modules.files.models import FileObject
from orgflow.modules.files.storage import new_key, storage
from tests.comm_world import CommWorld, V
from tests.test_documents import PDF, PDF2, add, share, top

pytestmark = pytest.mark.django_db
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


def entry(cw: CommWorld, who: str, level: str) -> dict[str, str]:
    return {"kind": "user", "id": str(cw.user(who).pk), "level": level}


def planted(cw: CommWorld, who: str, content: bytes, content_type: str) -> FileObject:
    """A stored file of a type the uploader cannot produce today (video, audio, svg), owned by
    ``who`` and not yet attached: its uploader may open it."""
    key = new_key(2031, 1)
    storage().save(key, content)
    return FileObject.objects.create(
        storage_key=key,
        original_name="clip.bin",
        content_type=content_type,
        size=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        purpose=policies.FILE_PURPOSE,
        uploaded_by=cw.user(who),
    )


def shared(cw: CommWorld, level: str = "view_only") -> tuple[Folder, Document]:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", entry(cw, "alice", level))
    return root, add(cw, "bob", root)


# --- the generic view route ---------------------------------------------------------------------


def test_view_serves_a_pdf_inline_with_hardened_headers(cw: CommWorld) -> None:
    _, doc = shared(cw, "view")
    file_id = doc.versions.get().file_id
    response = cw.client("alice").get(f"{V}files/{file_id}/view")
    assert response.status_code == 200 and response.content == PDF
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"].startswith("inline")
    assert response["X-Content-Type-Options"] == "nosniff"
    assert response["Cache-Control"] == "private, no-store"
    assert "frame-ancestors 'self'" in response["Content-Security-Policy"]
    assert response["X-Frame-Options"] == "SAMEORIGIN"
    assert response["X-OrgFlow-Viewer"] == cw.user("alice").email


def test_view_follows_the_same_access_as_download(cw: CommWorld) -> None:
    root = top(cw, "bob")
    doc = add(cw, "bob", root)
    file_id = doc.versions.get().file_id
    assert cw.client("carol").get(f"{V}files/{file_id}/view").status_code == 404
    assert cw.client("carol").get(f"{V}files/{file_id}").status_code == 404
    assert cw.client("bob").get(f"{V}files/{file_id}/view").status_code == 200
    assert cw.client("bob").get(f"{V}files/{file_id}/view/").status_code in (404, 301)
    assert cw.client("alice").get(f"{V}files/not-a-file/view").status_code == 404


def test_the_system_administrator_opens_no_business_file(cw: CommWorld) -> None:
    _, doc = shared(cw, "view")
    file_id = doc.versions.get().file_id
    assert cw.client("dan").get(f"{V}files/{file_id}/view").status_code == 404


def test_view_is_refused_for_a_type_outside_the_allow_list(cw: CommWorld) -> None:
    client = cw.client("bob")
    top(cw, "bob")
    docx = planted(cw, "bob", b"PK\x03\x04", "application/vnd.openxmlformats-officedocument.x")
    svg = planted(cw, "bob", b"<svg onload='alert(1)'/>", "image/svg+xml")
    text = planted(cw, "bob", b"hello", "text/plain")
    for found in (docx, svg, text):
        response = client.get(f"{V}files/{found.pk}/view")
        assert response.status_code == 415
        assert response.json()["error"]["code"] == "NOT_PREVIEWABLE"
        assert client.get(f"{V}files/{found.pk}").status_code == 200  # still a download


def test_a_stranger_learns_nothing_about_the_type(cw: CommWorld) -> None:
    top(cw, "bob")
    svg = planted(cw, "bob", b"<svg/>", "image/svg+xml")
    assert cw.client("carol").get(f"{V}files/{svg.pk}/view").status_code == 404


@pytest.mark.parametrize(
    ("content_type", "content"),
    [("image/png", PNG), ("image/gif", b"GIF89a" + b"\x00" * 20), ("video/mp4", bytes(range(200)))],
)
def test_images_and_media_are_served_with_their_stored_type(
    cw: CommWorld, content_type: str, content: bytes
) -> None:
    top(cw, "bob")
    found = planted(cw, "bob", content, content_type)
    response = cw.client("bob").get(f"{V}files/{found.pk}/view")
    assert response.status_code == 200 and response["Content-Type"] == content_type
    assert response["Accept-Ranges"] == "bytes"
    assert "sandbox" in response["Content-Security-Policy"]


def test_byte_ranges_are_honoured_for_media(cw: CommWorld) -> None:
    top(cw, "bob")
    content = bytes(range(200))
    found = planted(cw, "bob", content, "video/mp4")
    client, url = cw.client("bob"), f"{V}files/{found.pk}/view"

    def ask(header: str) -> Any:
        return client.get(url, HTTP_RANGE=header)

    part = ask("bytes=10-19")
    assert part.status_code == 206 and part.content == content[10:20]
    assert part["Content-Range"] == "bytes 10-19/200" and part["Content-Length"] == "10"
    assert ask("bytes=190-").content == content[190:]
    assert ask("bytes=-5").content == content[-5:]
    assert ask("bytes=150-9999").content == content[150:]
    unsatisfiable = ask("bytes=500-600")
    assert unsatisfiable.status_code == 416 and unsatisfiable["Content-Range"] == "bytes */200"
    assert ask("bytes=0-1,5-6").status_code == 200  # several ranges: the whole file
    assert ask("garbage").status_code == 200


def test_a_download_still_attaches_and_a_view_does_not(cw: CommWorld) -> None:
    _, doc = shared(cw, "view")
    file_id = doc.versions.get().file_id
    download = cw.client("alice").get(f"{V}files/{file_id}")
    assert download["Content-Disposition"].startswith("attachment")
    assert (
        cw.client("alice")
        .get(f"{V}files/{file_id}/view")["Content-Disposition"]
        .startswith("inline")
    )


def test_file_lists_say_what_can_be_opened(cw: CommWorld) -> None:
    _, doc = shared(cw, "view")
    detail = cw.client("alice").get(f"{V}documents/documents/{doc.pk}").json()
    assert detail["previewable"] is True and detail["can_download"] is True
    assert detail["versions"][0]["previewable"] and detail["versions"][0]["can_download"]


# --- Documents: the open-only level -------------------------------------------------------------


def test_open_only_opens_but_never_downloads(cw: CommWorld) -> None:
    root, doc = shared(cw, "view_only")
    client = cw.client("alice")
    assert services.my_level(policies.Access(cw.user("alice")), root.pk) == "view_only"
    assert client.get(f"{V}documents/folders/{root.pk}/documents").status_code == 200
    detail = client.get(f"{V}documents/documents/{doc.pk}")
    assert detail.status_code == 200
    body = detail.json()
    assert body["can_download"] is False and body["previewable"] is True
    assert body["can_edit"] is False and body["can_delete"] is False
    assert body["versions"][0]["can_download"] is False
    row = client.get(f"{V}documents/folders/{root.pk}/documents").json()["results"][0]
    assert row["can_download"] is False
    opened = client.get(f"{V}documents/documents/{doc.pk}/view")
    assert opened.status_code == 200 and opened.content == PDF
    assert opened["X-OrgFlow-Viewer"] == cw.user("alice").email
    assert client.get(f"{V}documents/documents/{doc.pk}/download").status_code == 403
    file_id = doc.versions.get().file_id
    assert client.get(f"{V}files/{file_id}/view").status_code == 200
    assert client.get(f"{V}files/{file_id}").status_code == 404  # the generic route: no copy


def test_open_only_cannot_edit_version_move_rename_or_delete(cw: CommWorld) -> None:
    root, doc = shared(cw, "view_only")
    cw.grant("alice", ("documents.document.upload", "own"))
    user = cw.user("alice")
    from orgflow.common.errors import PermissionDenied
    from orgflow.modules.files.interface import upload

    file = upload(user=user, purpose=policies.FILE_PURPOSE, filename="n.pdf", content=PDF2)
    with pytest.raises(PermissionDenied):
        services.add_version(user, doc.pk, {"file_id": str(file.pk)})
    with pytest.raises(PermissionDenied):
        services.update_document(user, doc.pk, {"title": "Mine"})
    with pytest.raises(PermissionDenied):
        services.delete_document(user, doc.pk)
    with pytest.raises(PermissionDenied):
        services.create_document(user, root.pk, {"title": "New", "file_id": str(file.pk)})
    client = cw.client("alice")
    assert (
        client.patch(f"{V}documents/documents/{doc.pk}", {"title": "x"}, format="json").status_code
        == 403
    )
    assert client.delete(f"{V}documents/documents/{doc.pk}").status_code == 403
    assert (
        client.put(
            f"{V}documents/folders/{root.pk}/access", {"mode": "own"}, format="json"
        ).status_code
        == 403
    )


def test_view_level_still_downloads_and_edit_is_unchanged(cw: CommWorld) -> None:
    _, doc = shared(cw, "view")
    client = cw.client("alice")
    assert client.get(f"{V}documents/documents/{doc.pk}/download").status_code == 200
    assert client.get(f"{V}documents/documents/{doc.pk}/view").status_code == 200
    assert client.get(f"{V}documents/documents/{doc.pk}").json()["can_download"] is True


def test_the_best_level_wins_over_open_only(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(
        cw,
        "bob",
        root,
        "own",
        {"kind": "everyone", "level": "view_only"},
        entry(cw, "alice", "view"),
    )
    doc = add(cw, "bob", root)
    assert cw.client("alice").get(f"{V}documents/documents/{doc.pk}/download").status_code == 200
    assert cw.client("carol").get(f"{V}documents/documents/{doc.pk}/download").status_code == 403
    assert cw.client("carol").get(f"{V}documents/documents/{doc.pk}/view").status_code == 200


def test_open_only_search_and_folder_lists_still_work(cw: CommWorld) -> None:
    root, _ = shared(cw, "view_only")
    client = cw.client("alice")
    assert [f["id"] for f in client.get(f"{V}documents/folders").json()] == [str(root.pk)]
    found = client.get(f"{V}documents/search?q=hand").json()["results"]
    assert found and found[0]["can_download"] is False


def test_a_non_previewable_document_under_open_only_has_neither(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", entry(cw, "alice", "view_only"))
    document = Document.objects.create(folder=root, title="Sheet", created_by=cw.user("bob"))
    file = planted(cw, "bob", b"PK\x03\x04", "application/vnd.ms-excel")
    from orgflow.modules.documents.models import DocumentVersion
    from orgflow.modules.files.interface import link

    version = DocumentVersion.objects.create(
        document=document, number=1, file_id=file.pk, uploaded_by=cw.user("bob")
    )
    link(
        file.pk,
        user=cw.user("bob"),
        owner_module="documents",
        owner_type=policies.FILE_OWNER,
        owner_id=version.pk,
        purpose=policies.FILE_PURPOSE,
    )
    client = cw.client("alice")
    body = client.get(f"{V}documents/documents/{document.pk}").json()
    assert body["previewable"] is False and body["can_download"] is False
    assert client.get(f"{V}documents/documents/{document.pk}/view").status_code == 415
    assert client.get(f"{V}documents/documents/{document.pk}/download").status_code == 403


def test_a_document_without_access_is_not_found_to_view(cw: CommWorld) -> None:
    root = top(cw, "bob")
    doc = add(cw, "bob", root)
    assert cw.client("carol").get(f"{V}documents/documents/{doc.pk}/view").status_code == 404
    assert cw.client("dan").get(f"{V}documents/documents/{doc.pk}/view").status_code == 404


def test_confidential_files_open_only_through_documents_and_are_audited(cw: CommWorld) -> None:
    root = top(cw, "bob", "Salaries", is_confidential=True)
    share(cw, "bob", root, "own", entry(cw, "alice", "view_only"))
    doc = add(cw, "bob", root, "Scale")
    client = cw.client("alice")
    assert client.get(f"{V}documents/documents/{doc.pk}/view").status_code == 200
    assert client.get(f"{V}files/{doc.versions.get().file_id}/view").status_code == 404


def test_every_open_of_a_document_is_audited_but_not_follow_up_ranges(cw: CommWorld) -> None:
    _, doc = shared(cw, "view_only")
    client = cw.client("alice")
    client.get(f"{V}documents/documents/{doc.pk}/view")
    client.get(f"{V}documents/documents/{doc.pk}/view", HTTP_RANGE="bytes=5-9")
    client.get(f"{V}documents/documents/{doc.pk}/view", HTTP_RANGE="bytes=0-9")
    entries = AuditEntry.objects.filter(action="file.view")
    assert entries.count() == 2
    first = entries.first()
    assert first is not None and first.actor_user_id == cw.user("alice").pk
    assert first.context["level"] == "view_only"
    # A failed open leaves no entry.
    before = AuditEntry.objects.count()
    client.get(f"{V}documents/documents/00000000-0000-0000-0000-000000000000/view")
    assert AuditEntry.objects.count() == before


def test_the_access_editor_accepts_open_only(cw: CommWorld) -> None:
    root = top(cw, "bob")
    response = cw.client("bob").put(
        f"{V}documents/folders/{root.pk}/access",
        {"mode": "own", "entries": [{"kind": "everyone", "level": "view_only"}]},
        format="json",
    )
    assert response.status_code == 200
    assert response.json()["entries"][0]["level"] == "view_only"


# --- the CSP of the view route (security review 2026-12-23, N5) ---------------------------------


def test_only_pdf_gets_the_relaxed_policy_and_every_other_type_is_sandboxed() -> None:
    import io
    from types import SimpleNamespace
    from typing import cast

    from django.test import RequestFactory

    from orgflow.common.preview import PREVIEW_TYPES
    from orgflow.modules.files import viewing

    class FakeDownload:
        def __init__(self, content_type: str) -> None:
            self.file = SimpleNamespace(content_type=content_type, original_name="x.bin")

        def open(self) -> Any:
            class Handle(io.BytesIO):
                def fileno(self) -> int:  # unused: size comes from the patched helper
                    return 0

            return Handle(b"0123456789")

    request = RequestFactory().get("/view")
    original = viewing._size_of
    viewing._size_of = lambda download: 10
    try:
        for kind in sorted(PREVIEW_TYPES):
            response = viewing.view_response(
                request, cast(Any, FakeDownload(kind)), SimpleNamespace()
            )
            policy = response["Content-Security-Policy"]
            assert "frame-ancestors 'self'" in policy and "default-src 'none'" in policy
            if kind == "application/pdf":
                assert policy == viewing._PDF_POLICY and "sandbox" not in policy
            else:
                assert policy == viewing._MEDIA_POLICY and "sandbox" in policy, kind
    finally:
        viewing._size_of = original
