import { Check } from "lucide-react";

import { t } from "../strings";

/**
 * Progress through a step-by-step form (add employee, department, branch).
 *
 * ``valid`` says which steps are complete. A step shows its check only when it has been reached
 * and is valid. With ``onSelect`` the steps are buttons; the form decides which jumps are allowed
 * (only up to the first invalid step) and shows the problems of the step it stops at.
 */
export function Stepper({
  step,
  labels,
  valid,
  reached,
  onSelect,
}: {
  step: number;
  labels: string[];
  valid?: boolean[];
  /** The furthest step the person has been on. */
  reached?: number;
  onSelect?: (step: number) => void;
}) {
  return (
    <ol className="stepper" aria-label={t("steps")}>
      {labels.map((label, index) => {
        const number = index + 1;
        const current = number === step;
        const seen = number <= (reached ?? step);
        const done = !current && seen && (valid ? valid[index] === true : number < step);
        const dot = (
          <>
            <span className="step-dot" aria-hidden="true">
              {done ? <Check size={14} /> : number}
            </span>
            <span className="step-label">{label}</span>
            {done ? <span className="sr-only"> ({t("stepComplete")})</span> : null}
          </>
        );
        return (
          <li
            key={label}
            className={`step${current ? " step-current" : ""}${done ? " step-done" : ""}`}
            aria-current={current ? "step" : undefined}
          >
            {onSelect ? (
              <button
                type="button"
                className="step-button"
                title={t("stepGoTo", { step: number, name: label })}
                onClick={() => onSelect(number)}
              >
                {dot}
              </button>
            ) : (
              dot
            )}
          </li>
        );
      })}
    </ol>
  );
}
