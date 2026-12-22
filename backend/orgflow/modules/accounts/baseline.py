"""The Administrator baseline and the reviewed management list (authorization-model.md 6a.2;
DR-10f approved 2026-12-12 with f1 approve, f2 grant_sensitive in the baseline, f3 second account).

Changing these lists is a reviewed code change with a release note (6a R2). Tests assert that the
Administrator role equals ``ADMINISTRATOR_BASELINE`` exactly and that every permission marked
``management`` in a manifest is on ``MANAGEMENT_PERMISSIONS``.
"""

ADMINISTRATOR_KEY = "administrator"
ADMINISTRATOR_NAME = "Administrator"
# The built-in Owner access level (PO decision 2026-12-19): holds every registered permission at
# organization scope. It is the explicit way to give one person everything; the Administrator
# baseline above is unchanged.
OWNER_KEY = "owner"
OWNER_NAME = "Owner"
OWNER_DESCRIPTION = "Everything, across the whole organization."
BASELINE_VERSION = 1

ADMINISTRATOR_BASELINE: tuple[str, ...] = (
    # Organization structure
    "organization.profile.view",
    "organization.profile.update",
    "organization.settings.manage",
    "organization.department.manage",
    "organization.branch.manage",
    # Basic employee directory (non-sensitive fields; f1)
    "people.employee.view",
    "people.employee.create",
    "people.employee.update",
    "people.employee.deactivate",
    "people.employee.transfer",
    # Users and sessions
    "accounts.user.view",
    "accounts.user.create",
    "accounts.user.update",
    "accounts.user.activate",
    "accounts.user.reset_password",
    "accounts.user.link_employee",
    "accounts.session.revoke",
    # Roles (PO decision 2026-12-22: sensitive levels are Owner-only; grant_sensitive is not here)
    "accounts.role.view",
    "accounts.role.manage",
    "accounts.user.assign_role",
    "accounts.admin_role.assign",
    "accounts.sensitive_access.view",
    # Module configuration
    "modules.config.manage",
    # Approval workflows (levels and approvers; no business data, P2-A)
    "approvals.workflow.manage",
    # The company print design (logo, header, footer, look; samples only, no business data)
    "printing.design.manage",
    # Audit and operations
    "audit.log.view",
    "audit.login_history.view",
    "jobs.failed.view",
    "jobs.failed.retry",
)

# Permissions that may carry category "management". Same list as the baseline in Phase 1.
# ``accounts.role.grant_sensitive`` stays a reviewed management permission but only the Owner
# level holds it (access step 1, 2026-12-22).
MANAGEMENT_PERMISSIONS: frozenset[str] = frozenset(ADMINISTRATOR_BASELINE) | {
    "accounts.role.grant_sensitive"
}

# Holding one of these is required to put it into a role or assign a role that contains it, so
# custom roles cannot spread the right to grant privileged access.
PRIVILEGED_PERMISSIONS: frozenset[str] = frozenset(
    {"accounts.admin_role.assign", "accounts.role.grant_sensitive"}
)

# Permissions that are only meaningful for the whole organization (role administration, DR-10d;
# settings, modules, audit). Grants of them at a narrower scope are rejected.
ORGANIZATION_ONLY: frozenset[str] = frozenset(
    {
        "organization.profile.update",
        "organization.settings.manage",
        "accounts.role.view",
        "accounts.role.manage",
        "accounts.user.assign_role",
        "accounts.admin_role.assign",
        "accounts.role.grant_sensitive",
        "accounts.sensitive_access.view",
        "modules.config.manage",
        "approvals.workflow.manage",
        "printing.design.manage",
        "hr.field.manage",
        "attendance.shift.manage",
        "attendance.settings.manage",
        "payroll.component.manage",
        "payroll.structure.manage",
        "payroll.run.process",
        "payroll.run.finalize",
        "payroll.salary.approve",
        "payroll.import.manage",
        "requisitions.type.manage",
        "finance.category.manage",
        "sales.party.view",
        "sales.party.manage",
        "sales.item.manage",
        "sales.tax.manage",
        "sales.settings.manage",
        "forms.form.manage",
        "messaging.admin.moderate",
        "documents.admin.manage",
        "calendar.organization.manage",
        "audit.log.view",
        "audit.login_history.view",
        "jobs.failed.view",
        "jobs.failed.retry",
    }
)


# Default roles created once by bootstrap_organization (PO decision 2026-12-12, decision-register.md
# Part H). Ordinary editable roles: no system key, no sensitive permission, assigned to nobody.
DEFAULT_ROLES: tuple[tuple[str, str, tuple[tuple[str, str], ...]], ...] = (
    ("Employee", "Sees their own directory record.", (("people.employee.view", "own"),)),
    ("Line Manager", "Sees the people who report to them.", (("people.employee.view", "reports"),)),
    (
        "Department Head",
        "Sees everyone in their department and its sub-departments.",
        (("people.employee.view", "department"),),
    ),
    (
        "HR Officer",
        "Maintains the employee directory for the whole organization.",
        (
            ("people.employee.view", "organization"),
            ("people.employee.create", "organization"),
            ("people.employee.update", "organization"),
            ("people.employee.transfer", "organization"),
        ),
    ),
)
