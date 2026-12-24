/**
 * Searchable choice control (ARIA 1.2 editable combobox with a listbox popup).
 * Type to filter, Arrow keys to move, Enter to choose, Escape to close (a second Escape clears when
 * the field is clearable). Options may be grouped. Fixed lists are filtered here; long or remote
 * lists pass ``onQueryChange`` and the options for the current text (then no local filtering).
 */
import { ChevronDown, Plus, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import { t } from "../strings";
import { Avatar } from "./Avatar";

export type ComboOption = {
  value: string;
  label: string;
  /** Secondary text shown at the end of the row (for example a UTC offset). */
  detail?: string;
  group?: string;
  /** Extra words that also match the search. */
  keywords?: string;
  /** Text shown in the closed field; defaults to the label. */
  display?: string;
  /** Shows an avatar tinted from this seed (for people). */
  seed?: string;
  /** The row that adds the typed text as a new value. */
  isNew?: boolean;
  /** Shown but cannot be chosen (the reason is in ``detail``). */
  disabled?: boolean;
};

/** Rows drawn at once; a longer list says so and asks for more typing. */
const MAX_ROWS = 50;

const fold = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");

export function filterOptions(options: ComboOption[], query: string): ComboOption[] {
  const needle = fold(query.trim());
  if (!needle) return options;
  const words = needle.split(/\s+/);
  const starts: ComboOption[] = [];
  const rest: ComboOption[] = [];
  for (const option of options) {
    const label = fold(option.label);
    const haystack = `${label} ${fold(option.keywords ?? "")} ${fold(option.group ?? "")} ${fold(option.detail ?? "")}`;
    if (!words.every((word) => haystack.includes(word))) continue;
    (label.startsWith(needle) ? starts : rest).push(option);
  }
  return [...starts, ...rest];
}

type Props = {
  label: string;
  /** The label is only an accessible name (toolbars). */
  hideLabel?: boolean;
  options: ComboOption[];
  value: string;
  onChange: (value: string) => void;
  /** Option for a value that is not in ``options`` (remote lists). */
  selected?: ComboOption | null;
  placeholder?: string;
  hint?: string;
  error?: string;
  clearable?: boolean;
  /** The field must be filled in before the form can go on (marks the label, sets aria-required). */
  required?: boolean;
  disabled?: boolean;
  loading?: boolean;
  id?: string;
  className?: string;
  /** Remote search: called with the text, ``options`` then hold the matches. */
  onQueryChange?: (query: string) => void;
  /** Called when the list opens (remote lists load their first page then). */
  onOpen?: () => void;
  emptyText?: string;
  /** Lets people choose text that is not in the list yet; returns the label of that row. */
  createLabel?: (text: string) => string;
  /** With ``createLabel``: choosing the "add" row calls this with the typed text (to open a form)
   * instead of setting the value. The text is not kept when the field loses focus. */
  onCreate?: (text: string) => void;
};

export function Combobox({
  label,
  hideLabel = false,
  options,
  value,
  onChange,
  selected,
  placeholder,
  hint,
  error,
  clearable = false,
  required = false,
  disabled = false,
  loading = false,
  id,
  className,
  onQueryChange,
  onOpen,
  emptyText,
  createLabel,
  onCreate,
}: Props) {
  const generated = useId();
  const inputId = id ?? `${generated}-input`;
  const listId = `${generated}-list`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number; up: boolean } | null>(
    null,
  );
  const input = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const current = useMemo(
    () => options.find((o) => o.value === value) ?? (selected?.value === value ? selected : null),
    [options, value, selected],
  );
  const shown = useMemo(() => {
    const matches = onQueryChange || query === null ? options : filterOptions(options, query);
    const typed = (query ?? "").trim();
    // A value that is not in the list yet can be chosen as itself ("Add ... as a new ...").
    if (createLabel && typed && !options.some((o) => fold(o.label) === fold(typed))) {
      return [...matches, { value: typed, label: createLabel(typed), display: typed, isNew: true }];
    }
    return matches;
  }, [options, query, onQueryChange, createLabel]);
  const text = query ?? (current ? (current.display ?? current.label) : "");

  const place = useCallback(() => {
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    const up = below < 240 && rect.top > below;
    setBox({ left: rect.left, top: up ? rect.top : rect.bottom, width: rect.width, up });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const move = () => place();
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, true);
    // A dialog that opens with an animation moves for a moment: measure again when it has settled.
    document.addEventListener("animationend", move, true);
    return () => {
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, true);
      document.removeEventListener("animationend", move, true);
    };
  }, [open, place]);

  // The highlighted row starts at the current value, then follows the arrow keys and the pointer.
  const selectedAt = query === null ? shown.findIndex((o) => o.value === value) : -1;
  const active = Math.min(
    Math.max(0, cursor ?? (selectedAt >= 0 ? selectedAt : 0)),
    Math.max(0, shown.length - 1),
  );

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery(null);
    setCursor(null);
    onQueryChange?.("");
  }, [onQueryChange]);

  function choose(option: ComboOption) {
    if (option.disabled) return;
    if (option.isNew && onCreate) {
      close();
      onCreate(option.value);
      return;
    }
    onChange(option.value);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) setOpen(true);
        else setCursor(Math.min(shown.length - 1, active + 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) setOpen(true);
        else setCursor(Math.max(0, active - 1));
        break;
      case "PageDown":
        if (open) {
          event.preventDefault();
          setCursor(Math.min(shown.length - 1, active + 8));
        }
        break;
      case "PageUp":
        if (open) {
          event.preventDefault();
          setCursor(Math.max(0, active - 8));
        }
        break;
      case "Enter":
        if (open) {
          event.preventDefault();
          const option = shown[active];
          if (option) choose(option);
        }
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (clearable && value) {
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }
        break;
      case "Tab":
        if (open) close();
        break;
      default:
    }
  }

  // Group headers appear when the group changes between neighbouring rows.
  // Long lists (every time zone, every country) render the first rows only; typing narrows them.
  const rendered = Math.min(shown.length, Math.max(MAX_ROWS, active + 1));
  const rows: { option: ComboOption; index: number; header?: string }[] = [];
  let lastGroup: string | undefined;
  shown.slice(0, rendered).forEach((option, index) => {
    const header = option.group && option.group !== lastGroup ? option.group : undefined;
    lastGroup = option.group;
    rows.push({ option, index, header });
  });

  const describedBy = [error ? `${inputId}-error` : null, hint ? `${inputId}-hint` : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`field combobox${className ? ` ${className}` : ""}`}>
      <label
        htmlFor={inputId}
        className={hideLabel ? "sr-only" : undefined}
        data-required={required && !hideLabel ? "true" : undefined}
      >
        {label}
      </label>
      <div className="combo-control" ref={wrap}>
        <input
          ref={input}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${generated}-opt-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          aria-describedby={describedBy || undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          placeholder={placeholder ?? t("typeToSearch")}
          value={text}
          onChange={(event) => {
            setQuery(event.target.value);
            setCursor(null);
            onQueryChange?.(event.target.value);
            setOpen(true);
          }}
          onFocus={(event) => {
            // Tabbing through a form must not open a popup at each field: open on click, typing
            // or ArrowDown (UI review M6). The options are still fetched for remote lists.
            event.target.select();
            onOpen?.();
          }}
          onClick={() => {
            setOpen(true);
            onOpen?.();
          }}
          onBlur={() => {
            // Leaving a field that accepts new values keeps typed text that matches nothing.
            const only = shown.length === 1 ? shown[0] : undefined;
            if (only?.isNew && !onCreate) choose(only);
            else close();
          }}
          onKeyDown={onKeyDown}
        />
        {clearable && value && !disabled ? (
          <button
            type="button"
            className="combo-clear"
            tabIndex={-1}
            aria-label={t("clearSelection", { name: label })}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onChange("");
              input.current?.focus();
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
        <ChevronDown size={16} className="combo-caret" aria-hidden="true" />
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {open && !loading
            ? shown.length === 1
              ? t("comboOneMatch")
              : t("comboMatches", { count: shown.length })
            : ""}
        </span>
        <div
          id={listId}
          ref={list}
          role="listbox"
          aria-label={label}
          className={`combo-list${box?.up ? " combo-list-up" : ""}`}
          hidden={!open || !box}
          style={
            open && box
              ? box.up
                ? { left: box.left, bottom: window.innerHeight - box.top + 4, width: box.width }
                : { left: box.left, top: box.top + 4, width: box.width }
              : undefined
          }
          // Keep focus in the input while the pointer works the list.
          onMouseDown={(event) => event.preventDefault()}
        >
          {rows.map(({ option, index, header }) => (
            <div key={`${option.group ?? ""}|${option.value}`} role="presentation">
              {header ? (
                <div role="presentation" className="combo-group">
                  {header}
                </div>
              ) : null}
              <div
                id={`${generated}-opt-${index}`}
                role="option"
                data-index={index}
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                className={`combo-option${option.disabled ? " combo-option-disabled" : ""}${index === active ? " combo-option-active" : ""}${
                  option.value === value ? " combo-option-selected" : ""
                }`}
                onMouseMove={() => index !== active && setCursor(index)}
                onClick={() => choose(option)}
              >
                {option.isNew ? <Plus size={16} className="combo-new" aria-hidden="true" /> : null}
                {option.seed ? <Avatar name={option.label} seed={option.seed} size={24} /> : null}
                <span className="combo-label">{option.label}</span>
                {option.detail ? <span className="combo-detail">{option.detail}</span> : null}
              </div>
            </div>
          ))}
          {rendered < shown.length ? (
            <div role="presentation" className="combo-empty">
              {t("comboKeepTyping", {
                shown: rendered,
                count: shown.length,
                more: shown.length - rendered,
              })}
            </div>
          ) : null}
          {shown.length === 0 ? (
            <div role="presentation" className="combo-empty">
              {loading ? t("loadingOptions") : (emptyText ?? t("noOptions"))}
            </div>
          ) : null}
        </div>
      </div>
      {hint ? (
        <small id={`${inputId}-hint`} className="field-hint">
          {hint}
        </small>
      ) : null}
      {error ? (
        <small id={`${inputId}-error`} className="field-error">
          {error}
        </small>
      ) : null}
    </div>
  );
}
