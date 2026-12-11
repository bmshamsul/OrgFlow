from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest

MANIFEST = ModuleManifest(
    key="notifications",
    kind="platform",
    name="Notifications",
    description="In-app notification store and push delivery for consuming modules.",
    features=(
        FeatureSpec("in-app", "In-app notifications", default_enabled=True, configurable=False),
        # DR-40b: push is configurable, default on.
        FeatureSpec("push", "Push notifications", default_enabled=True, configurable=True),
    ),
)
