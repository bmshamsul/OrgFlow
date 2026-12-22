"""Manifest data types (module-architecture.md section 1)."""

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Literal

ModuleKind = Literal["platform", "core", "optional"]
KINDS: tuple[ModuleKind, ...] = ("platform", "core", "optional")


@dataclass(frozen=True)
class FeatureSpec:
    """A switchable capability inside a module; its full key is ``<module>.<key>``."""

    key: str
    name: str
    default_enabled: bool = True
    configurable: bool = True
    requires_features: tuple[str, ...] = ()


@dataclass(frozen=True)
class PermissionSpec:
    """A permission code ``<module>.<resource>.<action>``. ``category`` and ``sensitive`` follow
    authorization-model.md 6a; the reviewed management list is decided in P1-F (DR-10f)."""

    code: str
    description: str
    sensitive: bool = False
    category: Literal["business", "management"] = "business"
    # Short name shown in the access-level editor; the description is one plain sentence.
    label: str = ""


@dataclass(frozen=True)
class ModuleManifest:
    key: str
    kind: ModuleKind
    name: str
    description: str
    requires: tuple[str, ...] = ()
    optional: tuple[str, ...] = ()
    consumes: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    features: tuple[FeatureSpec, ...] = ()
    permissions: tuple[PermissionSpec, ...] = ()
    events_published: tuple[str, ...] = ()
    events_consumed: tuple[str, ...] = ()
    provides: tuple[str, ...] = ()
    # False for modules that exist only as metadata in this release (their behavior arrives in a
    # later phase). Such modules are listed but cannot be enabled.
    available: bool = True

    def feature_keys(self) -> tuple[str, ...]:
        return tuple(f"{self.key}.{feature.key}" for feature in self.features)
