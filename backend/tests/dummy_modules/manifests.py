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
    permissions=(PermissionSpec("dummy_b.item.view", "View items."),),
)
DUMMY_MANIFESTS = (DUMMY_PLATFORM, DUMMY_A, DUMMY_B)
