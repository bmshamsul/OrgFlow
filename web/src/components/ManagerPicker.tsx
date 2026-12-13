import {
  employeesManagerSuggestions,
  type ManagerSuggestion,
  type ManagerSuggestions,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { call } from "../api";
import { useBranches, useDepartments } from "../data";
import { t, type MessageKey } from "../strings";
import { EmployeePicker, type PersonRef, type SuggestionGroup } from "./EmployeePicker";

/** Suggested managers for a placement, from the server (it knows the hierarchy and what the caller
 * may see). ``employee`` is the person being edited: they and their reports are left out. */
export function useManagerSuggestions(departmentId: string, branchId: string, employee?: string) {
  return useQuery({
    queryKey: ["manager-suggestions", { departmentId, branchId, employee: employee ?? null }],
    queryFn: () =>
      call(
        employeesManagerSuggestions({
          query: { department: departmentId, branch: branchId, employee },
        }),
      ),
    enabled: Boolean(departmentId && branchId),
    retry: false,
    staleTime: 30_000,
  });
}

const REASONS: Record<ManagerSuggestion["reason"], MessageKey> = {
  team_manager: "reasonTeamManager",
  department_head_here: "reasonDepartmentHeadHere",
  branch_head: "reasonBranchHead",
  department_head: "reasonDepartmentHead",
  parent_department_head: "reasonParentDepartmentHead",
};

/** The person the server recommends, as a picker value. */
export function recommendedPerson(
  data: ManagerSuggestions | undefined,
  kind: "line" | "dotted_line",
): PersonRef | null {
  const id =
    kind === "line" ? data?.recommended?.manager_id : data?.recommended?.dotted_line_manager_id;
  if (!id) return null;
  return data?.[kind].find((s) => s.employee.id === id)?.employee ?? null;
}

/**
 * Chooser for the person an employee reports to (``kind="line"``) or the optional dotted-line
 * manager. Once a branch and a department are chosen the server's suggestions come first, each with
 * the reason; anyone the user can see can still be found by search.
 */
export function ManagerPicker({
  label,
  value,
  onChange,
  departmentId,
  branchId,
  exclude,
  error,
  kind = "line",
  hint,
  note,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  departmentId: string;
  branchId: string;
  /** The employee being placed (never offered, nor their reports). */
  exclude?: string;
  error?: string;
  kind?: "line" | "dotted_line";
  hint?: string;
  /** Shown under the field, for example that the value is a suggestion. */
  note?: string;
}) {
  const suggestions = useManagerSuggestions(departmentId, branchId, exclude);
  const departments = useDepartments();
  const branches = useBranches();
  const departmentName = departments.data?.find((d) => d.id === departmentId)?.name ?? "";
  const branchName = branches.data?.find((b) => b.id === branchId)?.name ?? "";

  const groups = useMemo<SuggestionGroup[] | undefined>(() => {
    const list = suggestions.data?.[kind];
    if (!list || list.length === 0) return undefined;
    return [
      {
        label: t("suggested"),
        people: list.map((s) => s.employee),
        note: Object.fromEntries(
          list.map((s) => [
            s.employee.id,
            t(REASONS[s.reason], { department: departmentName, branch: branchName }),
          ]),
        ),
      },
    ];
  }, [suggestions.data, kind, departmentName, branchName]);

  const shownHint = [hint, note].filter(Boolean).join(" ") || undefined;
  return (
    <EmployeePicker
      label={label}
      value={value}
      onChange={onChange}
      exclude={exclude}
      error={error}
      groups={groups}
      hint={shownHint}
    />
  );
}
