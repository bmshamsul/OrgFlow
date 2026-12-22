from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Documents (Phase 7, DOC-01..05). Shared folders with versioned documents. Access is given to
# folders (to people, departments, branches, access levels or everyone) and flows down to the
# subfolders until a subfolder sets its own. A folder tied to a department is open to that
# department's members for viewing by default. There are no public links: sharing means giving a
# person or group access, and a link only works for people who have it.
MANIFEST = ModuleManifest(
    key="documents",
    kind="optional",
    name="Documents",
    description="Shared folders and documents with versions and access control.",
    requires=("people",),
    optional=(),
    consumes={"files": ("documents.file",), "audit": ()},
    features=(
        FeatureSpec("folders", "Folders and documents"),
        FeatureSpec("sharing", "Sharing and access control"),
    ),
    permissions=(
        PermissionSpec(
            "documents.folder.create",
            "Make folders: top-level folders tied to a department in scope (organization "
            "scope: any), and subfolders of folders you can edit.",
            label="Create folders",
        ),
        PermissionSpec(
            "documents.document.upload",
            "Upload documents and new versions to folders where you have edit access.",
            label="Upload documents",
        ),
        PermissionSpec(
            "documents.admin.manage",
            "See every folder and set who has access to it. Reading documents still needs "
            "access to the folder.",
            label="Administer document folders",
        ),
    ),
)
