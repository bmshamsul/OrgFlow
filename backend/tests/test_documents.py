"""Documents: folders, access that flows down and can be overridden, the department default, the
administration right, versions, confidential downloads, search and the records."""

from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common.errors import (
    DependencyViolation,
    NotFound,
    PermissionDenied,
    ValidationFailed,
)
from orgflow.modules.accounts.models import Role, UserRole
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.documents import policies, services
from orgflow.modules.documents.models import Document, Folder
from orgflow.modules.files.interface import upload
from tests.comm_world import CommWorld, V

pytestmark = pytest.mark.django_db
CREATE = "documents.folder.create"
UPLOAD = "documents.document.upload"
ADMIN = "documents.admin.manage"
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PDF2 = b"%PDF-1.4\n2 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def able(cw: CommWorld, *names: str) -> None:
    for name in names:
        cw.grant(name, (CREATE, "organization"), (UPLOAD, "own"))


def top(cw: CommWorld, who: str, name: str = "Policies", **extra: Any) -> Folder:
    able(cw, who)
    return services.create_folder(cw.user(who), {"name": name, **extra})


def sub(cw: CommWorld, who: str, parent: Folder, name: str = "Inside", **extra: Any) -> Folder:
    return services.create_folder(
        cw.user(who), {"name": name, "parent_id": str(parent.pk), **extra}
    )


def add(
    cw: CommWorld, who: str, folder: Folder, title: str = "Handbook", content: bytes = PDF
) -> Document:
    user = cw.user(who)
    file = upload(user=user, purpose=policies.FILE_PURPOSE, filename="file.pdf", content=content)
    return services.create_document(user, folder.pk, {"title": title, "file_id": str(file.pk)})


def share(
    cw: CommWorld, who: str, folder: Folder, mode: str = "own", *entries: dict[str, str]
) -> None:
    services.set_access(cw.user(who), folder.pk, {"mode": mode, "entries": list(entries)})


def level(cw: CommWorld, who: str, folder: Folder) -> str:
    return services.my_level(policies.Access(cw.user(who)), folder.pk)


def can_list(cw: CommWorld, who: str, folder: Folder) -> bool:
    found = cw.client(who).get(f"{V}documents/folders/{folder.pk}/documents")
    return bool(found.status_code == 200)


# --- folders ------------------------------------------------------------------------------------


def test_who_may_make_folders(cw: CommWorld) -> None:
    with pytest.raises(PermissionDenied):
        services.create_folder(cw.user("alice"), {"name": "X"})
    cw.grant("dina", (CREATE, "department"))  # Mobile
    mobile = str(cw.dept("Mobile").pk)
    assert services.create_folder(
        cw.user("dina"), {"name": "Mobile docs", "department_id": mobile}
    ).department_id
    with pytest.raises(ValidationFailed):  # a top-level folder needs one of her departments
        services.create_folder(cw.user("dina"), {"name": "Loose"})
    with pytest.raises(ValidationFailed):
        services.create_folder(
            cw.user("dina"), {"name": "Finance docs", "department_id": str(cw.dept("Finance").pk)}
        )
    assert top(cw, "bob", "Company").access_mode == "own"


def test_names_are_unique_within_a_folder_and_a_subfolder_follows_its_parent(cw: CommWorld) -> None:
    root = top(cw, "bob")
    with pytest.raises(ValidationFailed):
        services.create_folder(cw.user("bob"), {"name": "policies"})
    child = sub(cw, "bob", root, "Leave")
    assert child.access_mode == "inherit"
    with pytest.raises(ValidationFailed):
        sub(cw, "bob", root, "LEAVE")
    assert sub(cw, "bob", child, "Leave")  # the same name one level down is fine


