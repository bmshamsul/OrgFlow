import { CircleCheck, CircleAlert, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { t } from "../strings";

type ToastAction = { label: string; onAction: () => void };
type Toast = { id: number; message: string; tone: "success" | "error"; action?: ToastAction };
type Push = (message: string, tone?: Toast["tone"], action?: ToastAction) => void;

const Context = createContext<Push>(() => undefined);

/** Confirmations for finished actions ("Employee saved"). Errors that block a form stay inline. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const dismiss = useCallback(
    (id: number) => setToasts((list) => list.filter((toast) => toast.id !== id)),
    [],
  );
  const push = useCallback<Push>((message, tone = "success", action) => {
    counter.current += 1;
    const id = counter.current;
    setToasts((list) => [...list.slice(-3), { id, message, tone, action }]);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <Context.Provider value={value}>
      {children}
      <div className="toasts" role="region" aria-label={t("notifications")}>
        <div aria-live="polite" aria-atomic="false">
          {toasts
            .filter((toast) => toast.tone !== "error")
            .map((toast) => (
              <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
            ))}
        </div>
        <div aria-live="assertive" aria-atomic="false">
          {toasts
            .filter((toast) => toast.tone === "error")
            .map((toast) => (
              <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
            ))}
        </div>
      </div>
    </Context.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  // Errors stay until closed; other toasts close after 5 s and wait while hovered or focused.
  const [paused, setPaused] = useState(false);
  const sticky = toast.tone === "error";
  useEffect(() => {
    if (sticky || paused) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), 5000);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss, sticky, paused]);
  const Icon = toast.tone === "success" ? CircleCheck : CircleAlert;
  return (
    <div
      className={`toast toast-${toast.tone}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon size={18} aria-hidden="true" />
      <span>{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            toast.action?.onAction();
            onDismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
      <button
        type="button"
        className="icon-button icon-button-small"
        aria-label={t("close")}
        onClick={() => onDismiss(toast.id)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast(): Push {
  return useContext(Context);
}
