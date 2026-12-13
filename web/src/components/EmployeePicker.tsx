import { employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { call } from "../api";
import { t } from "../strings";

export type PersonRef = Pick<Employee, "id" | "employee_code" | "full_name">;

/** Pick an employee by searching the directory (only employees the user can see are offered). */
export function EmployeePicker({
  label,
  value,
  onChange,
  exclude,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  exclude?: string;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const results = useQuery({
    queryKey: ["employee-picker", q],
    queryFn: () => call(employeesList({ query: { q, page_size: 8 } })),
    enabled: q.trim().length > 0,
  });
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {value ? (
        <div className="row-actions">
          <span>
            {value.full_name} ({value.employee_code})
          </span>
          <button type="button" className="button" onClick={() => onChange(null)}>
            {t("unlink")}
          </button>
        </div>
      ) : (
        <>
          <input
            id={id}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchEmployees")}
          />
          {q && results.data ? (
            <ul role="listbox" aria-label={label} className="tree">
              {results.data.results
                .filter((e) => e.id !== exclude)
                .map((e) => (
                  <li key={e.id} role="option" aria-selected={false}>
                    <button type="button" className="button" onClick={() => onChange(e)}>
                      {e.full_name} ({e.employee_code})
                    </button>
                  </li>
                ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
