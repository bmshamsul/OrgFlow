import { Check } from "lucide-react";

import { t } from "../strings";

/** Progress through a step-by-step form (add employee, department, branch). */
export function Stepper({ step, labels }: { step: number; labels: string[] }) {
  return (
    <ol className="stepper" aria-label={t("steps")}>
      {labels.map((label, index) => (
        <li
          key={label}
          className={`step${index + 1 === step ? " step-current" : ""}${index + 1 < step ? " step-done" : ""}`}
          aria-current={index + 1 === step ? "step" : undefined}
        >
          <span className="step-dot" aria-hidden="true">
            {index + 1 < step ? <Check size={14} /> : index + 1}
          </span>
          <span className="step-label">{label}</span>
        </li>
      ))}
    </ol>
  );
}
