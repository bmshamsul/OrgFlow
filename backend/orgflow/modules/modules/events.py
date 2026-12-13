"""In-process domain events (module-architecture.md 4). ``publish`` runs handlers after the
surrounding transaction commits; handlers of a disabled module are skipped and the skip is logged
(the service gate rule for events). Events are not persisted and not a public API."""

import logging
from collections.abc import Callable, Mapping
from typing import Any

from django.db import transaction

from orgflow.modules.modules import runtime
from orgflow.modules.modules.gates import ConsumerNotDeclared

logger = logging.getLogger("orgflow.events")
Handler = Callable[[Mapping[str, Any]], None]
_handlers: dict[str, list[tuple[str, Handler]]] = {}


def subscribe(event: str, *, module: str) -> Callable[[Handler], Handler]:
    """Register ``handler`` for ``event`` on behalf of ``module`` (which must declare the event in
    ``events_consumed``; checked when the event is dispatched)."""

    def decorator(handler: Handler) -> Handler:
        entries = _handlers.setdefault(event, [])
        if (module, handler) not in entries:
            entries.append((module, handler))
        return handler

    return decorator


def unsubscribe(event: str, handler: Handler) -> None:
    _handlers[event] = [(m, h) for m, h in _handlers.get(event, []) if h is not handler]


def publish(event: str, payload: Mapping[str, Any], *, module: str) -> None:
    registry = runtime.current().registry
    if module not in registry or event not in registry.get(module).events_published:
        raise ConsumerNotDeclared(f"module {module!r} does not declare that it publishes {event!r}")
    if not runtime.current().state.is_module_enabled(module):
        logger.warning(
            "event not published: module disabled", extra={"event": event, "module_key": module}
        )
        return
    data = dict(payload)
    transaction.on_commit(lambda: dispatch(event, data))


def dispatch(event: str, payload: Mapping[str, Any]) -> list[str]:
    """Run the handlers; returns ``module:outcome`` entries (``ran``, ``skipped`` or ``failed``)."""
    current = runtime.current()
    outcomes: list[str] = []
    for module, handler in list(_handlers.get(event, [])):
        if (
            module not in current.registry
            or event not in current.registry.get(module).events_consumed
        ):
            raise ConsumerNotDeclared(
                f"module {module!r} does not declare that it consumes {event!r}"
            )
        if not current.state.is_module_enabled(module):
            logger.info(
                "event handler skipped: module disabled",
                extra={"event": event, "module_key": module},
            )
            outcomes.append(f"{module}:skipped")
            continue
        try:
            handler(payload)
        except Exception:
            logger.exception("event handler failed", extra={"event": event, "module_key": module})
            outcomes.append(f"{module}:failed")
        else:
            outcomes.append(f"{module}:ran")
    return outcomes
