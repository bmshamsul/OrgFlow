/**
 * Failed-submit behaviour shared by every form (UI review H2, H3, M1).
 *
 * - ``FormFocus`` (mounted once) watches the form that was just submitted; when a field becomes
 *   ``aria-invalid`` or an error banner appears, focus moves to the first invalid field (or the
 *   banner) and it is scrolled into view.
 * - ``useFormGuard`` lets a form keep its submit button enabled: ``check`` names the first missing
 *   item and ``FormProblem`` shows it as an alert the focus helper can reach.
 */
import { CircleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

const FIELD = '[aria-invalid="true"]';
const BANNER = '[data-form-problem], .banner-error[role="alert"]';
const WATCH_MS = 10_000;

/** The area an error for ``form`` may appear in: its dialog or page, since banners often sit outside it. */
function areaOf(form: Element): ParentNode {
  return form.closest("dialog, main, [role='main']") ?? form;
}

/** Focuses the first invalid field of ``form``, else its error banner. Returns what it focused. */
export function focusFirstError(form: Element): HTMLElement | null {
  const area = areaOf(form);
  const target =
    form.querySelector<HTMLElement>(FIELD) ??
    form.querySelector<HTMLElement>(BANNER) ??
    area.querySelector<HTMLElement>(FIELD) ??
    area.querySelector<HTMLElement>(BANNER);
  if (!target) return null;
  if (target.matches(BANNER) && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.scrollIntoView?.({ block: "center" });
  target.focus({ preventScroll: true });
  return target;
}

/** Mount once near the root. */
export function FormFocus() {
  useEffect(() => {
    let observer: MutationObserver | null = null;
    let timers: number[] = [];
    const stop = () => {
      observer?.disconnect();
      observer = null;
      timers.forEach((id) => window.clearTimeout(id));
      timers = [];
    };
    const onSubmit = (event: Event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      stop();
      const done = () => {
        const found = focusFirstError(form);
        if (found) stop();
        return found;
      };
      observer = new MutationObserver(() => {
        // Let React finish the render that produced the error before looking.
        timers.push(window.setTimeout(done, 0));
      });
      observer.observe(areaOf(form), {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["aria-invalid"],
      });
      timers.push(window.setTimeout(done, 300)); // an error that was already showing
      timers.push(window.setTimeout(stop, WATCH_MS));
    };
    document.addEventListener("submit", onSubmit);
    return () => {
      document.removeEventListener("submit", onSubmit);
      stop();
    };
  }, []);
  return null;
}

type Rule = readonly [ok: boolean, message: string];

/** Client-side check on submit: the button stays enabled and the first missing item is named. */
export function useFormGuard() {
  const [problem, setProblem] = useState<string | null>(null);
  const check = useCallback((rules: Rule[]) => {
    const failed = rules.find(([ok]) => !ok);
    setProblem(failed ? failed[1] : null);
    return !failed;
  }, []);
  const clear = useCallback(() => setProblem(null), []);
  return { problem, check, clear };
}

export function FormProblem({ problem }: { problem: string | null }) {
  if (!problem) return null;
  return (
    <div role="alert" tabIndex={-1} data-form-problem="" className="banner banner-error">
      <CircleAlert size={18} aria-hidden="true" />
      <span>{problem}</span>
    </div>
  );
}
