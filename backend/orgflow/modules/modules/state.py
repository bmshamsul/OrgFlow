"""Module and feature state. P1-B provides the interface and an in-memory provider; the database
provider, enable/disable services and dependency rules are P1-G (PO decision D-5)."""

from collections.abc import Iterable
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
