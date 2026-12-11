"""Per-request context (request ID, client IP) shared by middleware, logging, errors and audit."""

from contextvars import ContextVar

_request_id: ContextVar[str | None] = ContextVar("orgflow_request_id", default=None)


def current_request_id() -> str | None:
    return _request_id.get()


def set_request_id(value: str | None) -> object:
    """Set the request ID and return a token for :func:`reset_request_id`."""
    return _request_id.set(value)


def reset_request_id(token: object) -> None:
    _request_id.reset(token)  # type: ignore[arg-type]


_client_ip: ContextVar[str | None] = ContextVar("orgflow_client_ip", default=None)


def current_client_ip() -> str | None:
    return _client_ip.get()


def set_client_ip(value: str | None) -> object:
    return _client_ip.set(value)


def reset_client_ip(token: object) -> None:
    _client_ip.reset(token)  # type: ignore[arg-type]
