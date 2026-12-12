"""Module registry and its startup validation (module-architecture.md sections 1 and 2).

A registry that fails validation raises ``RegistryError`` listing every problem; the process does
not start.
"""

import importlib
import re
from collections.abc import Iterable, Iterator, Mapping

from django.core.exceptions import ImproperlyConfigured

from orgflow.modules.modules.types import KINDS, FeatureSpec, ModuleManifest, PermissionSpec

_MODULE_KEY = re.compile(r"[a-z][a-z0-9_]*")
_FEATURE_KEY = re.compile(r"[a-z][a-z0-9_-]*")
_NAME_PART = r"[a-z][a-z0-9_]*"
# Optional-to-optional hard dependencies allowed by module-architecture.md section 2 (dummy_c is
# the test-only stand-in used by the dependency-rule tests).
ALLOWED_OPTIONAL_REQUIRES = frozenset({("projects", "tasks"), ("dummy_c", "dummy_a")})


class RegistryError(ImproperlyConfigured):
    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        super().__init__("Invalid module registry:\n- " + "\n- ".join(problems))


class ModuleRegistry:
    """An immutable, validated set of module manifests."""

    def __init__(self, manifests: Iterable[ModuleManifest]) -> None:
        manifest_list = list(manifests)
        problems = validate(manifest_list)
        if problems:
            raise RegistryError(problems)
        self._modules: dict[str, ModuleManifest] = {m.key: m for m in manifest_list}
        self._features: dict[str, tuple[ModuleManifest, FeatureSpec]] = {
            f"{m.key}.{f.key}": (m, f) for m in manifest_list for f in m.features
        }
        self._permissions: dict[str, tuple[ModuleManifest, PermissionSpec]] = {
            p.code: (m, p) for m in manifest_list for p in m.permissions
        }
        self._purposes: dict[str, tuple[str, str]] = {
            purpose: (service, m.key)
            for m in manifest_list
            for service, purposes in m.consumes.items()
            for purpose in purposes
        }

    @classmethod
    def from_paths(cls, paths: Iterable[str]) -> "ModuleRegistry":
        """Load ``MANIFEST`` from each dotted path, such as ``orgflow.modules.audit.manifest``."""
        manifests = []
        for path in paths:
            manifest = getattr(importlib.import_module(path), "MANIFEST", None)
            if not isinstance(manifest, ModuleManifest):
                raise RegistryError([f"{path} does not define MANIFEST as a ModuleManifest"])
            manifests.append(manifest)
        return cls(manifests)

    def __iter__(self) -> Iterator[ModuleManifest]:
        return iter(self._modules.values())

    def __contains__(self, key: object) -> bool:
        return key in self._modules

    def get(self, key: str) -> ModuleManifest:
        return self._modules[key]

    def has_feature(self, full_key: str) -> bool:
        return full_key in self._features

    def feature(self, full_key: str) -> tuple[ModuleManifest, FeatureSpec]:
        return self._features[full_key]

    def has_permission(self, code: str) -> bool:
        return code in self._permissions

    def permission(self, code: str) -> tuple[ModuleManifest, PermissionSpec]:
        return self._permissions[code]

    def purpose_owner(self, purpose: str) -> tuple[str, str] | None:
        """Return ``(service, module)`` that registered ``purpose``, or ``None``."""
        return self._purposes.get(purpose)


def _cycles(requires: Mapping[str, tuple[str, ...]]) -> list[list[str]]:
    found: list[list[str]] = []
    state: dict[str, int] = {}  # 1 = visiting, 2 = done
    stack: list[str] = []

    def visit(node: str) -> None:
        state[node] = 1
        stack.append(node)
        for dep in requires.get(node, ()):
            if dep not in requires:
                continue
            if state.get(dep) == 1:
                found.append([*stack[stack.index(dep) :], dep])
            elif state.get(dep) is None:
                visit(dep)
        stack.pop()
        state[node] = 2

    for node in sorted(requires):
        if state.get(node) is None:
            visit(node)
    return found


