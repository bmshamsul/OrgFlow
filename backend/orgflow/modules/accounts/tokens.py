"""Random credentials and their hashes. Plain values exist only in responses and cookies."""

import hashlib
import hmac
import secrets

from django.conf import settings


def new_secret() -> str:
    """A 256-bit random value, URL-safe."""
    return secrets.token_urlsafe(32)


def digest(value: str) -> str:
    """SHA-256 of a high-entropy credential (no slow hash needed, 3a.2)."""
    return hashlib.sha256(value.encode()).hexdigest()


def identifier_hash(identifier: str) -> str:
    """Keyed hash of a login identifier for login history and throttling."""
    normalized = identifier.strip().lower()
    return hmac.new(settings.SECRET_KEY.encode(), normalized.encode(), hashlib.sha256).hexdigest()


def same(a: str, b: str) -> bool:
    return hmac.compare_digest(a, b)
