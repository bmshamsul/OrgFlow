import { employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { call } from "../api";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";

export type PersonRef = Pick<Employee, "id" | "employee_code" | "full_name">;

/** Pick an employee by searching the directory (only employees the user can see are offered). */
export function EmployeePicker({
  label,
  value,
  onChange,
  exclude,
  error,
  hideLabel,
  placeholder,
  clearable = true,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  exclude?: string;
  error?: string;
  hideLabel?: boolean;
  placeholder?: string;
  clearable?: boolean;
}) {
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: ["employee-picker", debounced],
    queryFn: () => call(employeesList({ query: { q: debounced || undefined, page_size: 10 } })),
    staleTime: 15_000,
    enabled: wanted,
  });
  const people = results.data?.results;
  const options = useMemo<ComboOption[]>(
    () =>
      (people ?? [])
        .filter((e) => e.id !== exclude)
        .map((e) => ({
          value: e.id,
          label: e.full_name,
          seed: e.id,
          detail: [e.job_title, e.employee_code].filter(Boolean).join(" · ") || undefined,
          keywords: e.employee_code,
        })),
    [people, exclude],
  );
  const selected = value
    ? { value: value.id, label: value.full_name, seed: value.id, detail: value.employee_code }
    : null;
  return (
    <Combobox
      label={label}
      hideLabel={hideLabel}
      options={options}
      value={value?.id ?? ""}
      selected={selected}
      clearable={clearable}
      loading={results.isFetching}
      error={error}
      placeholder={placeholder ?? t("searchEmployees")}
      onQueryChange={setText}
      onOpen={() => setWanted(true)}
      onChange={(id) => {
        const found = (people ?? []).find((e) => e.id === id);
        onChange(found ?? null);
      }}
    />
  );
}
