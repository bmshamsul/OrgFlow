import type { Department } from "@orgflow/api-client";

export type DepartmentNode = { department: Department; depth: number; childCount: number };

/** Departments ordered parents before children with their depth (orphans stay at the top level). */
export function departmentTree(rows: Department[]): DepartmentNode[] {
  const known = new Set(rows.map((d) => d.id));
  const children = (parent: string | null) =>
    rows
      .filter((d) =>
        parent === null ? !d.parent_id || !known.has(d.parent_id) : d.parent_id === parent,
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  const result: DepartmentNode[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const d of children(parent)) {
      result.push({ department: d, depth, childCount: children(d.id).length });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return result;
}
