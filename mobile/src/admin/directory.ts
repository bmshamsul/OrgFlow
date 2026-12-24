/** Names for the ids in audit entries and login events, from lists the user may already load. */
import { employeesList, usersList, type Employee, type User } from "@orgflow/api-client";
import { useMemo } from "react";

import { call, useLoad, type Loaded } from "./api";
import { useBranches, useDepartments } from "./data";

/** 20 pages of 100: names for up to 2,000 people or accounts. Beyond that the audit log shows
 * "Some user" for an account and the raw value for a person (UI review M14). */
const MAX_PAGES = 20;

/** Accounts by id, so entries can say who acted (only for holders of accounts.user.view). */
export function useAccountDirectory(enabled: boolean): Loaded<Map<string, User>> {
  return useLoad(
    async () => {
      const rows: User[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const result = await call(usersList({ query: { page, page_size: 100 } }));
        if (!result.ok) return result;
        rows.push(...result.data.results);
        if (rows.length >= result.data.count || result.data.results.length === 0) break;
      }
      return { ok: true as const, data: new Map(rows.map((u) => [u.id, u] as const)) };
    },
    "users-directory",
    enabled,
  );
}

/** Department, branch and employee names by id. Employees are loaded only when ``people`` is true. */
export function useKnownNames(people: boolean): Map<string, string> {
  const departments = useDepartments(true);
  const branches = useBranches(true);
  const employees = useLoad(
    async () => {
      const rows: Employee[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const result = await call(employeesList({ query: { page, page_size: 100 } }));
        if (!result.ok) return result;
        rows.push(...result.data.results);
        if (rows.length >= result.data.count || result.data.results.length === 0) break;
      }
      return { ok: true as const, data: rows };
    },
    "employees-directory",
    people,
  );
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const d of departments.data ?? []) map.set(d.id, d.name);
    for (const b of branches.data ?? []) map.set(b.id, b.name);
    for (const e of employees.data ?? []) map.set(e.id, e.full_name);
    return map;
  }, [departments.data, branches.data, employees.data]);
}
