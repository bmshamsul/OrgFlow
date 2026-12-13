"""UUIDv7 helper (PO decision D-6 test list)."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from django.db import connection

from orgflow.common import clock
from orgflow.common.uuid7 import timestamp_ms, uuid7

T0 = datetime(2026, 12, 11, 4, 32, 33, 123000, tzinfo=UTC)


def fixed(at: datetime) -> Callable[[], datetime]:
    return lambda: at


def test_version_and_variant_bits() -> None:
    value = uuid7()
    assert value.version == 7
    assert value.int >> 62 & 0b11 == 0b10  # RFC 9562 variant
    assert value.variant == "specified in RFC 4122"


def test_timestamp_round_trip() -> None:
    value = uuid7(now=fixed(T0))
    assert timestamp_ms(value) == int(T0.timestamp() * 1000)


def test_layout_with_injected_random_source() -> None:
    value = uuid7(now=fixed(T0), randbytes=lambda n: b"\xff" * n)
    ms = int(T0.timestamp() * 1000)
    assert value.int >> 80 == ms
    assert value.int >> 76 & 0xF == 7
    assert value.int >> 64 & 0xFFF == 0xFFF
    assert value.int & ((1 << 62) - 1) == (1 << 62) - 1
    zeros = uuid7(now=fixed(T0), randbytes=lambda n: bytes(n))
    assert zeros.int & ((1 << 76) - 1) == 0b10 << 62


def test_default_clock_is_replaceable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(clock, "now", fixed(T0))
    assert timestamp_ms(uuid7()) == int(T0.timestamp() * 1000)


def test_uniqueness_over_a_large_batch() -> None:
    values = [uuid7(now=fixed(T0)) for _ in range(100_000)]
    assert len(set(values)) == len(values)


def test_ordering_across_milliseconds() -> None:
    values = [uuid7(now=fixed(T0 + timedelta(milliseconds=i))) for i in range(500)]
    assert values == sorted(values)


def test_no_order_guarantee_within_one_millisecond() -> None:
    def descending(i: int) -> Callable[[int], bytes]:
        return lambda n: bytes([255 - i]) * n

    values = [uuid7(now=fixed(T0), randbytes=descending(i)) for i in range(3)]
    assert values != sorted(values)  # documented: same-millisecond IDs are not ordered (D-6)


def test_clock_moving_backwards_still_gives_valid_distinct_ids() -> None:
    later = uuid7(now=fixed(T0))
    earlier = uuid7(now=fixed(T0 - timedelta(seconds=5)))
    assert earlier.version == 7 and earlier != later
    assert timestamp_ms(earlier) < timestamp_ms(later)  # ordering follows the clock, by design


@pytest.mark.parametrize(
    "bad",
    [
        lambda: uuid7(now=fixed(datetime(2026, 1, 1))),  # naive
        lambda: uuid7(now=fixed(datetime(1969, 12, 31, tzinfo=UTC))),
        lambda: uuid7(randbytes=lambda n: b"short"),
    ],
)
def test_invalid_inputs_are_rejected(bad: Callable[[], UUID]) -> None:
    with pytest.raises(ValueError):
        bad()


def test_timestamp_ms_rejects_other_versions() -> None:
    with pytest.raises(ValueError):
        timestamp_ms(UUID(int=0, version=4))


@pytest.mark.django_db
def test_postgresql_uuid_column_round_trip() -> None:
    values = [uuid7(now=fixed(T0 + timedelta(milliseconds=i))) for i in range(20)]
    with connection.cursor() as cursor:
        cursor.execute("CREATE TEMP TABLE uuid7_probe (id uuid PRIMARY KEY)")
        for value in reversed(values):
            cursor.execute("INSERT INTO uuid7_probe (id) VALUES (%s)", [value])
        cursor.execute("SELECT id FROM uuid7_probe ORDER BY id")
        stored = [row[0] for row in cursor.fetchall()]
    assert stored == values  # PostgreSQL uuid ordering matches time ordering across milliseconds
