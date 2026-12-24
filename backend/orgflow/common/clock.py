"""The one clock used by services. Tests replace ``now`` (for example with ``monkeypatch``).

``frozen`` pins the clock to one instant for a block. Only the demo history seed uses it, to write
records that carry past timestamps through the normal services."""

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

_pinned: datetime | None = None


def now() -> datetime:
    """Return the current time as an aware UTC datetime."""
    if _pinned is not None:
        return _pinned
    return datetime.now(UTC)


@contextmanager
def frozen(at: datetime) -> Iterator[None]:
    """Make ``now()`` return ``at`` (an aware datetime) inside the block."""
    global _pinned
    if at.tzinfo is None:
        raise ValueError("frozen() needs an aware datetime.")
    previous = _pinned
    _pinned = at.astimezone(UTC)
    try:
        yield
    finally:
        _pinned = previous
