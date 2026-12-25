/** What the signed-in user may do (usability only: the server enforces every call). */
import type { Me, Role } from "@orgflow/api-client";

import { can } from "../session";

export { can };

/**
 * Whether the permission can apply to this particular person. A permission held only with the
 * "own" scope reaches nobody but the signed-in person, so a tab for someone else's record would only
 * end in "not found". Wider scopes (reports, department, branch) are decided by the server.
 * (Same rule as canFor in web/src/permissions.ts.)
 */
export function canFor(me: Me | null, permission: string, employeeId: string | undefined): boolean {
  const scopes = me?.permissions[permission] ?? [];
  if (scopes.length === 0) return false;
  if (scopes.some((scope) => scope !== "own")) return true;
  return Boolean(employeeId) && me?.employee?.id === employeeId;
}

/** The built-in Owner access level (usability only; the server decides who may give it). */
export const OWNER_KEY = "owner";

export function isOwner(me: Me | null): boolean {
  return Boolean(me?.roles.some((r) => r.system_key === OWNER_KEY));
}

/** Active access levels that may be offered to this person: the Owner level only to an Owner. */
export function offerableLevels(roles: Role[] | null | undefined, me: Me | null): Role[] {
  const owner = isOwner(me);
  return (roles ?? []).filter((r) => r.is_active && (owner || r.system_key !== OWNER_KEY));
}

/** Ids of the levels that hold a sensitive right: only an Owner may give those (usability only). */
export function sensitiveLevelIds(
  roles: Role[] | null | undefined,
  permissions: readonly { code: string; sensitive: boolean }[] | null | undefined,
): Set<string> {
  const sensitive = new Set((permissions ?? []).filter((p) => p.sensitive).map((p) => p.code));
  return new Set(
    (roles ?? []).filter((r) => r.grants.some((g) => sensitive.has(g.permission))).map((r) => r.id),
  );
}

export function canEverywhere(me: Me | null, permission: string): boolean {
  return Boolean(me?.permissions[permission]?.includes("organization"));
}

export function moduleOn(me: Me | null, key: string): boolean {
  return Boolean(me?.modules.some((m) => m.key === key));
}

export type AdminAccess = {
  addEmployee: boolean;
  editEmployee: boolean;
  transferEmployee: boolean;
  deactivateEmployee: boolean;
  /** The Access tab: the account of an employee. */
  viewAccess: boolean;
  createAccount: boolean;
  assignLevel: boolean;
  resetPassword: boolean;
  activateAccount: boolean;
  manageDepartments: boolean;
  /** Top-level departments need organization-wide department management. */
  departmentsEverywhere: boolean;
  manageBranches: boolean;
  /** The employee list (to choose a head or a manager). */
  browsePeople: boolean;
};

export function adminAccess(me: Me | null): AdminAccess {
  const people = moduleOn(me, "people");
  const organization = moduleOn(me, "organization");
  return {
    addEmployee: people && can(me, "people.employee.create"),
    editEmployee: people && can(me, "people.employee.update"),
    transferEmployee: people && can(me, "people.employee.transfer"),
    deactivateEmployee: people && can(me, "people.employee.deactivate"),
    viewAccess: can(me, "accounts.user.view"),
    createAccount: can(me, "accounts.user.create"),
    assignLevel: can(me, "accounts.user.assign_role"),
    resetPassword: can(me, "accounts.user.reset_password"),
    activateAccount: can(me, "accounts.user.activate"),
    manageDepartments: organization && can(me, "organization.department.manage"),
    departmentsEverywhere: organization && canEverywhere(me, "organization.department.manage"),
    manageBranches: organization && can(me, "organization.branch.manage"),
    browsePeople: people && can(me, "people.employee.view"),
  };
}

export type AdminAreas = {
  organization: boolean;
  users: boolean;
  accessLevels: boolean;
  modules: boolean;
  audit: boolean;
  jobs: boolean;
  logins: boolean;
};

/** The administration areas this user may open (same permissions as the web navigation). */
export function adminAreas(me: Me | null): AdminAreas {
  return {
    organization: can(me, "organization.profile.view"),
    users: can(me, "accounts.user.view"),
    accessLevels: can(me, "accounts.role.view"),
    modules: can(me, "modules.config.manage"),
    audit: can(me, "audit.log.view"),
    jobs: can(me, "jobs.failed.view"),
    logins: can(me, "audit.login_history.view"),
  };
}

export const hasAdminAreas = (me: Me | null): boolean =>
  Object.values(adminAreas(me)).some(Boolean);

/** The built-in Administrator level (usability only). */
export const ADMINISTRATOR_KEY = "administrator";

/**
 * Permissions of the reviewed management list (backend accounts/baseline.py
 * ``MANAGEMENT_PERMISSIONS``). Keep in step with ``web/src/permissions.ts``.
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
export function reachBeyondOwn(me: Me | null): boolean {
  if (!me) return false;
  if (me.roles.some((r) => r.system_key === OWNER_KEY || r.system_key === ADMINISTRATOR_KEY)) {
    return true;
  }
  if ((me.permissions["people.employee.view"] ?? []).some((scope) => scope !== "own")) return true;
  return MANAGEMENT_PERMISSIONS.some((code) => (me.permissions[code]?.length ?? 0) > 0);
}

/** Whether the permission is held at a scope other than "own" (it can reach other people). */
export function reachesOthers(me: Me | null, ...codes: string[]): boolean {
  return codes.some((code) => (me?.permissions[code] ?? []).some((scope) => scope !== "own"));
}
