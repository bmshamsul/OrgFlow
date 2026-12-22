import {
  branchesList,
  organizationGet,
  permissionsList,
  referenceData,
  rolesList,
  type ReferenceData,
  type Role,
  departmentsList,
  employeesList,
  usersList,
  type Branch,
  type Department,
  type Permission,
  type Employee,
  type User,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import type { ComboOption } from "./components/Combobox";
import { call } from "./api";
import { can } from "./permissions";
import { useSession } from "./session";
import { t } from "./strings";

async function all<T>(
  load: (page: number) => Promise<{ results: T[]; count: number }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page < 100; page += 1) {
    const result = await load(page);
    rows.push(...result.results);
    if (rows.length >= result.count || result.results.length === 0) break;
  }
  return rows;
}

/** Every registered permission (there are more than one page of them). */
export async function loadAllPermissions() {
  const rows: Permission[] = [];
  for (let page = 1; page < 20; page += 1) {
    const result = await call(permissionsList({ query: { page, page_size: 100 } }));
    rows.push(...result.results);
    if (result.results.length < 100 || rows.length >= result.count) break;
  }
  return rows;
}

export function useDepartments(includeInactive = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["departments", { includeInactive }],
    queryFn: () =>
      all<Department>((page) =>
        call(
          departmentsList({
            query: { page, page_size: 100, include_inactive: includeInactive || undefined },
          }),
        ),
      ),
  });
}

export function useBranches(includeInactive = false, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["branches", { includeInactive }],
    queryFn: () =>
      all<Branch>((page) =>
        call(
          branchesList({
            query: { page, page_size: 100, include_inactive: includeInactive || undefined },
          }),
        ),
      ),
  });
}

/** Department names with their path, for selects ("Engineering / Backend"). */
export function departmentOptions(
  departments: Department[] | undefined,
): { value: string; label: string }[] {
  const byId = new Map((departments ?? []).map((d) => [d.id, d]));
  const path = (d: Department): string => {
    const names = [d.name];
    let parent = d.parent_id ? byId.get(d.parent_id) : undefined;
    for (let depth = 0; parent && depth < 50; depth += 1) {
      names.unshift(parent.name);
      parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
    }
    return names.join(" / ");
  };
  return (departments ?? [])
    .filter((d) => d.is_active)
    .map((d) => ({ value: d.id, label: path(d) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Active employees visible to the user: up to five pages of 100 (enough for the Home summaries). */
export function useAllEmployees(enabled = true) {
  return useQuery({
    queryKey: ["employees-all"],
    enabled,
    queryFn: async () => {
      const rows: Employee[] = [];
      let count = 0;
      for (let page = 1; page <= 5; page += 1) {
        const result = await call(employeesList({ query: { page, page_size: 100 } }));
        count = result.count;
        rows.push(...result.results);
        if (rows.length >= result.count || result.results.length === 0) break;
      }
      return { rows, count };
    },
  });
}

/** Accounts by id, for showing who did something (only for holders of accounts.user.view). */
export function useAccountDirectory(enabled: boolean) {
  return useQuery({
    queryKey: ["users-directory"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const rows: User[] = [];
      for (let page = 1; page <= 5; page += 1) {
        const result = await call(usersList({ query: { page, page_size: 100 } }));
        rows.push(...result.results);
        if (rows.length >= result.count || result.results.length === 0) break;
      }
      return new Map(rows.map((u) => [u.id, u] as const));
    },
  });
}

/** Names for the ids in audit entries, from lists the user is already allowed to load. */
export function useKnownNames(employees: Employee[] | undefined) {
  const departments = useDepartments(true);
  const branches = useBranches(true);
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments.data ?? []) map.set(d.id, d.name);
    for (const b of branches.data ?? []) map.set(b.id, b.name);
    for (const e of employees ?? []) map.set(e.id, e.full_name);
    return map;
  }, [departments.data, branches.data, employees]);
}

// --- choice lists (fixed data is chosen from a searchable list, never typed) -----------------------

export function useReferenceData() {
  return useQuery({
    queryKey: ["reference-data"],
    queryFn: () => call(referenceData()),
    staleTime: Infinity,
  });
}

/** The organization's country, used to pick the default phone country code (empty when unknown or
 * when the user may not read the organization profile). */
export function useOrganizationCountry(): string | undefined {
  const { me } = useSession();
  const query = useQuery({
    queryKey: ["organization"],
    queryFn: () => call(organizationGet()),
    enabled: can(me, "organization.profile.view"),
    staleTime: 60_000,
    retry: false,
  });
  return query.data?.country || undefined;
}

export function useRoles(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["roles"],
    queryFn: () => call(rolesList({ query: { page_size: 100 } })),
    select: (page): Role[] => page.results,
  });
}

