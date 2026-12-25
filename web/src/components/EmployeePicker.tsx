import { employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { call } from "../api";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";

export type PersonRef = Pick<Employee, "id" | "employee_code" | "full_name">;

type Person = PersonRef & { job_title?: string };

/** People offered before (and above) the search results, in this order, under a group heading. */
export type SuggestionGroup = {
  label: string;
  people: Person[];
  note?: Record<string, string>;
};

/** Pick an employee by searching the directory (only employees the user can see are offered).
 * ``groups`` put suggested people first; nothing is restricted, anyone found by search can be chosen. */
export function EmployeePicker({
  label,
  value,
  onChange,
  exclude,
  error,
  hint,
  hideLabel,
  placeholder,
  clearable = true,
  groups,
  includeInactive = false,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  exclude?: string;
  error?: string;
  hint?: string;
  hideLabel?: boolean;
  placeholder?: string;
  clearable?: boolean;
  groups?: SuggestionGroup[];
  /** Also offer people who have left (a final settlement is prepared after employment ends). */
  includeInactive?: boolean;
}) {
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: ["employee-picker", debounced, includeInactive],
    queryFn: () =>
      call(
        employeesList({
          query: {
            q: debounced || undefined,
            page_size: 10,
            ...(includeInactive ? { status: "all" } : {}),
          },
        }),
      ),
    staleTime: 15_000,
    enabled: wanted,
  });
  const people = results.data?.results;
  const suggested = groups?.some((g) => g.people.length > 0) ?? false;
  const { options, pool } = useMemo(() => {
    const seen = new Set<string>();
    const found: Person[] = [];
    const place = new Map<string, { group: number; at: number }>();
    (groups ?? []).forEach((g, group) =>
      g.people.forEach((p, at) => {
        if (!place.has(p.id)) place.set(p.id, { group, at });
      }),
    );
    const searched = debounced.toLowerCase();
    // Suggestions are listed while the box is empty; with text typed, only the people it matches.
    const fromGroups = (groups ?? [])
      .flatMap((g) => g.people)
      .filter((p) => {
        if (!searched) return true;
        return `${p.full_name} ${p.employee_code} ${p.job_title ?? ""}`
          .toLowerCase()
          .includes(searched);
      });
    for (const p of [...fromGroups, ...(people ?? [])]) {
      if (p.id === exclude || seen.has(p.id)) continue;
      seen.add(p.id);
      found.push(p);
    }
    const rank = (p: Person) => {
      const at = place.get(p.id);
      return at ? at.group * 1000 + at.at : Number.MAX_SAFE_INTEGER;
    };
    const ordered = suggested ? [...found].sort((a, b) => rank(a) - rank(b)) : found;
    const rows: ComboOption[] = ordered.map((e) => {
      const at = place.get(e.id);
      const note = at ? groups?.[at.group]?.note?.[e.id] : undefined;
      return {
        value: e.id,
        label: e.full_name,
        seed: e.id,
        detail: note ?? ([e.job_title, e.employee_code].filter(Boolean).join(" · ") || undefined),
        keywords: e.employee_code,
        group: suggested ? (at ? groups?.[at.group]?.label : t("everyoneElse")) : undefined,
      };
    });
    return { options: rows, pool: ordered };
  }, [people, exclude, groups, suggested, debounced]);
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
      hint={hint}
      placeholder={placeholder ?? t("searchEmployees")}
      onQueryChange={setText}
      onOpen={() => setWanted(true)}
      onChange={(id) => {
        const found = pool.find((e) => e.id === id);
        onChange(found ?? null);
      }}
    />
  );
}
