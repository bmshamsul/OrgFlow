from django.contrib.auth.hashers import Argon2PasswordHasher


class FastArgon2Hasher(Argon2PasswordHasher):
    """Test-only: same algorithm with tiny cost parameters."""

    time_cost = 1
    memory_cost = 256
    parallelism = 1


class FastArgon2HasherV2(FastArgon2Hasher):
    """Same cheap hasher with a different time cost, to prove rehash on parameter change."""

    time_cost = 2
