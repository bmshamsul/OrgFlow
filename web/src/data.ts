import {
  branchesList,
  departmentsList,
  employeesList,
  usersList,
  type Branch,
  type Department,
  type Employee,
  type User,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { call } from "./api";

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
