"""Enable and disable modules and features (BR-10, BR-13 to BR-18). Only optional modules and
configurable features can change. Every change is audited (security severity), bumps the state
version in the same transaction and refreshes this process on commit."""

from dataclasses import dataclass

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import DependencyViolation, NotFound, StateInvalid
from orgflow.common.uuid7 import uuid7
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.modules import runtime
from orgflow.modules.modules.models import FeatureState, ModuleState, StateVersion
from orgflow.modules.modules.types import ModuleManifest

MODULE = "modules"


@dataclass(frozen=True)
class Blockers:
    enable: list[str]
    disable: list[str]


def get_manifest(key: str) -> ModuleManifest:
    registry = runtime.current().registry
    if key not in registry:
        raise NotFound("Module not found.")
    return registry.get(key)


def _lock_and_refresh() -> None:
    """Serialize changes on the version row and drop this process's cached snapshot, so decisions
    use the committed state, never a snapshot that may be up to the TTL old (another worker may
    have changed it)."""
    StateVersion.objects.select_for_update().get_or_create(singleton=True)
    invalidate = getattr(runtime.current().state, "invalidate", None)
    if invalidate is not None:
        invalidate()


def _bump(actor: Actor) -> None:
    now = clock.now()
    version, _ = StateVersion.objects.select_for_update().get_or_create(singleton=True)
    version.token = uuid7()
    version.version += 1
    version.changed_at = now
    version.save()
    state = runtime.current().state
    invalidate = getattr(state, "invalidate", None)
    if invalidate is not None:
        transaction.on_commit(invalidate)


def module_blockers(key: str) -> Blockers:
    """Why ``key`` cannot be enabled or disabled now (shown in the admin UI)."""
    registry = runtime.current().registry
    state = runtime.current().state
    manifest = get_manifest(key)
    if manifest.kind != "optional":
        what = "platform service" if manifest.kind == "platform" else "core capability"
        reason = f"{manifest.name} is a {what} and is always on."
        return Blockers([reason], [reason])
    enable: list[str] = []
    if not manifest.available:
        enable.append(f"{manifest.name} is not available in this release.")
    for dep in manifest.requires:
        if not state.is_module_enabled(dep):
            enable.append(f"Requires {registry.get(dep).name} ({dep}).")
    disable = [
        f"{m.name} ({m.key}) requires it."
        for m in registry
        if key in m.requires and state.is_module_enabled(m.key)
    ]
    return Blockers(enable, disable)


@transaction.atomic
def set_module(key: str, enabled: bool, *, actor: Actor) -> None:
    manifest = get_manifest(key)
    _lock_and_refresh()
    state = runtime.current().state
    if manifest.kind != "optional":
        raise StateInvalid(f"{manifest.name} cannot be enabled or disabled.")
    if state.is_module_enabled(key) == enabled:
        raise StateInvalid(f"{manifest.name} is already {'enabled' if enabled else 'disabled'}.")
    blockers = module_blockers(key)
    reasons = blockers.enable if enabled else blockers.disable
    if reasons:
        code = "STATE_INVALID" if enabled and not manifest.available else "DEPENDENCY_VIOLATION"
        error = StateInvalid if code == "STATE_INVALID" else DependencyViolation
        raise error(
            " ".join(reasons),
            details=[{"field": "module", "code": code, "message": r} for r in reasons],
        )
    ModuleState.objects.update_or_create(
        module_key=key, defaults={"enabled": enabled, "changed_by": actor.user_id}
    )
    _bump(actor)
    record(
        module=MODULE,
        action="module.enable" if enabled else "module.disable",
        entity_type="modules.module",
        entity_id=key,
        actor=actor,
        before={"enabled": not enabled},
        after={"enabled": enabled},
        security=True,
    )


def feature_blockers(full_key: str) -> Blockers:
    registry = runtime.current().registry
    state = runtime.current().state
    if not registry.has_feature(full_key):
        raise NotFound("Feature not found.")
    manifest, feature = registry.feature(full_key)
    if not feature.configurable:
        reason = f"{feature.name} is not configurable."
        return Blockers([reason], [reason])
    enable = (
        [f"{manifest.name} is not available in this release."] if not manifest.available else []
    )
    enable += [
        f"Requires {r}." for r in feature.requires_features if not state.is_feature_enabled(r)
    ]
    disable = [
        f"{f.name} ({manifest.key}.{f.key}) requires it."
        for f in manifest.features
        if full_key in f.requires_features and state.is_feature_enabled(f"{manifest.key}.{f.key}")
    ]
    return Blockers(enable, disable)


def _feature_setting(full_key: str) -> bool:
    """The stored setting of a configurable feature (independent of its module's state)."""
    registry = runtime.current().registry
    _, feature = registry.feature(full_key)
    row = (
        FeatureState.objects.filter(feature_key=full_key).values_list("enabled", flat=True).first()
    )
    return feature.default_enabled if row is None else bool(row)


@transaction.atomic
def set_feature(full_key: str, enabled: bool, *, actor: Actor) -> None:
    _lock_and_refresh()
    blockers = feature_blockers(full_key)
    manifest, feature = runtime.current().registry.feature(full_key)
    if not feature.configurable:
        raise StateInvalid(f"{feature.name} cannot be enabled or disabled.")
    if _feature_setting(full_key) == enabled:
        raise StateInvalid(f"{feature.name} is already {'enabled' if enabled else 'disabled'}.")
    reasons = blockers.enable if enabled else blockers.disable
    if reasons:
        error = StateInvalid if enabled and not manifest.available else DependencyViolation
        raise error(
            " ".join(reasons),
            details=[{"field": "feature", "code": error.code, "message": r} for r in reasons],
        )
    FeatureState.objects.update_or_create(
        feature_key=full_key, defaults={"enabled": enabled, "changed_by": actor.user_id}
    )
    _bump(actor)
    record(
        module=MODULE,
        action="feature.enable" if enabled else "feature.disable",
        entity_type="modules.feature",
        entity_id=full_key,
        actor=actor,
        before={"enabled": not enabled},
        after={"enabled": enabled},
        security=True,
    )


def feature_setting(full_key: str) -> bool:
    return _feature_setting(full_key)
