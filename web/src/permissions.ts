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
