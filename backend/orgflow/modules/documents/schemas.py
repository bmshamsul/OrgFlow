"""OpenAPI shapes of the Documents API."""

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.shapes import OptObj

Folder = inline_serializer(
    "FolderRow",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "parent_id": s.UUIDField(allow_null=True),
        "department_id": s.UUIDField(allow_null=True),
        "is_confidential": s.BooleanField(),
        "access_mode": s.CharField(),
        "my_level": s.CharField(allow_blank=True),
        "can_read": s.BooleanField(),
        "document_count": s.IntegerField(),
    },
)
FolderDetail = inline_serializer(
    "Folder",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "parent_id": s.UUIDField(allow_null=True),
        "department_id": s.UUIDField(allow_null=True),
        "is_confidential": s.BooleanField(),
        "access_mode": s.CharField(),
        "my_level": s.CharField(allow_blank=True),
        "can_read": s.BooleanField(),
        "document_count": s.IntegerField(),
        "path": s.ListField(child=s.DictField()),
        "owner": OptObj,
        "can_upload": s.BooleanField(),
        "can_create_folder": s.BooleanField(),
        "can_set_access": s.BooleanField(),
        "can_delete": s.BooleanField(),
        "inherited_from": OptObj,
        "department_default": OptObj,
        "entries": s.ListField(child=s.DictField(), required=False),
    },
)
FolderWrite = inline_serializer(
    "FolderWrite",
    {
        "name": s.CharField(required=False),
        "parent_id": s.UUIDField(required=False, allow_null=True),
        "department_id": s.UUIDField(required=False, allow_null=True),
        "is_confidential": s.BooleanField(required=False),
    },
)
_Entry = inline_serializer(
    "FolderAccessEntryWrite",
    {
        "kind": s.ChoiceField(choices=["user", "department", "branch", "role", "everyone"]),
        "id": s.UUIDField(required=False),
        "level": s.ChoiceField(choices=["view_only", "view", "edit", "manage"]),
    },
)
AccessWrite = inline_serializer(
    "FolderAccessWrite",
    {
        "mode": s.ChoiceField(choices=["inherit", "own"], required=False),
        "entries": s.ListField(child=_Entry, required=False),
    },
)
Document = inline_serializer(
    "DocumentRow",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "folder_id": s.UUIDField(),
        "folder": s.CharField(allow_null=True),
        "current_number": s.IntegerField(),
        "name": s.CharField(allow_blank=True),
        "content_type": s.CharField(allow_blank=True),
        "size": s.IntegerField(),
        "uploaded_by": OptObj,
        "updated_at": s.DateTimeField(),
        "created_at": s.DateTimeField(),
        "previewable": s.BooleanField(),
        "can_download": s.BooleanField(),
    },
)
DocumentDetail = inline_serializer(
    "Document",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "folder_id": s.UUIDField(),
        "folder": s.CharField(allow_null=True),
        "current_number": s.IntegerField(),
        "name": s.CharField(allow_blank=True),
        "content_type": s.CharField(allow_blank=True),
        "size": s.IntegerField(),
        "uploaded_by": OptObj,
        "updated_at": s.DateTimeField(),
        "created_at": s.DateTimeField(),
        "previewable": s.BooleanField(),
        "can_download": s.BooleanField(),
        "my_level": s.CharField(allow_blank=True),
        "versions": s.ListField(child=s.DictField()),
        "can_edit": s.BooleanField(),
        "can_delete": s.BooleanField(),
        "is_confidential": s.BooleanField(),
        "path": s.ListField(child=s.DictField()),
    },
)
DocumentWrite = inline_serializer(
    "DocumentWrite",
    {
        "title": s.CharField(required=False),
        "file_id": s.UUIDField(required=False),
        "note": s.CharField(required=False, allow_blank=True),
        "folder_id": s.UUIDField(required=False),
    },
)
VersionWrite = inline_serializer(
    "DocumentVersionWrite",
    {"file_id": s.UUIDField(), "note": s.CharField(required=False, allow_blank=True)},
)
