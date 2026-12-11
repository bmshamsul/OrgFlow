"""Per-request context (request ID) shared by middleware, logging and the error handler."""

from contextvars import ContextVar

_request_id: ContextVar[str | None] = ContextVar("orgflow_request_id", default=None)


def current_request_id() -> str | None:
    return _request_id.get()


def set_request_id(value: str | None) -> object:
    """Set the request ID and return a token for :func:`reset_request_id`."""
    return _request_id.set(value)


def reset_request_id(token: object) -> None:
    _request_id.reset(token)  # type: ignore[arg-type]
