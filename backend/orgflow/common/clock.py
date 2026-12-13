"""The one clock used by services. Tests replace ``now`` (for example with ``monkeypatch``)."""

from datetime import UTC, datetime


def now() -> datetime:
    """Return the current time as an aware UTC datetime."""
    return datetime.now(UTC)
