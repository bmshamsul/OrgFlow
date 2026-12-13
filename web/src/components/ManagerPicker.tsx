import { departmentsGet, employeesGet, employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { call } from "../api";
import { t } from "../strings";
import { EmployeePicker, type PersonRef, type SuggestionGroup } from "./EmployeePicker";

/**
 * Manager chooser for an employee being placed. Once a branch and a department are chosen it offers,
 * first, the department head and the active people of that department and branch, then the rest of
 * the department in other branches, then anyone the user can search. Nothing is restricted.
 */
export function ManagerPicker({
  label,
  value,
  onChange,
  departmentId,
  branchId,
  exclude,
  error,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  departmentId: string;
  branchId: string;
  /** The employee being placed (never offered as their own manager). */
  exclude?: string;
  error?: string;
}) {
  const ready = Boolean(departmentId && branchId);
  const department = useQuery({
    queryKey: ["department", departmentId],
    queryFn: () => call(departmentsGet({ path: { department_id: departmentId } })),
    enabled: ready,
    retry: false,
    staleTime: 30_000,
  });
  const headId = department.data?.head_id ?? "";
  const head = useQuery({
    queryKey: ["employee", headId],
    queryFn: () => call(employeesGet({ path: { employee_id: headId } })),
    enabled: ready && Boolean(headId),
    retry: false,
    staleTime: 30_000,
  });
  const here = useQuery({
    queryKey: ["employees", { suggest: "department-branch", departmentId, branchId }],
    queryFn: () =>
      call(employeesList({ query: { department: departmentId, branch: branchId, page_size: 50 } })),
    enabled: ready,
    retry: false,
    staleTime: 30_000,
  });
  const elsewhere = useQuery({
    queryKey: ["employees", { suggest: "department", departmentId }],
    queryFn: () => call(employeesList({ query: { department: departmentId, page_size: 50 } })),
    enabled: ready,
    retry: false,
    staleTime: 30_000,
  });

  const groups = useMemo<SuggestionGroup[] | undefined>(() => {
    if (!ready) return undefined;
    const active = (e: Employee) => e.status === "active" && e.id !== exclude;
    const lead: Employee[] = head.data && active(head.data) ? [head.data] : [];
    const leadIds = new Set(lead.map((p) => p.id));
    const sameBoth = (here.data?.results ?? []).filter((e) => active(e) && !leadIds.has(e.id));
    const taken = new Set([...leadIds, ...sameBoth.map((p) => p.id)]);
    const others = (elsewhere.data?.results ?? []).filter(
      (e) => active(e) && !taken.has(e.id) && e.branch?.id !== branchId,
    );
    return [
      {
        label: t("suggested"),
        people: [...lead, ...sameBoth],
        note: Object.fromEntries(lead.map((p) => [p.id, t("departmentHeadSuggestion")])),
      },
      { label: t("sameDepartmentOtherBranches"), people: others },
    ];
  }, [ready, head.data, here.data, elsewhere.data, exclude, branchId]);

  return (
    <EmployeePicker
      label={label}
      value={value}
      onChange={onChange}
      exclude={exclude}
      error={error}
      groups={groups}
      hint={ready ? t("managerSuggestHint") : undefined}
    />
  );
}
