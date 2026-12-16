"""Contexts: how another module (Projects) attaches tasks to its own records without Tasks knowing
that module. A context type is a string such as ``projects.project``; its owner registers what
people may do with the tasks of one context record. Handlers are asked only while the owning module
(and feature) is enabled, so Tasks keeps working when Projects is switched off."""

from collections.abc import Callable, Collection
from dataclasses import dataclass
from typing import Any

from orgflow.modules.modules.interface import current


@dataclass(frozen=True)
class TaskContext:
    module: str
    feature: str | None
    # context ids -> short readable label ("Website relaunch")
    label: Callable[[Collection[str]], dict[str, str]]
    # (user, context_id) -> may see every task of the context
    can_view: Callable[[Any, str], bool]
    # user -> ids of all contexts whose tasks the user may see (one query, for list filters)
    viewable: Callable[[Any], Collection[str]]
    # (user, context_id) -> may change and delete every task of the context
    can_manage: Callable[[Any, str], bool]
    # (user, context_id, employee_id) -> may give a task of the context to that employee
    can_assign: Callable[[Any, str, Any], bool]
    # context_id -> employee ids who may be given tasks of the context (the picker); optional
    members: Callable[[str], list[Any]] | None = None


_contexts: dict[str, TaskContext] = {}


def register_context(context_type: str, context: TaskContext) -> None:
    _contexts[context_type] = context


def active(context_type: str) -> TaskContext | None:
    """The handler of a context type, only while its module and feature are enabled."""
    found = _contexts.get(context_type)
    if found is None:
        return None
    state = current().state
    if not state.is_module_enabled(found.module):
        return None
    if found.feature and not state.is_feature_enabled(found.feature):
        return None
    return found


def labels(pairs: Collection[tuple[str, str]]) -> dict[tuple[str, str], str]:
    out: dict[tuple[str, str], str] = {}
    by_type: dict[str, set[str]] = {}
    for kind, ident in pairs:
        if kind:
            by_type.setdefault(kind, set()).add(ident)
    for kind, ids in by_type.items():
        handler = active(kind)
        if handler is None:
            continue
        for ident, label in handler.label(ids).items():
            out[(kind, ident)] = label
    return out


def active_types() -> list[str]:
    return [kind for kind in _contexts if active(kind) is not None]
