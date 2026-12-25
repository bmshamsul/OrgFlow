"""Registry validation (P1-B list: cycle, unknown key, platform in requires, duplicate purpose,
optional-to-optional hard dependency) plus the other manifest rules."""

from dataclasses import replace

import pytest

from orgflow.modules.modules.interface import (
    FeatureSpec,
    InMemoryModuleStateProvider,
    ModuleManifest,
    ModuleRegistry,
    PermissionSpec,
    RegistryError,
    current,
)
from tests.dummy_modules.manifests import DUMMY_MANIFESTS

PLATFORM = ModuleManifest(key="svc", kind="platform", name="S", description="")
CORE = ModuleManifest(key="base", kind="core", name="B", description="")


def opt(key: str, **kwargs: object) -> ModuleManifest:
    return ModuleManifest(key=key, kind="optional", name=key, description="", **kwargs)  # type: ignore[arg-type]


def problems_of(*manifests: ModuleManifest) -> list[str]:
    with pytest.raises(RegistryError) as info:
        ModuleRegistry([PLATFORM, CORE, *manifests])
    return info.value.problems


def test_valid_registry() -> None:
    registry = ModuleRegistry(
        [PLATFORM, CORE, opt("tasks", requires=("base",)), opt("projects", requires=("tasks",))]
    )
    assert "projects" in registry


def test_cycle_is_rejected() -> None:
    found = problems_of(
        ModuleManifest(key="c1", kind="core", name="", description="", requires=("c2",)),
        ModuleManifest(key="c2", kind="core", name="", description="", requires=("c1",)),
    )
    assert any(p.startswith("dependency cycle: c1 -> c2 -> c1") for p in found)


def test_unknown_key_is_rejected() -> None:
    assert "module x requires unknown module 'ghost'" in problems_of(opt("x", requires=("ghost",)))
    assert "module x lists unknown optional module 'ghost'" in problems_of(
        opt("x", optional=("ghost",))
    )
    assert "module x consumes unknown service 'ghost'" in problems_of(
        opt("x", consumes={"ghost": ()})
    )


def test_platform_in_requires_is_rejected() -> None:
    assert any(
        "names platform service 'svc' in requires" in p
        for p in problems_of(opt("x", requires=("svc",)))
    )


def test_duplicate_purpose_is_rejected() -> None:
    found = problems_of(
        opt("x", consumes={"svc": ("x.file",)}),
        opt("y", consumes={"svc": ("x.file",)}),
    )
    assert any("purpose 'x.file' is registered by both x and y" in p for p in found)
    assert any("purpose 'x.file' must start with 'y.'" in p for p in found)


def test_undocumented_optional_to_optional_hard_dependency_is_rejected() -> None:
    found = problems_of(opt("leave"), opt("payroll", requires=("leave",)))
    assert any("undocumented hard dependency on optional module 'leave'" in p for p in found)


def test_core_requiring_optional_and_platform_requires_are_rejected() -> None:
    found = problems_of(
        opt("hr"),
        ModuleManifest(key="core2", kind="core", name="", description="", requires=("hr",)),
        ModuleManifest(key="svc2", kind="platform", name="", description="", requires=("base",)),
    )
    assert "core module core2 must not require optional module 'hr'" in found
    assert "platform module svc2 must not declare requires" in found


def test_consuming_a_non_platform_module_is_rejected() -> None:
    assert "module x consumes 'base', which is not a platform service" in problems_of(
        opt("x", consumes={"base": ()})
    )


def test_duplicate_and_malformed_keys_are_rejected() -> None:
    found = problems_of(opt("x"), opt("x"), opt("Bad-Key"))
    assert "duplicate module key 'x'" in found
    assert any("'Bad-Key' is not lowercase" in p for p in found)


def test_feature_and_permission_rules() -> None:
    found = problems_of(
        opt(
            "x",
            features=(
                FeatureSpec("f", "F"),
                FeatureSpec("f", "F again"),
                FeatureSpec("off", "Off", default_enabled=False, configurable=False),
                FeatureSpec("needs", "Needs", requires_features=("x.missing",)),
            ),
            permissions=(
                PermissionSpec("x.item.view", ""),
                PermissionSpec("x.item.view", ""),
                PermissionSpec("y.item.view", ""),
            ),
        )
    )
    assert "duplicate feature 'x.f'" in found
    assert "feature x.off is not configurable but disabled by default" in found
    assert "feature x.needs requires unknown feature 'x.missing' of x" in found
    assert "duplicate permission 'x.item.view'" in found
    assert any("permission 'y.item.view' must have the form" in p for p in found)


def test_all_problems_are_reported_at_once() -> None:
    assert len(problems_of(opt("a", requires=("svc",)), opt("b", requires=("ghost",)))) == 2


