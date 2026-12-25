import type { Me } from "@orgflow/api-client";

/** Usability only (security-architecture.md: the server enforces every call). */
export function can(me: Me | null | undefined, permission: string): boolean {
  return Boolean(me && (me.permissions[permission]?.length ?? 0) > 0);
}

/**
 * Whether the permission can apply to this particular person. A permission held only with the
 * "own" scope reaches nobody but the signed-in person, so a tab or button for someone else's record
 * would only end in "not found". Wider scopes (reports, department, branch) depend on the
 * organization and are decided by the server.
 */
export function canFor(
  me: Me | null | undefined,
  permission: string,
  employeeId: string | undefined,
): boolean {
  const scopes = me?.permissions[permission] ?? [];
  if (scopes.length === 0) return false;
  if (scopes.some((scope) => scope !== "own")) return true;
  return Boolean(employeeId) && me?.employee?.id === employeeId;
}

/** The built-in Owner access level (usability only; the server decides who may give it). */
export const OWNER_KEY = "owner";

export function isOwner(me: Me | null | undefined): boolean {
  return Boolean(me?.roles.some((r) => r.system_key === OWNER_KEY));
}

export function canEverywhere(me: Me | null | undefined, permission: string): boolean {
  return Boolean(me?.permissions[permission]?.includes("organization"));
}

export function moduleOn(me: Me | null | undefined, key: string): boolean {
  return Boolean(me?.modules.some((m) => m.key === key));
}

export function featureOn(me: Me | null | undefined, module: string, feature: string): boolean {
  return Boolean(
    me?.modules.find((m) => m.key === module)?.features.includes(`${module}.${feature}`),
  );
}

/** The built-in Administrator level (usability only). */
export const ADMINISTRATOR_KEY = "administrator";

/**
 * Permissions of the reviewed management list (backend accounts/baseline.py
 * ``MANAGEMENT_PERMISSIONS``). Keep in step with ``mobile/src/admin/permissions.ts``.
 */
export const MANAGEMENT_PERMISSIONS: readonly string[] = [
  "organization.profile.update",
  "organization.settings.manage",
  "organization.department.manage",
  "organization.branch.manage",
  "people.employee.create",
  "people.employee.update",
  "people.employee.deactivate",
  "people.employee.transfer",
  "accounts.user.view",
  "accounts.user.create",
  "accounts.user.update",
  "accounts.user.activate",
  "accounts.user.reset_password",
  "accounts.user.link_employee",
  "accounts.session.revoke",
  "accounts.role.view",
  "accounts.role.manage",
  "accounts.user.assign_role",
  "accounts.admin_role.assign",
  "accounts.sensitive_access.view",
  "modules.config.manage",
  "approvals.workflow.manage",
  "printing.design.manage",
  "recruitment.addon.manage",
  "audit.log.view",
  "audit.login_history.view",
  "jobs.failed.view",
  "jobs.failed.retry",
];

/**
 * Whether the person's rights reach further than their own record: the menu is short for everyone
 * else. People view at any scope but "own", structure or settings management, any management
 * permission, or the Owner or Administrator level. Menus only hide entries; the server decides.
 */
export function reachBeyondOwn(me: Me | null | undefined): boolean {
  if (!me) return false;
  if (me.roles.some((r) => r.system_key === OWNER_KEY || r.system_key === ADMINISTRATOR_KEY)) {
    return true;
  }
  if ((me.permissions["people.employee.view"] ?? []).some((scope) => scope !== "own")) return true;
  return MANAGEMENT_PERMISSIONS.some((code) => (me.permissions[code]?.length ?? 0) > 0);
}

/** Whether the permission is held at a scope other than "own" (it can reach other people). */
export function reachesOthers(me: Me | null | undefined, ...codes: string[]): boolean {
  return codes.some((code) => (me?.permissions[code] ?? []).some((scope) => scope !== "own"));
}

/** Held permission codes that start with a prefix (usability only). */
export function heldWith(me: Me | null | undefined, prefix: string): string[] {
  return Object.keys(me?.permissions ?? {}).filter((code) => code.startsWith(prefix));
}

/** Held report permissions (the Reports entry of the hub). */
export function reportCodes(me: Me | null | undefined): string[] {
  return Object.keys(me?.permissions ?? {}).filter(
    (code) =>
      code.endsWith(".report.view") ||
      code === "payroll.cost.view" ||
      code === "finance.budget_summary.view",
  );
}

/** The rights that feed the company overview (one per provider; keep in step with the modules'
 * `register_overview_provider(permissions=...)`). */
export const OVERVIEW_CODES = [
  "people.report.view",
  "attendance.report.view",
  "leave.report.view",
  "requisitions.report.view",
  "tasks.report.view",
  "sales.report.view",
  "organization.report.view",
  "finance.report.view",
  "finance.budget.view",
  "finance.budget_summary.view",
  "payroll.cost.view",
] as const;

/** Whether the overview has anything for this person (the server decides what; this only avoids
 * asking when no right feeds it). */
export function mayOpenOverview(me: Me | null | undefined): boolean {
  return OVERVIEW_CODES.some((code) => (me?.permissions[code]?.length ?? 0) > 0);
}