def test_a_subfolder_needs_edit_access_to_its_parent(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "view"})
    able(cw, "alice")
    with pytest.raises(PermissionDenied):
        sub(cw, "alice", root)
    share(cw, "bob", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"})
    assert sub(cw, "alice", root)
    able(cw, "carol")
    with pytest.raises(NotFound):
        sub(cw, "carol", root)


def test_only_an_empty_folder_is_deleted_by_someone_who_manages_it(cw: CommWorld) -> None:
    root = top(cw, "bob")
    child = sub(cw, "bob", root)
    with pytest.raises(DependencyViolation):
        services.delete_folder(cw.user("bob"), root.pk)
    add(cw, "bob", child)
    with pytest.raises(DependencyViolation):
        services.delete_folder(cw.user("bob"), child.pk)
    empty = sub(cw, "bob", root, "Empty")
    share(cw, "bob", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"})
    with pytest.raises(PermissionDenied):
        services.delete_folder(cw.user("alice"), empty.pk)
    services.delete_folder(cw.user("bob"), empty.pk)
    assert not Folder.objects.filter(pk=empty.pk).exists()


# --- access: the levels, the subjects, inheritance ----------------------------------------------


def test_levels_decide_what_a_person_may_do(cw: CommWorld) -> None:
    root = top(cw, "bob")
    users = {"alice": "view", "carol": "edit", "dina": "manage"}
    share(
        cw,
        "bob",
        root,
        "own",
        *({"kind": "user", "id": str(cw.user(n).pk), "level": lv} for n, lv in users.items()),
    )
    able(cw, "alice", "carol", "dina")
    doc = add(cw, "bob", root)
    assert {n: level(cw, n, root) for n in users} == users
    assert level(cw, "bob", root) == "manage" and level(cw, "fin", root) == ""
    for who in users:
        assert can_list(cw, who, root)
        assert cw.client(who).get(f"{V}documents/documents/{doc.pk}/download").status_code == 200
    assert not can_list(cw, "fin", root)
    with pytest.raises(PermissionDenied):  # view only
        add(cw, "alice", root, "Mine")
    assert add(cw, "carol", root, "Edited")
    with pytest.raises(PermissionDenied):  # edit cannot change access
        share(cw, "carol", root, "own")
    share(
        cw, "dina", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"}
    )
    assert level(cw, "alice", root) == "edit" and level(cw, "carol", root) == ""


@pytest.mark.parametrize(
    ("entry", "who", "outside"),
    [
        ({"kind": "department", "name": "Engineering"}, "dina", "fin"),  # a sub-department
        ({"kind": "department", "name": "Backend"}, "carol", "dina"),
        ({"kind": "branch", "name": "Plant"}, "carol", "alice"),
        ({"kind": "everyone"}, "fin", None),
    ],
)
def test_subjects_of_an_access_entry(
    cw: CommWorld, entry: dict[str, str], who: str, outside: str | None
) -> None:
    root = top(cw, "bob")
    row = {"kind": entry["kind"], "level": "view"}
    if entry["kind"] == "department":
        row["id"] = str(cw.dept(entry["name"]).pk)
    if entry["kind"] == "branch":
        row["id"] = str(cw.branch(entry["name"]).pk)
    share(cw, "bob", root, "own", row)
    assert level(cw, who, root) == "view"
    if outside:
        assert level(cw, outside, root) == ""


def test_an_access_level_is_a_subject(cw: CommWorld) -> None:
    root = top(cw, "bob")
    role = Role.objects.create(name="Auditors")
    UserRole.objects.create(user=cw.user("fin"), role=role)
    share(cw, "bob", root, "own", {"kind": "role", "id": str(role.pk), "level": "view"})
    assert level(cw, "fin", root) == "view" and level(cw, "alice", root) == ""
    role.is_active = False
    role.save()
    assert level(cw, "fin", root) == ""


def test_the_highest_level_among_a_persons_entries_counts(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(
        cw,
        "bob",
        root,
        "own",
        {"kind": "everyone", "level": "view"},
        {"kind": "department", "id": str(cw.dept("Backend").pk), "level": "edit"},
    )
    assert level(cw, "carol", root) == "edit" and level(cw, "dina", root) == "view"


def test_access_flows_down_until_a_subfolder_sets_its_own(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(
        cw, "bob", root, "own", {"kind": "department", "id": str(cw.dept("HR").pk), "level": "view"}
    )
    child = sub(cw, "bob", root)
    grandchild = sub(cw, "bob", child, "Deeper")
    assert level(cw, "bob", grandchild) == "manage"
    assert all(level(cw, "bob", f) for f in (root, child, grandchild))
    # Alice has nothing at the root, so nothing below it.
    assert not can_list(cw, "alice", grandchild)
    # The subfolder overrides: only Alice, and the folder above no longer applies to it.
    share(
        cw, "bob", child, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"}
    )
    assert level(cw, "alice", child) == "edit" and level(cw, "alice", grandchild) == "edit"
    assert level(cw, "alice", root) == ""
    assert level(cw, "carol", child) == ""
    # Going back to following the folder above removes the override.
    share(cw, "bob", child, "inherit")
    assert level(cw, "alice", child) == "" and child.access.count() == 0
    with pytest.raises(ValidationFailed):
        share(cw, "bob", root, "inherit")  # a top-level folder has its own access


def test_the_department_default_gives_view_to_its_members(cw: CommWorld) -> None:
    root = top(cw, "bob", "Engineering", department_id=str(cw.dept("Engineering").pk))
    child = sub(cw, "bob", root)
    for who in ("alice", "carol", "dina"):  # Engineering and its sub-departments
        assert level(cw, who, root) == "view" and level(cw, who, child) == "view"
    assert level(cw, "fin", root) == "" and level(cw, "bob", root) == "manage"
    with pytest.raises(PermissionDenied):
        add(cw, "alice", root)  # view only
    # The default does not reach a subfolder that sets its own access.
    share(cw, "bob", child, "own")
    assert level(cw, "carol", child) == ""
    # Nor does it outlive the department being changed.
    services.update_folder(cw.user("bob"), root.pk, {"department_id": str(cw.dept("Finance").pk)})
    assert level(cw, "carol", root) == "" and level(cw, "fin", root) == "view"


def test_entries_are_checked(cw: CommWorld) -> None:
    root = top(cw, "bob")
    ghost = "00000000-0000-4000-8000-000000000000"
    bad = (
        {"kind": "everyone", "level": "manage"},
        {"kind": "user", "id": ghost, "level": "view"},
        {"kind": "department", "level": "view"},
        {"kind": "user", "id": str(cw.user("alice").pk), "level": "own"},
        {"kind": "planet", "id": ghost, "level": "view"},
    )
    for entry in bad:
        with pytest.raises(ValidationFailed):
            share(cw, "bob", root, "own", entry)
    mine = {"kind": "user", "id": str(cw.user("alice").pk), "level": "view"}
    with pytest.raises(ValidationFailed):
        share(cw, "bob", root, "own", mine, mine)
    with pytest.raises(ValidationFailed):
        services.set_access(cw.user("bob"), root.pk, {"mode": "sideways"})


def test_access_changes_are_audited_as_security_entries(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", {"kind": "everyone", "level": "view"})
    entry = AuditEntry.objects.get(action="folder.set_access")
    assert entry.severity == "security" and entry.actor_user_id == cw.user("bob").pk
    assert "everyone" in str(entry.changes)


def test_a_department_change_and_a_move_out_of_a_confidential_folder_are_security_entries(
    cw: CommWorld,
) -> None:
    root = top(cw, "bob", "Open")
    safe = top(cw, "bob", "Salaries", is_confidential=True)
    services.update_folder(cw.user("bob"), root.pk, {"name": "Open two"})
    assert not AuditEntry.objects.filter(action="folder.update", severity="security").exists()
    services.update_folder(
        cw.user("bob"), root.pk, {"department_id": str(cw.dept("Engineering").pk)}
    )
    assert AuditEntry.objects.filter(action="folder.update", severity="security").count() == 1
    doc = add(cw, "bob", safe, "Pay list")
    services.update_document(cw.user("bob"), doc.pk, {"title": "Pay list 2"})
    assert not AuditEntry.objects.filter(action="document.update", severity="security").exists()
    services.update_document(cw.user("bob"), doc.pk, {"folder_id": str(root.pk)})
    entry = AuditEntry.objects.get(action="document.update", severity="security")
    assert entry.actor_user_id == cw.user("bob").pk


def test_moving_out_of_a_subfolder_of_a_confidential_folder_is_a_security_entry(
    cw: CommWorld,
) -> None:
    root = top(cw, "bob", "Price lists", is_confidential=True)
    child = sub(cw, "bob", root, "2031")
    ordinary = top(cw, "bob", "Notes")
    doc = add(cw, "bob", child, "Scale")
    services.update_document(cw.user("bob"), doc.pk, {"folder_id": str(root.pk)})
    assert not AuditEntry.objects.filter(action="document.update", severity="security").exists()
    services.update_document(cw.user("bob"), doc.pk, {"folder_id": str(child.pk)})
    services.update_document(cw.user("bob"), doc.pk, {"folder_id": str(ordinary.pk)})
    entry = AuditEntry.objects.get(action="document.update", severity="security")
    assert entry.entity_id == str(doc.pk)


# --- the administration right -------------------------------------------------------------------


def test_the_administration_right_fixes_access_without_reading(cw: CommWorld) -> None:
    root = top(cw, "bob", "HR only")
    doc = add(cw, "bob", root)
    cw.grant("fin", (ADMIN, "organization"))
    admin = cw.client("fin")
    listed = admin.get(f"{V}documents/folders").json()
    assert [f["name"] for f in listed] == ["HR only"] and listed[0]["can_read"] is False
    detail = admin.get(f"{V}documents/folders/{root.pk}").json()
    assert detail["can_set_access"] is True and detail["entries"] == []
    assert admin.get(f"{V}documents/folders/{root.pk}/documents").status_code == 404
    assert admin.get(f"{V}documents/documents/{doc.pk}").status_code == 404
    assert admin.get(f"{V}documents/documents/{doc.pk}/download").status_code == 404
    assert admin.get(f"{V}documents/search?q=hand").json()["count"] == 0
    changed = admin.put(
        f"{V}documents/folders/{root.pk}/access",
        {
            "mode": "own",
            "entries": [{"kind": "user", "id": str(cw.user("alice").pk), "level": "view"}],
        },
        format="json",
    )
    assert changed.status_code == 200
    assert cw.client("alice").get(f"{V}documents/documents/{doc.pk}").status_code == 200
    assert AuditEntry.objects.filter(
        action="folder.set_access", actor_user_id=cw.user("fin").pk
    ).exists()


def test_the_system_administrator_sees_no_folders(cw: CommWorld) -> None:
    root = top(cw, "bob")
    add(cw, "bob", root)
    dan = cw.client("dan")
    assert dan.get(f"{V}documents/folders").json() == []
    assert dan.get(f"{V}documents/folders/{root.pk}").status_code == 404
    assert dan.get(f"{V}documents/search?q=hand").json()["count"] == 0


def test_without_access_a_folder_is_not_found(cw: CommWorld) -> None:
    root = top(cw, "bob")
    doc = add(cw, "bob", root)
    client = cw.client("carol")
    assert client.get(f"{V}documents/folders/{root.pk}").status_code == 404
    assert client.get(f"{V}documents/folders?parent={root.pk}").status_code == 404
    assert client.get(f"{V}documents/documents/{doc.pk}").status_code == 404
    assert (
        client.patch(f"{V}documents/folders/{root.pk}", {"name": "x"}, format="json").status_code
        == 404
    )
    assert client.delete(f"{V}documents/documents/{doc.pk}").status_code == 404
    assert client.get(f"{V}documents/folders/not-an-id").status_code == 404


# --- listing and searching ----------------------------------------------------------------------


def test_listing_shows_what_the_person_may_open_and_folders_shared_below_a_hidden_parent(
    cw: CommWorld,
) -> None:
    hidden = top(cw, "bob", "Hidden")
    shared = sub(cw, "bob", hidden, "Shared with Alice")
    sub(cw, "bob", hidden, "Not shared")
    share(
        cw, "bob", shared, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "view"}
    )
    other = top(cw, "bob", "For everyone")
    share(cw, "bob", other, "own", {"kind": "everyone", "level": "view"})
    alice = cw.client("alice")
    names = [f["name"] for f in alice.get(f"{V}documents/folders").json()]
    assert names == ["For everyone", "Shared with Alice"]
    assert alice.get(f"{V}documents/folders?parent={other.pk}").json() == []
    inside = [
        f["name"] for f in cw.client("bob").get(f"{V}documents/folders?parent={hidden.pk}").json()
    ]
    assert inside == ["Not shared", "Shared with Alice"]
    detail = alice.get(f"{V}documents/folders/{shared.pk}").json()
    assert detail["path"] == [] and detail["my_level"] == "view" and "entries" not in detail


def test_search_finds_titles_in_readable_folders_only(cw: CommWorld) -> None:
    open_folder, closed = top(cw, "bob", "Open"), top(cw, "bob", "Closed")
    share(cw, "bob", open_folder, "own", {"kind": "everyone", "level": "view"})
    add(cw, "bob", open_folder, "Budget plan")
    add(cw, "bob", closed, "Budget secrets")
    found = cw.client("alice").get(f"{V}documents/search?q=budget").json()
    assert [d["title"] for d in found["results"]] == ["Budget plan"]
    assert found["results"][0]["folder"] == "Open"
    both = cw.client("bob").get(f"{V}documents/search?q=budget").json()
    assert both["count"] == 2
    assert cw.client("alice").get(f"{V}documents/search?q=b").status_code == 400


# --- documents and versions ---------------------------------------------------------------------


def test_versions_keep_the_history_and_the_current_one_is_downloaded(cw: CommWorld) -> None:
    root = top(cw, "bob")
    doc = add(cw, "bob", root, "Policy", PDF)
    user = cw.user("bob")
    second = upload(user=user, purpose=policies.FILE_PURPOSE, filename="v2.pdf", content=PDF2)
    version = services.add_version(user, doc.pk, {"file_id": str(second.pk), "note": "Fixed typos"})
    assert version.number == 2
    detail = cw.client("bob").get(f"{V}documents/documents/{doc.pk}").json()
    assert [v["number"] for v in detail["versions"]] == [2, 1] and detail["current_number"] == 2
    assert (
        detail["versions"][0]["note"] == "Fixed typos" and detail["versions"][0]["name"] == "v2.pdf"
    )
    assert detail["versions"][1]["size"] == len(PDF)
    client = cw.client("bob")
    assert client.get(f"{V}documents/documents/{doc.pk}/download").content == PDF2
    assert client.get(f"{V}documents/documents/{doc.pk}/download?version=1").content == PDF
    assert client.get(f"{V}documents/documents/{doc.pk}/download?version=9").status_code == 404
    assert client.get(f"{V}documents/documents/{doc.pk}/download?version=x").status_code == 400
    response = client.get(f"{V}documents/documents/{doc.pk}/download")
    assert (
        "attachment" in response["Content-Disposition"]
        and response["X-Content-Type-Options"] == "nosniff"
    )


def test_an_upload_is_used_once_and_only_by_its_uploader(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"})
    able(cw, "alice")
    file = upload(user=cw.user("bob"), purpose=policies.FILE_PURPOSE, filename="a.pdf", content=PDF)
    with pytest.raises(ValidationFailed):
        services.create_document(
            cw.user("alice"), root.pk, {"title": "Stolen", "file_id": str(file.pk)}
        )
    services.create_document(cw.user("bob"), root.pk, {"title": "Mine", "file_id": str(file.pk)})
    with pytest.raises(ValidationFailed):
        services.create_document(
            cw.user("bob"), root.pk, {"title": "Again", "file_id": str(file.pk)}
        )
    with pytest.raises(PermissionDenied):
        upload(user=cw.user("carol"), purpose=policies.FILE_PURPOSE, filename="b.pdf", content=PDF)
    with pytest.raises(ValidationFailed):
        services.create_document(cw.user("bob"), root.pk, {"title": "", "file_id": str(file.pk)})


def test_a_file_follows_the_folder_it_is_in(cw: CommWorld) -> None:
    root = top(cw, "bob")
    share(cw, "bob", root, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "view"})
    doc = add(cw, "bob", root)
    version = doc.versions.get()
    assert cw.client("alice").get(f"{V}files/{version.file_id}").status_code == 200
    assert cw.client("carol").get(f"{V}files/{version.file_id}").status_code == 404
    services.set_access(cw.user("bob"), root.pk, {"mode": "own", "entries": []})
    assert cw.client("alice").get(f"{V}files/{version.file_id}").status_code == 404


def test_rename_move_and_delete(cw: CommWorld) -> None:
    one, two = top(cw, "bob", "One"), top(cw, "bob", "Two")
    share(cw, "bob", one, "own", {"kind": "user", "id": str(cw.user("alice").pk), "level": "edit"})
    able(cw, "alice")
    doc = add(cw, "alice", one, "Draft")
    assert services.update_document(cw.user("alice"), doc.pk, {"title": "Final"}).title == "Final"
    with pytest.raises(NotFound):  # Alice cannot see the other folder
        services.update_document(cw.user("alice"), doc.pk, {"folder_id": str(two.pk)})
    moved = services.update_document(cw.user("bob"), doc.pk, {"folder_id": str(two.pk)})
    assert moved.folder_id == two.pk
    with pytest.raises(NotFound):  # moved out of Alice's sight
        services.update_document(cw.user("alice"), doc.pk, {"title": "x"})
    mine = add(cw, "alice", one, "Mine")
    other = add(cw, "bob", one, "Bob's")
    with pytest.raises(PermissionDenied):  # edit may remove only what they uploaded
        services.delete_document(cw.user("alice"), other.pk)
    services.delete_document(cw.user("alice"), mine.pk)
    services.delete_document(cw.user("bob"), other.pk)
    assert cw.client("bob").get(f"{V}documents/documents/{mine.pk}").status_code == 404
    assert cw.client("bob").get(f"{V}files/{mine.versions.get().file_id}").status_code == 404
    assert cw.client("bob").get(f"{V}documents/folders/{one.pk}/documents").json()["count"] == 0


# --- confidential folders -----------------------------------------------------------------------


def test_downloads_from_a_confidential_folder_are_audited(cw: CommWorld) -> None:
    root = top(cw, "bob", "Salaries", is_confidential=True)
    child = sub(cw, "bob", root, "2031")
    ordinary = top(cw, "bob", "Notes")
    doc, deep, plain = (
        add(cw, "bob", root, "Scale"),
        add(cw, "bob", child, "Raises"),
        add(cw, "bob", ordinary, "Memo"),
    )
    client = cw.client("bob")
    assert child.is_confidential is False  # it is the folder above that makes it so
    for target in (doc, deep, plain):
        assert client.get(f"{V}documents/documents/{target.pk}/download").status_code == 200
    entries = AuditEntry.objects.filter(action="document.download").order_by("at")
    assert {e.entity_id for e in entries} == {str(doc.pk), str(deep.pk)}
    entry = entries.get(entity_id=str(doc.pk))
    assert entry.actor_user_id == cw.user("bob").pk
    assert entry.context["version"] == 1 and entry.context["folder_id"] == str(root.pk)
    # The generic file route cannot be used to avoid the entry.
    file_id = doc.versions.get().file_id
    assert client.get(f"{V}files/{file_id}").status_code == 404
    assert client.get(f"{V}files/{plain.versions.get().file_id}").status_code == 200
    services.update_folder(cw.user("bob"), root.pk, {"is_confidential": False})
    assert client.get(f"{V}files/{file_id}").status_code == 200
    assert AuditEntry.objects.filter(action="folder.update", severity="security").exists()


# --- records, cost, gates -----------------------------------------------------------------------


def test_versions_are_append_only_for_the_runtime_role(settings: Any) -> None:
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT has_table_privilege(%s, 'documents_documentversion', 'UPDATE'), "
            "has_table_privilege(%s, 'documents_documentversion', 'DELETE'), "
            "has_table_privilege(%s, 'documents_documentversion', 'INSERT')",
            [settings.ORGFLOW_DB_APP_ROLE] * 3,
        )
        assert cursor.fetchone() == (False, False, True)


def test_the_lists_run_the_same_queries_however_much_there_is(cw: CommWorld) -> None:
    root = top(cw, "bob", "Library")
    share(cw, "bob", root, "own", {"kind": "everyone", "level": "view"})
    client = cw.client("alice")
    folder = sub(cw, "bob", root, "Docs")
    add(cw, "bob", folder, "First")

    def count(path: str) -> int:
        client.get(path)
        with CaptureQueriesContext(connection) as queries:
            assert client.get(path).status_code == 200
        return len(queries)

    paths = (
        f"{V}documents/folders",
        f"{V}documents/folders?parent={root.pk}",
        f"{V}documents/folders/{folder.pk}/documents",
        f"{V}documents/search?q=fi",
    )
    few = [count(p) for p in paths]
    for i in range(6):
        extra = sub(cw, "bob", root, f"More {i}")
        add(cw, "bob", folder, f"Doc {i} first")
        add(cw, "bob", extra, f"Other {i} first")
    assert [count(p) for p in paths] == few


def test_the_gates_apply(cw: CommWorld) -> None:
    from orgflow.common.errors import FeatureDisabled
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    root = top(cw, "bob")
    module_services.set_feature("documents.sharing", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        share(cw, "bob", root, "own")
    module_services.set_module("documents", False, actor=SYSTEM_ACTOR)
    assert cw.client("bob").get(f"{V}documents/folders").status_code == 403


# --- the Owner and superiors (PO decision 2026-12-21) -------------------------------------------
# The reporting line of the test world: dina reports to carol, carol to alice; bob and fin are
# peers of nobody in that line. dan is the system administrator.


def make_owner(cw: CommWorld, who: str) -> None:
    from orgflow.modules.accounts.authorization import forget
    from orgflow.modules.accounts.authorization import owner_role as built_in_owner

    UserRole.objects.create(user=cw.w.users[who], role=built_in_owner())
    forget(cw.w.users[who])


def test_an_owner_manages_every_folder_even_a_confidential_one(cw: CommWorld) -> None:
    root = top(cw, "dina", "Secret", is_confidential=True)
    doc = add(cw, "dina", root)
    make_owner(cw, "bob")
    assert level(cw, "bob", root) == "manage"
    owner = cw.client("bob")
    assert [f["id"] for f in owner.get(f"{V}documents/folders").json()] == [str(root.pk)]
    assert owner.get(f"{V}documents/folders/{root.pk}").status_code == 200
    assert owner.get(f"{V}documents/folders/{root.pk}/documents").status_code == 200
    assert owner.get(f"{V}documents/documents/{doc.pk}").status_code == 200
    assert owner.get(f"{V}documents/documents/{doc.pk}/view").status_code == 200
    assert owner.get(f"{V}documents/documents/{doc.pk}/download").status_code == 200
    assert owner.get(f"{V}documents/search?q=hand").json()["count"] == 1
    renamed = owner.patch(f"{V}documents/folders/{root.pk}", {"name": "Renamed"}, format="json")
    assert renamed.status_code == 200 and renamed.json()["name"] == "Renamed"


def test_superiors_see_the_folders_of_people_below_them(cw: CommWorld) -> None:
    root = top(cw, "dina", "Mobile team")
    child = sub(cw, "dina", root, "Plans")
    doc = add(cw, "dina", child)
    assert level(cw, "carol", root) == level(cw, "alice", root) == "view"
    assert level(cw, "alice", child) == "view"  # a subfolder follows the folder above
    for who in ("carol", "alice"):
        client = cw.client(who)
        assert str(root.pk) in [f["id"] for f in client.get(f"{V}documents/folders").json()]
        assert client.get(f"{V}documents/folders/{root.pk}").status_code == 200
        assert client.get(f"{V}documents/folders?parent={root.pk}").status_code == 200
        assert client.get(f"{V}documents/folders/{child.pk}/documents").status_code == 200
        assert client.get(f"{V}documents/documents/{doc.pk}").status_code == 200
        assert client.get(f"{V}documents/documents/{doc.pk}/view").status_code == 200
        assert client.get(f"{V}documents/documents/{doc.pk}/download").status_code == 200
        assert client.get(f"{V}documents/search?q=hand").json()["count"] == 1
        # view only: no changes
        assert client.patch(
            f"{V}documents/folders/{root.pk}", {"name": "x"}, format="json"
        ).status_code in (403, 404)
        assert client.delete(f"{V}documents/documents/{doc.pk}").status_code in (403, 404)
    able(cw, "carol", "alice")
    with pytest.raises(PermissionDenied):
        add(cw, "carol", child, "Mine")
    with pytest.raises(PermissionDenied):
        sub(cw, "alice", root, "Mine")


def test_a_peer_or_someone_below_does_not_see_the_folder(cw: CommWorld) -> None:
    root = top(cw, "carol", "Backend team", is_confidential=True)
    doc = add(cw, "carol", root)
    assert level(cw, "alice", root) == "view"  # confidential folders are included
    for who in ("dina", "bob", "fin"):
        assert level(cw, who, root) == ""
        client = cw.client(who)
        assert client.get(f"{V}documents/folders/{root.pk}").status_code == 404
        assert client.get(f"{V}documents/documents/{doc.pk}/download").status_code == 404
        assert client.get(f"{V}documents/search?q=hand").json()["count"] == 0
    assert cw.client("alice").get(f"{V}documents/documents/{doc.pk}/download").status_code == 200


def test_the_administrator_gains_nothing_from_the_reach_rules(cw: CommWorld) -> None:
    root = top(cw, "dina", "Mobile team")
    doc = add(cw, "dina", root)
    admin = cw.client("dan")
    assert level(cw, "dan", root) == ""
    assert admin.get(f"{V}documents/folders").json() == []
    assert admin.get(f"{V}documents/folders/{root.pk}").status_code == 404
    assert admin.get(f"{V}documents/documents/{doc.pk}/download").status_code == 404
    assert admin.get(f"{V}documents/search?q=hand").json()["count"] == 0


def test_the_reach_is_read_once_per_access(cw: CommWorld) -> None:
    roots = [top(cw, "dina", f"Team {i}") for i in range(5)]
    access = policies.Access(cw.user("alice"))
    with CaptureQueriesContext(connection) as queries:
        assert all(access.level(r.pk) == policies.VIEW for r in roots)
        first = len(queries)
        assert all(access.level(r.pk) == policies.VIEW for r in roots)
    assert len(queries) == first and first < 12
