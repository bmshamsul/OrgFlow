"""Password hashing and validation (security-architecture.md 3a.5, 3a.8 item 5)."""

from typing import Any

from django.contrib.auth.hashers import Argon2PasswordHasher, check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError

from orgflow.common.errors import ValidationFailed


class OrgFlowArgon2Hasher(Argon2PasswordHasher):
    """Argon2id with a time cost above the library default (2). Memory and parallelism keep the
    library values (100 MiB, 8 lanes) until the P1-K benchmark on the target VPS. Changing a
    parameter makes ``verify`` rehash on the next successful login."""

    algorithm = "argon2"
    time_cost = 3


_DUMMY: str | None = None


def dummy_check(password: str) -> None:
    """Spend the same work as a real verification when the account does not exist (3a.4)."""
    global _DUMMY
    if _DUMMY is None:
        _DUMMY = make_password("orgflow-dummy-password-for-timing")
    check_password(password, _DUMMY)


def hash_password(password: str) -> str:
    return make_password(password)


def verify(password: str, encoded: str, on_rehash: Any = None) -> bool:
    if not encoded:
        dummy_check(password)
        return False
    return bool(check_password(password, encoded, setter=on_rehash))


def validate_new_password(password: str, user: Any = None) -> None:
    if not isinstance(password, str) or not password:
        raise ValidationFailed(
            details=[
                {"field": "new_password", "code": "REQUIRED", "message": "This field is required."}
            ]
        )
    if len(password) > 256:
        raise ValidationFailed(
            details=[
                {
                    "field": "new_password",
                    "code": "MAX_LENGTH",
                    "message": "At most 256 characters.",
                }
            ]
        )
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise ValidationFailed(
            details=[
                {
                    "field": "new_password",
                    "code": (e.code or "INVALID").upper(),
                    "message": str(e.message % (e.params or {})),
                }
                for e in exc.error_list
            ]
        ) from exc
