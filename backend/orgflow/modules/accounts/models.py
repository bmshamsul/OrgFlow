"""Users, sessions and tokens, login history and reset tokens. Private: other modules use
``orgflow.modules.accounts.interface``.

``AuthSession`` is the single session record for both clients (3a.8 item 4): a web session (cookie
key) or a mobile token family. Every credential is a 256-bit random value stored only as its
SHA-256 hash.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel, current_time


class User(BaseModel):
    """A login account (DR-11: optional one-to-one link to an employee; DR-18: email login)."""

    email = models.EmailField(max_length=254)
    display_name = models.CharField(max_length=150, blank=True, default="")
    password = models.CharField(max_length=256, blank=True, default="")
    is_active = models.BooleanField(default=True)
    must_change_password = models.BooleanField(default=False)
    employee = models.OneToOneField(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="user"
    )
    last_login_at = models.DateTimeField(null=True, blank=True)
    password_changed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(Lower("email"), name="uniq_user_email")]

    @property
    def is_authenticated(self) -> bool:
        return True

    @property
    def is_anonymous(self) -> bool:
        return False

    def __str__(self) -> str:
        return self.email


class AuthSession(BaseModel):
    class Kind(models.TextChoices):
        WEB = "web", "Web session"
        MOBILE = "mobile", "Mobile token family"

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="auth_sessions")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    # Web: hash of the cookie key. Mobile: empty (tokens are in AuthToken).
    key_hash = models.CharField(max_length=64, null=True, blank=True, unique=True)  # noqa: DJ001
    device_label = models.CharField(max_length=100, blank=True, default="")
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=200, blank=True, default="")
    last_seen_at = models.DateTimeField(default=current_time)
    idle_expires_at = models.DateTimeField(null=True, blank=True)
    absolute_expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(max_length=40, blank=True, default="")

    class Meta:
        indexes = [models.Index(fields=["user", "revoked_at"], name="idx_authsession_user")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=["web", "mobile"]), name="chk_authsession_kind"
            ),
            models.CheckConstraint(
                condition=models.Q(kind="mobile") | models.Q(key_hash__isnull=False),
                name="chk_authsession_web_key",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind} session of {self.user_id}"


class AuthToken(BaseModel):
    """A mobile access or refresh token of one family. ``rotated_at`` marks a refresh token that was
    exchanged; presenting it again is reuse."""

    class Kind(models.TextChoices):
        ACCESS = "access", "Access"
        REFRESH = "refresh", "Refresh"

    session = models.ForeignKey(AuthSession, on_delete=models.PROTECT, related_name="tokens")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    rotated_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["session", "kind"], name="idx_authtoken_session")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=["access", "refresh"]), name="chk_authtoken_kind"
            )
        ]

    def __str__(self) -> str:
        return f"{self.kind} token of {self.session_id}"


class LoginEvent(models.Model):
    """Login history (USR-07) and the source of login throttling (3a.4). The identifier is stored as
    a keyed hash; the plain email of an unknown account is never stored."""

    class Outcome(models.TextChoices):
        SUCCESS = "success", "Success"
        FAILURE = "failure", "Failure"
        THROTTLED = "throttled", "Throttled"
        LOGOUT = "logout", "Logout"
        PASSWORD_RESET = "password_reset", "Password reset"  # secret-scan: allow (enum label)

    id = models.BigAutoField(primary_key=True)
    at = models.DateTimeField(default=current_time)
    user = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.PROTECT, related_name="login_events"
    )
    identifier_hash = models.CharField(max_length=64)
    ip = models.GenericIPAddressField(null=True, blank=True)
    channel = models.CharField(max_length=10)
    outcome = models.CharField(max_length=20, choices=Outcome.choices)
    reason = models.CharField(max_length=40, blank=True, default="")
    user_agent = models.CharField(max_length=200, blank=True, default="")

    class Meta:
        indexes = [
            models.Index(fields=["identifier_hash", "ip", "at"], name="idx_loginevent_pair"),
            models.Index(fields=["ip", "at"], name="idx_loginevent_ip"),
            models.Index(fields=["user", "-at"], name="idx_loginevent_user"),
        ]

    def __str__(self) -> str:
        return f"{self.at:%Y-%m-%dT%H:%M:%SZ} {self.outcome}"


class PasswordResetToken(BaseModel):
    """Self-service reset token (DR-18, only with SMTP): single use, 30 minutes, newest only."""

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="reset_tokens")
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    def __str__(self) -> str:
        return f"reset token of {self.user_id}"
