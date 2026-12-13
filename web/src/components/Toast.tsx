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

type Toast = { id: number; message: string; tone: "success" | "error" };
type Push = (message: string, tone?: Toast["tone"]) => void;

const Context = createContext<Push>(() => undefined);

/** Confirmations for finished actions ("Employee saved"). Errors that block a form stay inline. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const dismiss = useCallback(
    (id: number) => setToasts((list) => list.filter((toast) => toast.id !== id)),
    [],
  );
  const push = useCallback<Push>((message, tone = "success") => {
    counter.current += 1;
    const id = counter.current;
    setToasts((list) => [...list.slice(-3), { id, message, tone }]);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <Context.Provider value={value}>
      {children}
      <div className="toasts" role="region" aria-label={t("notifications")}>
        <div aria-live="polite" aria-atomic="false">
          {toasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </Context.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 5000);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);
  const Icon = toast.tone === "success" ? CircleCheck : CircleAlert;
  return (
    <div className={`toast toast-${toast.tone}`}>
      <Icon size={18} aria-hidden="true" />
      <span>{toast.message}</span>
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
