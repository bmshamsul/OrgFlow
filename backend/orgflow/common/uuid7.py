"""UUIDv7 generator (RFC 9562 section 5.7) using only the standard library.

Layout: 48-bit big-endian Unix timestamp in milliseconds, version ``7``, 12 random bits, variant
``10``, 62 random bits. IDs from different milliseconds sort by time; IDs generated within the same
millisecond are not ordered among themselves (PO decision D-6: no strict monotonicity). The clock
and the random source are injectable for tests.
"""

import os
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from uuid import UUID

from orgflow.common import clock

_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
_MAX_TIMESTAMP_MS = (1 << 48) - 1
_RANDOM_BYTES = 10  # 80 bits: 12 for rand_a, 62 for rand_b, 6 unused


def uuid7(
    *,
    now: Callable[[], datetime] | None = None,
    randbytes: Callable[[int], bytes] = os.urandom,
) -> UUID:
    """Return a new UUIDv7. ``now`` defaults to :func:`orgflow.common.clock.now`."""
    current = (now or clock.now)()
    if current.tzinfo is None:
        raise ValueError("uuid7 needs an aware datetime")
    timestamp_ms = (current - _EPOCH) // timedelta(milliseconds=1)
    if not 0 <= timestamp_ms <= _MAX_TIMESTAMP_MS:
        raise ValueError("timestamp outside the 48-bit UUIDv7 range")
    random = randbytes(_RANDOM_BYTES)
    if len(random) != _RANDOM_BYTES:
        raise ValueError(f"random source must return {_RANDOM_BYTES} bytes")
    bits = int.from_bytes(random, "big")
    rand_a = (bits >> 68) & 0xFFF
    rand_b = bits & ((1 << 62) - 1)
    value = (timestamp_ms << 80) | (0x7 << 76) | (rand_a << 64) | (0b10 << 62) | rand_b
    return UUID(int=value)


def timestamp_ms(value: UUID) -> int:
    """Return the millisecond timestamp stored in a UUIDv7."""
    if value.version != 7:
        raise ValueError("not a UUIDv7")
    return value.int >> 80
