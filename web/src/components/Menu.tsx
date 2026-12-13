import type { LucideIcon } from "lucide-react";
import { ChevronDown } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";

/** The Popover API (top layer) where the browser has it; plain fixed positioning elsewhere. */
const SUPPORTS_POPOVER =
  typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

const CloseContext = createContext<() => void>(() => undefined);

/**
 * Dropdown menu. The panel lives in the browser's top layer (Popover API, manual mode) and is
 * placed with fixed coordinates, so tables and scroll containers never clip it. Without the
 * Popover API it falls back to plain ``position: fixed``.
 */
export function Menu({
  label,
  trigger,
  triggerClassName = "icon-button",
  caret = false,
  header,
  children,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  caret?: boolean;
  /** Static content above the items (for example the signed-in person). */
  header?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const element = panel.current;
    const anchor = button.current;
    if (!open || !element || !anchor) return;
    if (typeof element.showPopover === "function" && !element.matches(":popover-open"))
      element.showPopover();
    const rect = anchor.getBoundingClientRect();
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const below = rect.bottom + 6;
    const top =
      below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    element.style.top = `${top}px`;
    element.style.left = `${left}px`;
    element.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    return () => {
      if (typeof element.hidePopover === "function" && element.matches(":popover-open"))
        element.hidePopover();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) close();
    };
    const dismiss = () => close();
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open, close]);

  function onPanelKey(event: KeyboardEvent<HTMLDivElement>) {
    const items = [
      ...(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []),
    ];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const move = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Tab") close();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-label={label}
        title={triggerClassName === "icon-button" ? label : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
        {caret ? <ChevronDown size={16} aria-hidden="true" className="menu-caret" /> : null}
      </button>
      {open ? (
        <div
          ref={panel}
          className="menu"
          popover={SUPPORTS_POPOVER ? "manual" : undefined}
          onKeyDown={onPanelKey}
        >
          {header ? <div className="menu-header">{header}</div> : null}
          <div role="menu" aria-label={label}>
            <CloseContext.Provider value={() => close(true)}>{children}</CloseContext.Provider>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function MenuItem({
  icon: Icon,
  danger = false,
  disabled = false,
  onSelect,
  children,
}: {
  icon?: LucideIcon;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  const close = useContext(CloseContext);
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${danger ? " menu-item-danger" : ""}`}
      disabled={disabled}
      onClick={() => {
        close();
        onSelect();
      }}
    >
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function MenuLink({
  icon: Icon,
  to,
  children,
}: {
  icon?: LucideIcon;
  to: string;
  children: ReactNode;
}) {
  const close = useContext(CloseContext);
  return (
    <Link role="menuitem" className="menu-item" to={to} onClick={() => close()}>
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </Link>
  );
}

export function MenuSeparator() {
  return <div className="menu-separator" role="separator" />;
}
