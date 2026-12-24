import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { t } from "../strings";
import { Button } from "./ui";

/**
 * Native modal ``<dialog>``: focus is trapped and returned by the browser, Escape cancels.
 * Where ``showModal`` is missing (jsdom) the element is simply opened.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  wide = false,
  viewer = false,
  dirty,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  /** Large, for opening a file. */
  viewer?: boolean;
  /**
   * Unsaved input. Left out, the dialog notices typing in its own fields (not in search boxes) and
   * asks "Discard changes?" before Escape or a click on the backdrop closes it. Pass ``false`` for
   * dialogs that never hold work worth keeping.
   */
  dirty?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [touched, setTouched] = useState(false);
  const [asking, setAsking] = useState(false);
  const isDirty = dirty ?? (viewer ? false : touched);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setTouched(false);
      setAsking(false);
    }
  }
  const requestClose = useCallback(() => {
    if (isDirty) setAsking(true);
    else onClose();
  }, [isDirty, onClose]);
  const noticeEdit = (event: { target: EventTarget }) => {
    const el = event.target as HTMLElement;
    if (!(el instanceof HTMLElement)) return;
    if (el.closest("[data-discard-ignore]") || el.matches('[role="combobox"], [type="search"]'))
      return;
    setTouched(true);
  };
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dialog${wide ? " dialog-wide" : ""}${viewer ? " dialog-viewer" : ""}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (asking) setAsking(false);
        else requestClose();
      }}
      onMouseDown={(event) => {
        if (event.target === ref.current && !asking) requestClose(); // click on the backdrop
      }}
      onInput={noticeEdit}
      onChange={noticeEdit}
    >
      {open ? (
        <div className="dialog-body">
          <h2 id={titleId} className="dialog-title">
            {title}
          </h2>
          {asking ? (
            <div role="alertdialog" aria-labelledby={`${titleId}-discard`} data-discard-ignore="">
              <h3 id={`${titleId}-discard`} className="dialog-title">
                {t("discardTitle")}
              </h3>
              <p className="dialog-text">{t("discardBody")}</p>
              <div className="dialog-actions">
                <Button kind="secondary" autoFocus onClick={() => setAsking(false)}>
                  {t("discardKeep")}
                </Button>
                <Button kind="danger" onClick={onClose}>
                  {t("discardConfirm")}
                </Button>
              </div>
            </div>
          ) : null}
          <div className="dialog-content" hidden={asking}>
            {children}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

/** Confirmation that must interrupt (deactivate, reset password). Replaces ``window.confirm``. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger = false,
  busy = false,
  error,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel} dirty={false}>
      {body ? <p className="dialog-text">{body}</p> : null}
      {children}
      {error}
      <div className="dialog-actions">
        <Button kind="secondary" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button kind={danger ? "danger" : "primary"} busy={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
