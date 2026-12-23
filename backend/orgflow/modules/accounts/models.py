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
    # Set at sign-in (and when the organization turns the policy on) for a holder of a sensitive
    # level who has no two-step sign-in yet: the API gate then allows only the setup endpoints.
    two_step_required = models.BooleanField(default=False, db_default=False)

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


# --- Authorization (P1-F; authorization-model.md) -----------------------------------------------

SCOPES = ("own", "reports", "department", "branch", "organization")


class Permission(BaseModel):
    """A permission code registered from module manifests at migrate time. Rows are never granted
    to anyone automatically (authorization-model.md 6a rule R2)."""

    class Category(models.TextChoices):
        BUSINESS = "business", "Business"
        MANAGEMENT = "management", "Installation management"

    code = models.CharField(max_length=150, unique=True)
    module = models.CharField(max_length=50)
    description = models.CharField(max_length=300, blank=True, default="")
    category = models.CharField(max_length=12, choices=Category.choices, default=Category.BUSINESS)
    sensitive = models.BooleanField(default=False)
    is_registered = models.BooleanField(default=True)

    class Meta:
        ordering = ("code",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(category__in=["business", "management"]),
                name="chk_permission_category",
            )
        ]

    def __str__(self) -> str:
        return self.code


class Role(BaseModel):
    """A named set of (permission, scope) grants. ``system_key`` marks built-in roles whose grants
    come only from the versioned baseline (6a R1, R9)."""

    name = models.CharField(max_length=100)
    description = models.CharField(max_length=500, blank=True, default="")
    system_key = models.CharField(max_length=50, null=True, blank=True, unique=True)  # noqa: DJ001
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name",)
        constraints = [models.UniqueConstraint(Lower("name"), name="uniq_role_name")]

    @property
    def is_system(self) -> bool:
        return bool(self.system_key)

    def __str__(self) -> str:
        return self.name


class RolePermission(BaseModel):
    role = models.ForeignKey(Role, on_delete=models.CASCADE, related_name="grants")
    permission = models.ForeignKey(Permission, on_delete=models.PROTECT, related_name="grants")
    scope = models.CharField(max_length=12)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["role", "permission", "scope"], name="uniq_role_permission_scope"
            ),
            models.CheckConstraint(
                condition=models.Q(scope__in=list(SCOPES)), name="chk_role_permission_scope"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.role_id}:{self.permission_id}:{self.scope}"


class UserRole(BaseModel):
    """A role assignment. Access targets belong to exactly one assignment (DR-10c)."""

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="role_assignments")
    role = models.ForeignKey(Role, on_delete=models.PROTECT, related_name="assignments")
    assigned_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "role"], name="uniq_user_role")]

    def __str__(self) -> str:
        return f"{self.user_id} has {self.role_id}"


class RoleAssignmentTarget(BaseModel):
    """An explicit department or branch range for the department/branch grants of one assignment."""

    class Kind(models.TextChoices):
        DEPARTMENT = "department", "Department"
        BRANCH = "branch", "Branch"

    assignment = models.ForeignKey(UserRole, on_delete=models.CASCADE, related_name="targets")
    kind = models.CharField(max_length=12, choices=Kind.choices)
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    include_descendants = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind="department", department__isnull=False, branch__isnull=True)
                | models.Q(kind="branch", branch__isnull=False, department__isnull=True),
                name="chk_target_kind",
            ),
            models.UniqueConstraint(
                fields=["assignment", "department"],
                condition=models.Q(kind="department"),
                name="uniq_target_department",
            ),
            models.UniqueConstraint(
                fields=["assignment", "branch"],
                condition=models.Q(kind="branch"),
                name="uniq_target_branch",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.kind} target of {self.assignment_id}"


class TwoStepSecret(BaseModel):
    """The TOTP secret of one account (RFC 6238). Private to ``accounts``: never returned after
    setup, never logged or audited. ``confirmed_at`` stays empty until the first code is checked, so
    an abandoned setup does not switch two-step on. ``last_step`` is the newest time step already
    used, so one code is accepted once."""

    user = models.OneToOneField(User, on_delete=models.PROTECT, related_name="two_step")
    secret = models.CharField(max_length=64)  # base32, 160 random bits
    confirmed_at = models.DateTimeField(null=True, blank=True)
    last_step = models.BigIntegerField(default=0, db_default=0)

    def __str__(self) -> str:
        return f"two-step of {self.user_id}"


class TwoStepRecoveryCode(BaseModel):
    """One-time recovery code, stored only as a hash."""

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="recovery_codes")
    code_hash = models.CharField(max_length=64, unique=True)
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["user", "used_at"], name="idx_recoverycode_user")]

    def __str__(self) -> str:
        return f"recovery code of {self.user_id}"


class TwoStepChallenge(BaseModel):
    """The step between a correct password and a session: short-lived, single use, bound to the
    account and to the client type. Only its hash is stored."""

    user = models.ForeignKey(User, on_delete=models.PROTECT, related_name="two_step_challenges")
    token_hash = models.CharField(max_length=64, unique=True)
    channel = models.CharField(max_length=10)
    device_label = models.CharField(max_length=100, blank=True, default="")
    user_agent = models.CharField(max_length=200, blank=True, default="")
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0, db_default=0)

    def __str__(self) -> str:
        return f"two-step challenge of {self.user_id}"
