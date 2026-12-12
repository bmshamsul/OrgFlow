"""Module and feature state: the provider interface, an in-memory provider (tests) and the database
provider (production, P1-G)."""

import threading
import time
from collections.abc import Callable, Iterable, Mapping
from typing import Protocol

from orgflow.modules.modules.registry import ModuleRegistry


class ModuleStateProvider(Protocol):
    def is_module_enabled(self, key: str) -> bool: ...

    def is_feature_enabled(self, full_key: str) -> bool: ...


class InMemoryModuleStateProvider:
    """State held in memory. Platform services and core capabilities are always enabled; optional
    modules are enabled only when listed. A feature is enabled when its module is enabled, its own
    state (default, or overridden for configurable features) is on, and its required features are
    on.
    """

    def __init__(
        self,
        registry: ModuleRegistry,
        *,
        enabled_modules: Iterable[str] = (),
        enabled_features: Iterable[str] = (),
        disabled_features: Iterable[str] = (),
    ) -> None:
        self._registry = registry
        self._enabled_modules = set(enabled_modules)
        self._enabled_features = set(enabled_features)
        self._disabled_features = set(disabled_features)
        problems = []
        for key in self._enabled_modules:
            if key not in registry:
                problems.append(f"unknown module {key!r}")
        for full in self._enabled_features | self._disabled_features:
            if not registry.has_feature(full):
                problems.append(f"unknown feature {full!r}")
            elif not registry.feature(full)[1].configurable:
                problems.append(f"feature {full!r} is not configurable")
        if self._enabled_features & self._disabled_features:
            problems.append("a feature is listed as both enabled and disabled")
        if problems:
            raise ValueError("; ".join(problems))

    def is_module_enabled(self, key: str) -> bool:
        if key not in self._registry:
            return False
        manifest = self._registry.get(key)
        return manifest.kind in ("platform", "core") or key in self._enabled_modules

    def is_feature_enabled(self, full_key: str) -> bool:
        return self._feature_on(full_key, set())

    def _feature_on(self, full_key: str, seen: set[str]) -> bool:
        if not self._registry.has_feature(full_key) or full_key in seen:
            return False
        manifest, feature = self._registry.feature(full_key)
        if not self.is_module_enabled(manifest.key):
            return False
        if full_key in self._disabled_features:
            return False
        if not (feature.default_enabled or full_key in self._enabled_features):
            return False
        return all(self._feature_on(r, seen | {full_key}) for r in feature.requires_features)


def feature_enabled(
    registry: ModuleRegistry,
    full_key: str,
    module_on: Callable[[str], bool],
    overrides: Mapping[str, bool],
    seen: frozenset[str] = frozenset(),
) -> bool:
    """Shared feature rule: module on, own state (override for configurable features, else default)
    on, and required features on."""
    if not registry.has_feature(full_key) or full_key in seen:
        return False
    manifest, feature = registry.feature(full_key)
    if not module_on(manifest.key):
        return False
    own = (
        overrides.get(full_key, feature.default_enabled)
        if feature.configurable
        else feature.default_enabled
    )
    if not own:
        return False
    return all(
        feature_enabled(registry, r, module_on, overrides, seen | {full_key})
        for r in feature.requires_features
    )


class DatabaseModuleStateProvider:
    """Reads ``ModuleState``/``FeatureState``. The snapshot is cached in the process and revalidated
    against the version token at most every ``ttl`` seconds, so a change made by another worker is
    visible within ``ttl``; changes made in this process apply immediately (``invalidate``)."""

    def __init__(self, registry: ModuleRegistry, *, ttl: float) -> None:
        self._registry = registry
        self._ttl = ttl
        self._lock = threading.Lock()
        self._token: object = None
        self._checked = 0.0
        self._modules: frozenset[str] | None = None
        self._features: dict[str, bool] = {}

    @property
    def registry(self) -> ModuleRegistry:
        return self._registry

    def invalidate(self) -> None:
        with self._lock:
            self._modules = None

    def _snapshot(self) -> tuple[frozenset[str], dict[str, bool]]:
        from orgflow.modules.modules.models import FeatureState, ModuleState, StateVersion

        now = time.monotonic()
        with self._lock:
            if self._modules is not None and now - self._checked < self._ttl:
                return self._modules, self._features
            token = StateVersion.objects.values_list("token", flat=True).first()
            if self._modules is None or token != self._token:
                self._modules = frozenset(
                    ModuleState.objects.filter(enabled=True).values_list("module_key", flat=True)
                )
                self._features = dict(FeatureState.objects.values_list("feature_key", "enabled"))
                self._token = token
            self._checked = now
            return self._modules, self._features

    def enabled_optional(self) -> frozenset[str]:
        return self._snapshot()[0]

    def feature_overrides(self) -> dict[str, bool]:
        return dict(self._snapshot()[1])

    def is_module_enabled(self, key: str) -> bool:
        if key not in self._registry:
            return False
        manifest = self._registry.get(key)
        if manifest.kind in ("platform", "core"):
            return True
        return manifest.available and key in self._snapshot()[0]

    def is_feature_enabled(self, full_key: str) -> bool:
        return feature_enabled(
            self._registry, full_key, self.is_module_enabled, self._snapshot()[1]
        )