def validate(manifests: list[ModuleManifest]) -> list[str]:
    """Return every problem found in ``manifests`` (empty list when valid)."""
    problems: list[str] = []
    by_key: dict[str, ModuleManifest] = {}
    for m in manifests:
        if not _MODULE_KEY.fullmatch(m.key):
            problems.append(f"module key {m.key!r} is not lowercase letters, digits or underscores")
        if m.key in by_key:
            problems.append(f"duplicate module key {m.key!r}")
        by_key[m.key] = m
        if m.kind not in KINDS:
            problems.append(f"module {m.key}: unknown kind {m.kind!r}")

    purposes: dict[str, str] = {}
    permissions: dict[str, str] = {}
    for m in manifests:
        if m.kind == "platform" and m.requires:
            problems.append(f"platform module {m.key} must not declare requires")
        for dep in m.requires:
            target = by_key.get(dep)
            if dep == m.key:
                problems.append(f"module {m.key} requires itself")
            elif target is None:
                problems.append(f"module {m.key} requires unknown module {dep!r}")
            elif target.kind == "platform":
                problems.append(
                    f"module {m.key} names platform service {dep!r} in requires; use consumes"
                )
            elif m.kind == "core" and target.kind == "optional":
                problems.append(f"core module {m.key} must not require optional module {dep!r}")
            elif (
                m.kind == "optional"
                and target.kind == "optional"
                and (m.key, dep) not in ALLOWED_OPTIONAL_REQUIRES
            ):
                problems.append(
                    f"optional module {m.key} has an undocumented hard dependency on optional "
                    f"module {dep!r}"
                )
        for dep in m.optional:
            if dep not in by_key:
                problems.append(f"module {m.key} lists unknown optional module {dep!r}")
            if dep in m.requires:
                problems.append(f"module {m.key} lists {dep!r} as both required and optional")
        for service, service_purposes in m.consumes.items():
            target = by_key.get(service)
            if target is None:
                problems.append(f"module {m.key} consumes unknown service {service!r}")
            elif target.kind != "platform":
                problems.append(
                    f"module {m.key} consumes {service!r}, which is not a platform service"
                )
            for purpose in service_purposes:
                if not re.fullmatch(rf"{re.escape(m.key)}\.[a-z][a-z0-9_.*-]*", purpose):
                    problems.append(
                        f"module {m.key}: purpose {purpose!r} must start with '{m.key}.'"
                    )
                if purpose in purposes:
                    problems.append(
                        f"purpose {purpose!r} is registered by both {purposes[purpose]} and {m.key}"
                    )
                purposes[purpose] = m.key
        feature_keys = set(m.feature_keys())
        seen_features: set[str] = set()
        for feature in m.features:
            full = f"{m.key}.{feature.key}"
            if not _FEATURE_KEY.fullmatch(feature.key):
                problems.append(f"feature {full!r} has an invalid key")
            if full in seen_features:
                problems.append(f"duplicate feature {full!r}")
            seen_features.add(full)
            if not feature.configurable and not feature.default_enabled:
                problems.append(f"feature {full} is not configurable but disabled by default")
            for required in feature.requires_features:
                if required not in feature_keys:
                    problems.append(
                        f"feature {full} requires unknown feature {required!r} of {m.key}"
                    )
        for permission in m.permissions:
            if not re.fullmatch(
                rf"{re.escape(m.key)}\.{_NAME_PART}\.{_NAME_PART}", permission.code
            ):
                problems.append(
                    f"permission {permission.code!r} must have the form "
                    f"'{m.key}.<resource>.<action>'"
                )
            if permission.code in permissions:
                problems.append(f"duplicate permission {permission.code!r}")
            permissions[permission.code] = m.key
    published = {event for m in manifests for event in m.events_published}
    for m in manifests:
        for event in m.events_published:
            if not re.fullmatch(rf"{re.escape(m.key)}\.[a-z][a-z0-9_]*", event):
                problems.append(
                    f"module {m.key}: event {event!r} must have the form '{m.key}.<name>'"
                )
        for event in m.events_consumed:
            if event not in published:
                problems.append(f"module {m.key} consumes event {event!r} that no module publishes")
        if not m.available and m.kind != "optional":
            problems.append(f"module {m.key}: only optional modules can be unavailable")
    for cycle in _cycles({m.key: m.requires for m in manifests}):
        problems.append("dependency cycle: " + " -> ".join(cycle))
    return problems
