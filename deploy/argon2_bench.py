"""Argon2id benchmark for choosing the password-hashing parameters (security-architecture.md 3a.8
item 5). Run it ON THE TARGET SERVER, because the cost depends on its CPU and memory:

    cd /opt/orgflow/current/backend && ../venv/bin/python ../deploy/argon2_bench.py

It times hashing and verification for the current OrgFlow parameters and some common alternatives,
alone and with three logins at once (three gunicorn workers). A login should stay well under one
second even when three happen together. Each login holds memory_cost KiB while it runs.
Nothing here changes the application; the result goes into the operations notes.
"""

import platform
import statistics
import threading
import time

from argon2 import PasswordHasher, Type

SAMPLE = "correct horse battery staple 12345"


def current() -> tuple[str, int, int, int]:
    """OrgFlowArgon2Hasher: time_cost 3, with Django's memory and parallelism defaults."""
    from django.contrib.auth.hashers import Argon2PasswordHasher

    base = Argon2PasswordHasher()
    return ("OrgFlow now", 3, base.memory_cost, base.parallelism)


CANDIDATES = [
    ("OWASP minimum", 2, 19456, 1),
    ("OWASP alternative", 1, 47104, 1),
    ("RFC 9106 low-memory", 3, 65536, 4),
    ("64 MiB, 2 lanes", 3, 65536, 2),
    ("64 MiB, 2 lanes, t=4", 4, 65536, 2),
    ("100 MiB, 2 lanes", 3, 102400, 2),
]


def hasher(t: int, m: int, p: int) -> PasswordHasher:
    return PasswordHasher(time_cost=t, memory_cost=m, parallelism=p, type=Type.ID)


def median_ms(fn, runs: int = 7) -> float:  # type: ignore[no-untyped-def]
    samples = []
    for _ in range(runs):
        start = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - start) * 1000)
    return statistics.median(samples)


def three_at_once(h: PasswordHasher, encoded: str) -> float:
    times: list[float] = []

    def work() -> None:
        start = time.perf_counter()
        h.verify(encoded, SAMPLE)
        times.append((time.perf_counter() - start) * 1000)

    threads = [threading.Thread(target=work) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return max(times)


def main() -> None:
    import os

    rows = [current(), *CANDIDATES]
    print(f"host: {platform.platform()}, cpus: {os.cpu_count()}")
    print("| Parameters | time | MiB | lanes | hash ms | verify ms | 3 at once, slowest ms |")
    print("|---|---|---|---|---|---|---|")
    for label, t, m, p in rows:
        h = hasher(t, m, p)
        encoded = h.hash(SAMPLE)
        hash_ms = median_ms(lambda h=h: h.hash(SAMPLE))
        verify_ms = median_ms(lambda h=h, e=encoded: h.verify(e, SAMPLE))
        print(
            f"| {label} | {t} | {m // 1024} | {p} | {hash_ms:.0f} | {verify_ms:.0f} "
            f"| {three_at_once(h, encoded):.0f} |"
        )


if __name__ == "__main__":
    main()
