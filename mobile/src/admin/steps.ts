/** Step handling shared by the short step-by-step forms (add department, add branch): which steps
 * are valid, Continue that stays on a step with problems, and jumps forward only up to the first
 * invalid step. Add employee has its own, because it also has HR fields. */
import { useState } from "react";

import { reachableStep, type Issues } from "./stepValidation";

export function useSteps(
  total: number,
  issuesOf: (step: number) => Issues,
  setProblem: (issues: Issues) => void,
) {
  const [step, setStep] = useState(1);
  const [reached, setReached] = useState(1);
  const valid = Array.from({ length: total }, (_, i) => Object.keys(issuesOf(i + 1)).length === 0);
  const moveTo = (target: number) => {
    setStep(target);
    setReached((r) => Math.max(r, target));
  };
  /** Continue: stays and shows the problems, or moves on. Returns whether it moved. */
  const next = (): boolean => {
    const issues = issuesOf(step);
    setProblem(issues);
    if (Object.keys(issues).length > 0) return false;
    moveTo(step + 1);
    return true;
  };
  const goTo = (target: number) => {
    if (target === step) return;
    if (target < step) {
      setProblem({});
      setStep(target);
      return;
    }
    const dest = reachableStep(target, valid);
    moveTo(dest);
    setProblem(dest < target ? issuesOf(dest) : {});
  };
  /** Before the final save: the first step that is no longer valid is shown with its problems. */
  const firstBad = (): boolean => {
    const bad = valid.findIndex((ok) => !ok);
    if (bad < 0) return false;
    moveTo(bad + 1);
    setProblem(issuesOf(bad + 1));
    return true;
  };
  return { step, setStep, reached, valid, next, goTo, firstBad, moveTo };
}