export const countryOptions = (data: ReferenceData | undefined): ComboOption[] =>
  (data?.countries ?? []).map((c) => ({ value: c.code, label: c.name, keywords: c.code }));

export const currencyOptions = (data: ReferenceData | undefined): ComboOption[] =>
  (data?.currencies ?? []).map((c) => ({
    value: c.code,
    label: `${c.name} (${c.code})`,
    keywords: c.code,
  }));

export const languageOptions = (data: ReferenceData | undefined): ComboOption[] =>
  (data?.languages ?? []).map((l) => ({ value: l.code, label: l.name, keywords: l.code }));

const offsetCache = new Map<string, string>();

/** "+06:00" for a zone right now (daylight saving included); empty when the runtime cannot tell. */
export function utcOffset(zone: string): string {
  const cached = offsetCache.get(zone);
  if (cached !== undefined) return cached;
  let result: string;
  try {
    const part = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    // "GMT+06:00", or just "GMT" for zero offset.
    result = part ? part.replace("GMT", "") || "+00:00" : "";
  } catch {
    result = "";
  }
  offsetCache.set(zone, result);
  return result;
}

/** "Asia/Dhaka" becomes label "Dhaka" in group "Asia", with its UTC offset as detail. */
export function timezoneOptions(zones: string[] | undefined): ComboOption[] {
  const options = (zones ?? []).map((zone) => {
    const slash = zone.indexOf("/");
    const group = slash > 0 ? zone.slice(0, slash) : t("other");
    const city = (slash > 0 ? zone.slice(slash + 1) : zone)
      .replace(/_/g, " ")
      .replace(/\//g, " / ");
    const offset = utcOffset(zone);
    return {
      value: zone,
      label: city,
      group,
      detail: offset ? t("utcOffset", { offset }) : undefined,
      keywords: zone,
      display: `${group} / ${city}${offset ? ` (${t("utcOffset", { offset })})` : ""}`,
    };
  });
  return options.sort(
    (a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.label.localeCompare(b.label),
  );
}

/** The Owner level is offered only to an Owner (``allowOwner``); the server enforces it too. */
export const roleOptions = (
  roles: Role[] | undefined,
  allowOwner = false,
  /** Level ids that hold a sensitive right: only an Owner may give them (the server decides). */
  sensitiveLevels: ReadonlySet<string> = new Set(),
): ComboOption[] =>
  (roles ?? [])
    .filter((r) => r.is_active && (allowOwner || r.system_key !== "owner"))
    .map((r) => {
      const locked = !allowOwner && sensitiveLevels.has(r.id);
      return {
        value: r.id,
        label: r.name,
        detail: locked ? t("ownerOnlyGive") : r.description || undefined,
        disabled: locked,
      };
    });

/** Ids of the levels that hold at least one sensitive permission. */
export function sensitiveLevelIds(
  roles: Role[] | undefined,
  permissions: readonly Permission[] | undefined,
): Set<string> {
  const sensitive = new Set((permissions ?? []).filter((p) => p.sensitive).map((p) => p.code));
  return new Set(
    (roles ?? []).filter((r) => r.grants.some((g) => sensitive.has(g.permission))).map((r) => r.id),
  );
}

/** Loads the permission list once for the lock notes (only needed by someone who is not an Owner). */
export function useSensitiveLevels(roles: Role[] | undefined, owner: boolean): Set<string> {
  // The list is only needed once the levels were loaded, which takes accounts.role.view too.
  const permissions = useQuery({
    enabled: !owner && roles !== undefined,
    queryKey: ["permissions"],
    queryFn: loadAllPermissions,
    staleTime: 5 * 60_000,
  });
  return useMemo(() => sensitiveLevelIds(roles, permissions.data), [roles, permissions.data]);
}

export const branchOptions = (branches: Branch[] | undefined): ComboOption[] =>
  (branches ?? [])
    .filter((b) => b.is_active)
    .map((b) => ({ value: b.id, label: b.name, detail: b.city || undefined }))
    .sort((a, b) => a.label.localeCompare(b.label));

export const departmentComboOptions = (departments: Department[] | undefined): ComboOption[] =>
  departmentOptions(departments).map((o) => ({ value: o.value, label: o.label }));
