import type { Me } from "@orgflow/api-client";

/** Usability only (security-architecture.md: the server enforces every call). */
export function can(me: Me | null | undefined, permission: string): boolean {
  return Boolean(me && (me.permissions[permission]?.length ?? 0) > 0);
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
