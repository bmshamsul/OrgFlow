import { employeesNextCode } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Hash } from "lucide-react";

import { call } from "../api";
import { t } from "../strings";
import { TextField } from "./ui";

/** New employees get the next code of the organization's sequence (E00009 -> E00010) when they are
 * saved. The preview is shown; "Enter a code myself" switches to a typed code. In automatic mode
 * the form sends no code and the server assigns it. */
export function EmployeeCodeField({
  value,
  manual,
  onChange,
  onManualChange,
  error,
}: {
  value: string;
  manual: boolean;
  onChange: (value: string) => void;
  onManualChange: (manual: boolean) => void;
  error?: string;
}) {
  const next = useQuery({
    queryKey: ["employees-next-code"],
    queryFn: () => call(employeesNextCode()),
    staleTime: 0,
    enabled: !manual,
  });
  if (manual) {
    return (
      <div className="code-field">
        <TextField
          label={t("employeeCode")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          error={error}
          spellCheck={false}
          autoCapitalize="characters"
          autoFocus
        />
        <button
          type="button"
          className="link-button"
          onClick={() => {
            onChange("");
            onManualChange(false);
          }}
        >
          {t("useAutomaticCode")}
        </button>
      </div>
    );
  }
  return (
    <div className="field code-field">
      <span className="field-label" id="employee-code-label">
        {t("employeeCode")}
      </span>
      <div className="code-auto" aria-labelledby="employee-code-label" role="group">
        <Hash size={16} aria-hidden="true" />
        <strong>{next.data?.code ?? "…"}</strong>
        <span className="muted">{t("codeAssignedAutomatically")}</span>
      </div>
      {error ? <small className="field-error">{error}</small> : null}
      <button type="button" className="link-button" onClick={() => onManualChange(true)}>
        {t("enterCodeMyself")}
      </button>
    </div>
  );
}
