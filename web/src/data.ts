import { branchesList, departmentsList, type Branch, type Department } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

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

export function useDepartments(includeInactive = false) {
  return useQuery({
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

export function useBranches(includeInactive = false) {
  return useQuery({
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