def test_production_registry() -> None:
    registry = current().registry
    kinds = {m.key: m.kind for m in registry}
    platform = {"modules", "audit", "files", "notifications", "approvals", "jobs", "printing"}
    core = {"organization", "accounts", "people"}
    optional = {
        "hr",
        "attendance",
        "leave",
        "payroll",
        "requisitions",
        "tasks",
        "projects",
        "finance",
        "sales",
        "announcements",
        "messaging",
        "documents",
        "calendar",
        "forms",
        "recruitment",
        "performance",
        "training",
    }
    assert {k for k, v in kinds.items() if v == "platform"} == platform
    assert {k for k, v in kinds.items() if v == "core"} == core
    assert {k for k, v in kinds.items() if v == "optional"} == optional
    # Optional modules still waiting for their phase are metadata only and grant no permission;
    # Leave (P2-A), HR (P2-B) and Attendance (P2-D) are built in Phase 2, Payroll in Phase 3 and
    # Requisitions, Tasks, Projects and Forms in Phase 4, Finance in Phase 5, Sales in Phase 6 and
    # Announcements, Messaging, Documents and Calendar in Phase 7.
    built = {
        "leave",
        "hr",
        "attendance",
        "payroll",
        "requisitions",
        "tasks",
        "projects",
        "forms",
        "finance",
        "sales",
        "announcements",
        "messaging",
        "documents",
        "calendar",
        "recruitment",
        "performance",
        "training",
    }
    assert all(
        not registry.get(k).available and not registry.get(k).permissions for k in optional - built
    )
    assert registry.get("leave").available and registry.get("leave").permissions
    assert registry.get("hr").available and registry.get("hr").permissions
    assert registry.get("attendance").available and registry.get("attendance").permissions
    assert registry.get("payroll").available and registry.get("payroll").permissions
    assert registry.get("payroll").requires == ("people",)  # Payroll never requires Attendance
    assert "attendance" in registry.get("payroll").optional
    for key in (
        "requisitions",
        "tasks",
        "projects",
        "forms",
        "finance",
        "sales",
        "recruitment",
        "performance",
        "training",
    ):
        assert registry.get(key).available and registry.get(key).permissions
    # Finance and Payroll know nothing of each other (DR-31).
    assert registry.get("finance").requires == ("people",)
    assert "payroll" not in registry.get("finance").optional
    assert "finance" not in registry.get("payroll").optional
    # Sales knows neither Finance nor Payroll (an invoice never reaches a claim or a payslip).
    assert registry.get("sales").requires == ("people",)
    for other in ("finance", "payroll"):
        assert other not in registry.get("sales").optional
        assert "sales" not in registry.get(other).optional
    assert registry.get("projects").requires == ("tasks",)
    assert not any(key.startswith("dummy") for key in kinds)


def test_notifications_push_is_configurable_and_on_by_default() -> None:
    registry = current().registry
    _, push = registry.feature("notifications.push")
    assert push.configurable and push.default_enabled
    _, in_app = registry.feature("notifications.in-app")
    assert not in_app.configurable
    provider = InMemoryModuleStateProvider(registry, disabled_features=("notifications.push",))
    assert not provider.is_feature_enabled("notifications.push")
    assert provider.is_feature_enabled("notifications.in-app")


def test_platform_and_core_are_always_enabled_and_cannot_be_switched() -> None:
    registry = current().registry
    provider = InMemoryModuleStateProvider(registry)
    assert all(provider.is_module_enabled(m.key) for m in registry if m.kind != "optional")
    assert not any(provider.is_module_enabled(m.key) for m in registry if m.kind == "optional")
    with pytest.raises(ValueError, match="not configurable"):
        InMemoryModuleStateProvider(registry, disabled_features=("people.directory",))


def test_state_provider_rules_for_optional_modules_and_features() -> None:
    registry = ModuleRegistry([*current().registry, *DUMMY_MANIFESTS])
    off = InMemoryModuleStateProvider(registry)
    assert not off.is_module_enabled("dummy_a") and not off.is_feature_enabled("dummy_a.alpha")
    on = InMemoryModuleStateProvider(registry, enabled_modules=("dummy_a",))
    assert on.is_feature_enabled("dummy_a.alpha")
    assert not on.is_feature_enabled("dummy_a.beta")  # default off
    assert not on.is_feature_enabled("dummy_a.gamma")  # requires beta
    beta = InMemoryModuleStateProvider(
        registry, enabled_modules=("dummy_a",), enabled_features=("dummy_a.beta",)
    )
    assert beta.is_feature_enabled("dummy_a.gamma")
    assert not on.is_module_enabled("unknown") and not on.is_feature_enabled("dummy_a.unknown")
    with pytest.raises(ValueError, match="unknown module"):
        InMemoryModuleStateProvider(registry, enabled_modules=("ghost",))


def test_manifest_from_path_must_define_manifest() -> None:
    with pytest.raises(RegistryError, match="does not define MANIFEST"):
        ModuleRegistry.from_paths(["tests.dummy_modules.views"])


def test_manifests_are_immutable() -> None:
    with pytest.raises(AttributeError):
        CORE.key = "changed"  # type: ignore[misc]
    assert replace(CORE, name="X").name == "X"
