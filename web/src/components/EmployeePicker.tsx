import { employeesList, type Employee } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { call } from "../api";
import { t } from "../strings";
import { PersonCell } from "./Avatar";
import { Button, SearchField } from "./ui";

export type PersonRef = Pick<Employee, "id" | "employee_code" | "full_name">;

/** Pick an employee by searching the directory (only employees the user can see are offered). */
export function EmployeePicker({
  label,
  value,
  onChange,
  exclude,
  error,
}: {
  label: string;
  value: PersonRef | null;
  onChange: (employee: PersonRef | null) => void;
  exclude?: string;
  error?: string;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const results = useQuery({
    queryKey: ["employee-picker", q],
    queryFn: () => call(employeesList({ query: { q, page_size: 8 } })),
    enabled: q.trim().length > 0,
  });
  const options = (results.data?.results ?? []).filter((e) => e.id !== exclude);
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {value ? (
        <div className="picker-value">
          <PersonCell name={value.full_name} seed={value.id} secondary={value.employee_code} />
          <Button kind="ghost" onClick={() => onChange(null)}>
            {t("unlink")}
          </Button>
        </div>
      ) : (
        <>
          <SearchField
            label={label}
            id={id}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchEmployees")}
            autoComplete="off"
          />
          {q && results.data ? (
            <ul aria-label={label} className="picker-results">
              {options.map((e) => (
                <li key={e.id}>
                  <button type="button" className="picker-option" onClick={() => onChange(e)}>
                    <PersonCell
                      name={e.full_name}
                      seed={e.id}
                      secondary={[e.employee_code, e.job_title].filter(Boolean).join(" · ")}
                    />
                  </button>
                </li>
              ))}
              {options.length === 0 ? (
                <li className="picker-empty">{t("searchNoMatches")}</li>
              ) : null}
            </ul>
          ) : null}
        </>
      )}
      {error ? <small className="field-error">{error}</small> : null}
    </div>
  );
}
