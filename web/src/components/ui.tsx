/** Design-system building blocks (DESIGN.md "Components"): fields, buttons, cards, states. */
import type { LucideIcon } from "lucide-react";
import { ChevronLeft, ChevronRight, CircleAlert, Info, Search, X } from "lucide-react";
import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { Link, type LinkProps } from "react-router";

import { ApiError } from "../api";
import { formatDateTime, relativeTime } from "../format";
import { t } from "../strings";

// --- layout --------------------------------------------------------------------------------------

export function Page({
  title,
  description,
  actions,
  back,
  children,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  back?: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <section className="page" aria-labelledby="page-title">
      {back ? (
        <Link className="back-link" to={back.to}>
          <ChevronLeft size={16} aria-hidden="true" />
          {back.label}
        </Link>
      ) : null}
      <header className="page-header">
        <div className="page-heading">
          <h1 id="page-title">{title}</h1>
          {description ? <p className="page-description">{description}</p> : null}
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}

export function SectionCard({
  title,
  description,
  actions,
  children,
  flush = false,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  /** No inner padding: the content (a table) runs edge to edge. */
  flush?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <section
      className={`card${flush ? " card-flush" : ""}${className ? ` ${className}` : ""}`}
      aria-labelledby={title ? id : undefined}
    >
      {title || actions ? (
        <header className="card-header">
          <div>
            {title ? (
              <h2 id={id} className="card-title">
                {title}
              </h2>
            ) : null}
            {description ? <p className="card-description">{description}</p> : null}
          </div>
          {actions ? <div className="card-actions">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** Label/value rows for details; empty values show a dash. */
export function DetailList({
  rows,
}: {
  rows: { label: string; value: ReactNode; icon?: LucideIcon }[];
}) {
  return (
    <dl className="detail-list">
      {rows.map(({ label, value, icon: Icon }) => (
        <div key={label} className="detail-row">
          <dt>
            {Icon ? <Icon size={16} aria-hidden="true" /> : null}
            {label}
          </dt>
          <dd>{value || value === 0 ? value : <span className="muted">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

// --- buttons -------------------------------------------------------------------------------------

type ButtonKind = "primary" | "secondary" | "ghost" | "danger";

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}

export function Button({
  kind = "secondary",
  busy = false,
  icon: Icon,
  children,
  className,
  ...button
}: {
  kind?: ButtonKind;
  busy?: boolean;
  icon?: LucideIcon;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`button button-${kind}${className ? ` ${className}` : ""}`}
      aria-busy={busy || undefined}
      {...button}
      disabled={button.disabled || busy}
    >
      {busy ? <Spinner /> : Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/** A router link that looks like a button. */
export function ButtonLink({
  kind = "secondary",
  icon: Icon,
  children,
  ...link
}: { kind?: ButtonKind; icon?: LucideIcon } & LinkProps) {
  return (
    <Link className={`button button-${kind}`} {...link}>
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </Link>
  );
}

export function IconButton({
  icon: Icon,
  label,
  ...button
}: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} {...button}>
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

// --- fields --------------------------------------------------------------------------------------

type FieldProps = {
  label: string;
  error?: string;
  hint?: string;
} & InputHTMLAttributes<HTMLInputElement>;

/** A number is typed as text with a numeric keyboard: the mouse wheel never changes it and `e`,
 * `+` and pasted words are refused (UI review L4). `min`, `max` and `step` stay as the limits. */
function numberProps(input: InputHTMLAttributes<HTMLInputElement>) {
  const min = input.min === undefined ? undefined : Number(input.min);
  const max = input.max === undefined ? undefined : Number(input.max);
  const whole =
    input.step !== undefined && input.step !== "any" && Number.isInteger(Number(input.step));
  const negative = min === undefined || min < 0;
  const pattern = whole
    ? negative
      ? /^-?\d*$/
      : /^\d*$/
    : negative
      ? /^-?\d*\.?\d*$/
      : /^\d*\.?\d*$/;
  const text = typeof input.value === "number" ? String(input.value) : (input.value ?? "");
  const typed = String(text).trim() === "" ? null : Number(text);
  // A lone "-" or "." is a number being typed, not a mistake.
  const parsed = typed === null || Number.isNaN(typed) ? null : typed;
  let problem: string | undefined;
  if (parsed !== null && min !== undefined && max !== undefined && (parsed < min || parsed > max)) {
    problem = t("numberBetween", { min, max });
  } else if (parsed !== null && min !== undefined && parsed < min) {
    problem = t("numberAtLeast", { min });
  } else if (parsed !== null && max !== undefined && parsed > max) {
    problem = t("numberAtMost", { max });
  }
  return { pattern, whole, problem };
}

export function TextField({ label, error, hint, id, className, ...given }: FieldProps) {
  const isNumber = given.type === "number";
  const number = isNumber ? numberProps(given) : null;
  // A range message appears after the person leaves the field, not while typing.
  const [left, setLeft] = useState(false);
  const input: InputHTMLAttributes<HTMLInputElement> = isNumber
    ? {
        ...given,
        type: "text",
        inputMode: given.inputMode ?? (number?.whole ? "numeric" : "decimal"),
        value: typeof given.value === "number" ? String(given.value) : given.value,
        onKeyDown: (event) => {
          if (/^[eE+]$/.test(event.key)) event.preventDefault();
          given.onKeyDown?.(event);
        },
        onBlur: (event) => {
          setLeft(true);
          given.onBlur?.(event);
        },
        onChange: (event) => {
          // Refuse what is not a number; an empty field and a lone minus sign or dot pass.
          if (number && !number.pattern.test(event.target.value)) return;
          given.onChange?.(event);
        },
      }
    : given;
  const shownError = error ?? (left ? number?.problem : undefined);
  const isEmail = input.type === "email";
  const isPassword = input.type === "password";
  const defaults: InputHTMLAttributes<HTMLInputElement> = {
    autoComplete: isPassword ? undefined : "off",
    spellCheck: isEmail || input.type === "tel" || input.type === "url" ? false : undefined,
    autoCapitalize: isEmail ? "none" : undefined,
    inputMode: isEmail ? "email" : input.type === "tel" ? "tel" : undefined,
  };
  const generated = useId();
  const fieldId = id ?? generated;
  const describedBy = [shownError ? `${fieldId}-error` : null, hint ? `${fieldId}-hint` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={`field${className ? ` ${className}` : ""}`}>
      <label htmlFor={fieldId} data-required={input.required ? "true" : undefined}>
        {label}
      </label>
      <input
        id={fieldId}
        aria-invalid={shownError ? true : undefined}
        aria-required={input.required || undefined}
        aria-describedby={describedBy || undefined}
        {...defaults}
        {...input}
      />
      {hint ? (
        <small id={`${fieldId}-hint`} className="field-hint">
          {hint}
        </small>
      ) : null}
      {shownError ? (
        <small id={`${fieldId}-error`} className="field-error">
          {shownError}
        </small>
      ) : null}
    </div>
  );
}

type SelectProps = {
  label: string;
  error?: string;
  options: { value: string; label: string }[];
} & SelectHTMLAttributes<HTMLSelectElement>;

export function SelectField({ label, error, options, id, className, ...select }: SelectProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <div className={`field${className ? ` ${className}` : ""}`}>
      <label htmlFor={fieldId} data-required={select.required ? "true" : undefined}>
        {label}
      </label>
      <select
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        {...select}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error ? (
        <small id={`${fieldId}-error`} className="field-error">
          {error}
        </small>
      ) : null}
    </div>
  );
}

/** Compact select for toolbars: the label is an accessible name, not visible text. */
export function FilterSelect({
  label,
  options,
  ...select
}: {
  label: string;
  options: { value: string; label: string }[];
} & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className="filter-select" aria-label={label} {...select}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** Search field with a leading icon; the label is an accessible name, not visible text. */
export function SearchField({
  label,
  className,
  ...input
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={`search-field${className ? ` ${className}` : ""}`}>
      <Search size={16} aria-hidden="true" />
      <input type="search" aria-label={label} {...input} />
    </div>
  );
}

export function Checkbox({
  label,
  ...input
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="checkbox">
      <input id={id} type="checkbox" {...input} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** A real checkbox presented as a switch (works with keyboard, screen readers and forms). */
export function Switch({
  label,
  hideLabel = false,
  ...input
}: { label: string; hideLabel?: boolean } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="switch">
      <input id={id} type="checkbox" role="switch" {...input} />
      <label htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </label>
    </div>
  );
}

/** Segmented control built on radio inputs (keyboard: arrow keys, native behaviour). */
export function Segmented({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="segmented">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.value} className="segmented-option">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function fieldError(error: unknown, field: string): string | undefined {
  return error instanceof ApiError ? error.fieldErrors()[field] : undefined;
}

// --- status --------------------------------------------------------------------------------------

export function StatusPill({
  tone,
  children,
}: {
  tone: "success" | "neutral" | "warning" | "danger";
  children: ReactNode;
}) {
  return (
    <span className={`pill pill-${tone}`}>
      <span className="pill-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function ActivePill({ active }: { active: boolean }) {
  return (
    <StatusPill tone={active ? "success" : "neutral"}>
      {active ? t("active") : t("inactive")}
    </StatusPill>
  );
}

export function Chip({
  icon: Icon,
  tone = "quiet",
  children,
}: {
  icon?: LucideIcon;
  tone?: "quiet" | "primary" | "warning";
  children: ReactNode;
}) {
  return (
    <span className={`chip chip-${tone}`}>
      {Icon ? <Icon size={14} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export function RelativeTime({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="muted">—</span>;
  return (
    <time dateTime={value} title={formatDateTime(value)}>
      {relativeTime(value)}
    </time>
  );
}

// --- feedback ------------------------------------------------------------------------------------

export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const text = error instanceof ApiError ? error.text : t("error.UNKNOWN");
  return (
    <div role="alert" tabIndex={-1} className="banner banner-error">
      <CircleAlert size={18} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="banner banner-info">
      <Info size={18} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="icon-circle">
        <Icon size={22} aria-hidden="true" />
      </span>
      <p className="empty-title">{title}</p>
      {body ? <p className="empty-body">{body}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

/** Loading placeholder for whole pages. */
export function Loading() {
  return (
    <div role="status" aria-live="polite" className="skeleton-page">
      <span className="sr-only">{t("loading")}</span>
      <span className="skeleton skeleton-title" />
      <span className="skeleton skeleton-block" />
      <span className="skeleton skeleton-block" />
    </div>
  );
}

/** Skeleton rows inside a table body while a list loads. */
export function SkeletonRows({ rows = 6, columns }: { rows?: number; columns: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, row) => (
        <tr key={row} className="skeleton-row" aria-hidden="true">
          {Array.from({ length: columns }, (_, column) => (
            <td key={column}>
              <span className={`skeleton skeleton-line${column === 0 ? " skeleton-person" : ""}`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Scrolls sideways inside its own box so the page never does. */
export function TableWrap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  count,
  onPage,
}: {
  page: number;
  pageSize: number;
  count: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const from = count === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(count, page * pageSize);
  return (
    <nav className="pager" aria-label={t("pagination")}>
      <span className="pager-info">{t("showingRange", { from, to, count })}</span>
      <span className="pager-pages">{t("pageOfShort", { page, pages })}</span>
      <div className="pager-buttons">
        <Button icon={ChevronLeft} onClick={() => onPage(page - 1)} disabled={page <= 1}>
          {t("previous")}
        </Button>
        <Button onClick={() => onPage(page + 1)} disabled={page >= pages}>
          {t("next")}
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

/** Dismiss button used in banners and panels. */
export function CloseButton({ onClick }: { onClick: () => void }) {
  return <IconButton icon={X} label={t("close")} onClick={onClick} />;
}

/** Click handler for a table row that opens a record. A click on a link or control inside the row
 * is left to that element, so the row never navigates a second time (one history entry, and
 * Ctrl/Cmd-click on the link still opens a new tab). */
export function rowOpener(open: () => void) {
  return (event: { target: EventTarget | null }) => {
    const target = event.target as Element | null;
    if (target?.closest("a, button, input, select, textarea, label")) return;
    open();
  };
}
