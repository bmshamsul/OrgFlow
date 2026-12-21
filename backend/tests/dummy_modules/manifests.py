from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

DUMMY_PLATFORM = ModuleManifest(
    key="dummy_platform",
    kind="platform",
    name="Dummy platform service",
    description="Test-only platform service.",
)
DUMMY_A = ModuleManifest(
    key="dummy_a",
    kind="optional",
    name="Dummy A",
    description="Test-only optional module.",
    consumes={"dummy_platform": ("dummy_a.attachment",)},
    events_published=("dummy_a.item_created",),
    features=(
        FeatureSpec("alpha", "Alpha", default_enabled=True),
        FeatureSpec("beta", "Beta", default_enabled=False),
        FeatureSpec("gamma", "Gamma", default_enabled=True, requires_features=("dummy_a.beta",)),
    ),
    permissions=(
        PermissionSpec("dummy_a.item.view", "View items."),
        PermissionSpec("dummy_a.item.create", "Create items."),
    ),
)
DUMMY_B = ModuleManifest(
    key="dummy_b",
    kind="optional",
    name="Dummy B",
    description="Test-only optional module.",
    consumes={"dummy_platform": ("dummy_b.attachment",)},
    # Soft dependency (payroll-style): dummy_b uses dummy_a when it is on and works without it.
    optional=("dummy_a",),
    events_consumed=("dummy_a.item_created",),
    permissions=(PermissionSpec("dummy_b.item.view", "View items."),),
)
# Hard dependency on another optional module (allowed in tests through ALLOWED_OPTIONAL_REQUIRES).
DUMMY_C = ModuleManifest(
    key="dummy_c",
    kind="optional",
    name="Dummy C",
    description="Test-only module that requires dummy_a.",
    requires=("dummy_a",),
)
# Metadata only, like a module whose phase has not been built yet.
DUMMY_FUTURE = ModuleManifest(
    key="dummy_future",
    kind="optional",
    name="Dummy future",
    description="Test-only module that exists as metadata and cannot be enabled.",
    available=False,
)
DUMMY_MANIFESTS = (DUMMY_PLATFORM, DUMMY_A, DUMMY_B, DUMMY_C, DUMMY_FUTURE)

# A business module with a sensitive permission (payroll-like), for authorization tests.
DUMMY_PAY = ModuleManifest(
    key="dummy_pay",
    kind="optional",
    name="Dummy pay",
    description="Test-only business module with sensitive data.",
    requires=("people",),
    permissions=(
        PermissionSpec("dummy_pay.run.view", "View pay runs.", sensitive=True),
        PermissionSpec("dummy_pay.slip.view", "View pay slips."),
    ),
)
AUTHZ_MANIFESTS = (*DUMMY_MANIFESTS, DUMMY_PAY)
