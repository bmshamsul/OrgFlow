/** Shared loads for the administration screens. */
import {
  branchesList,
  departmentsList,
  employeesManagerSuggestions,
  jobTitlesList,
  organizationGet,
  permissionsList,
  rolesList,
  type Branch,
  type Department,
  type ManagerSuggestions,
  type Permission,
  type Role,
} from "@orgflow/api-client";
import { useEffect, useState } from "react";

import type { PickerOption } from "../ui";
import { call, useLoad, type Loaded, type Outcome } from "./api";

export function useDepartments(enabled = true): Loaded<Department[]> {
  const loaded = useLoad(
    async () => {
      const result = await call(departmentsList({ query: { page_size: 100 } }));
      return result.ok ? { ok: true as const, data: result.data.results } : result;
    },
    "departments",
    enabled,
  );
  return loaded;
}

export function useBranches(enabled = true): Loaded<Branch[]> {
  return useLoad(
    async () => {
      const result = await call(branchesList({ query: { page_size: 100 } }));
      return result.ok ? { ok: true as const, data: result.data.results } : result;
    },
    "branches",
    enabled,
  );
}

/** The organization's job titles; fresh each time a form opens (others add titles too). */
export function useJobTitles(enabled = true): Loaded<string[]> {
  return useLoad(
    async () => {
      const result = await call(jobTitlesList());
      return result.ok ? { ok: true as const, data: result.data.results } : result;
    },
    "job-titles",
    enabled,
  );
}

/** Every registered permission: there are more than one page of them. */
export async function loadAllPermissions(): Promise<Outcome<Permission[]>> {
  const rows: Permission[] = [];
  for (let page = 1; page < 20; page += 1) {
    const result = await call(permissionsList({ query: { page, page_size: 100 } }));
    if (!result.ok) return result;
    rows.push(...result.data.results);
    if (result.data.results.length < 100 || rows.length >= result.data.count) break;
  }
  return { ok: true, data: rows };
}

export function useRoles(enabled = true): Loaded<Role[]> {
  return useLoad(
    async () => {
      const result = await call(rolesList({ query: { page_size: 100 } }));
      return result.ok ? { ok: true as const, data: result.data.results } : result;
    },
    "roles",
    enabled,
  );
}

/** Manager suggestions for a placement; empty until both department and branch are chosen. */
export function useManagerSuggestions(
  department: string,
  branch: string,
  employee?: string,
): { data: ManagerSuggestions | null; loading: boolean } {
  const ready = Boolean(department && branch);
  const loaded = useLoad(
    () => call(employeesManagerSuggestions({ query: { department, branch, employee } })),
    `${department}|${branch}|${employee ?? ""}`,
    ready,
  );
  return { data: ready ? loaded.data : null, loading: ready && loaded.loading };
}

let organizationCountry: Promise<string> | null = null;

/** The organization's country (for the default phone code); "" when the caller cannot read it. */
export function useOrganizationCountry(): string {
  const [country, setCountry] = useState("");
  useEffect(() => {
    let active = true;
    organizationCountry ??= call(organizationGet()).then((r) => (r.ok ? r.data.country : ""));
    void organizationCountry.then((value) => {
      if (active) setCountry(value);
    });
    return () => {
      active = false;
    };
  }, []);
  return country;
}

/** Test hook: forget the cached organization country. */
export function resetOrganizationCountry(): void {
  organizationCountry = null;
}

export const departmentOptions = (rows: Department[] | null): PickerOption[] => {
  const all = rows ?? [];
  const byId = new Map(all.map((d) => [d.id, d]));
  const path = (d: Department): string => {
    const names = [d.name];
    let up = d.parent_id ? byId.get(d.parent_id) : undefined;
    for (let i = 0; up && i < 20; i += 1) {
      names.unshift(up.name);
      up = up.parent_id ? byId.get(up.parent_id) : undefined;
    }
    return names.join(" › ");
  };
  return all
    .filter((d) => d.is_active)
    .map((d) => ({ key: d.id, label: d.name, detail: d.parent_id ? path(d) : d.code || undefined }))
    .sort((a, b) => a.label.localeCompare(b.label));
};

export const branchOptions = (rows: Branch[] | null): PickerOption[] =>
  (rows ?? [])
    .filter((b) => b.is_active)
    .map((b) => ({
      key: b.id,
      label: b.name,
      detail: [b.code, b.city].filter(Boolean).join(" · ") || undefined,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
