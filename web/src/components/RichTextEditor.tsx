/** The task description field: a text area with a formatting toolbar and a preview. The value is
 * plain text in a small Markdown subset (see richtext.ts). */
import { Bold, Heading2, Italic, Link2, List, ListOrdered, type LucideIcon } from "lucide-react";
import { createPortal } from "react-dom";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { t, type MessageKey } from "../strings";
import { insertLink, toggleLinePrefix, toggleWrap, type Edit, type LineKind } from "../richtext";
import { Modal } from "./Dialog";
import { Button } from "./ui";
import { RichText } from "./RichText";

type Action = "bold" | "italic" | "heading" | "bullets" | "numbers" | "link";

const TOOLS: { key: Action; label: MessageKey; icon: LucideIcon }[] = [
  { key: "bold", label: "richBold", icon: Bold },
  { key: "italic", label: "richItalic", icon: Italic },
  { key: "heading", label: "richHeading", icon: Heading2 },
  { key: "bullets", label: "richBullets", icon: List },
  { key: "numbers", label: "richNumbers", icon: ListOrdered },
  { key: "link", label: "richLink", icon: Link2 },
];

export function RichTextEditor({
  label,
  value,
  onChange,
  disabled = false,
  maxLength = 4000,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  maxLength?: number;
}) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [address, setAddress] = useState("https://");
  const [addressError, setAddressError] = useState(false);
  const selection = useRef({ start: 0, end: 0 });

  const read = () => {
    const el = area.current;
    return { start: el?.selectionStart ?? value.length, end: el?.selectionEnd ?? value.length };
  };
  const apply = (edit: Edit) => {
    if (edit.value.length > maxLength) return;
    onChange(edit.value);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(edit.start, edit.end);
    });
  };
  const wrap = (marker: string) => {
    const { start, end } = read();
    apply(toggleWrap(value, start, end, marker));
  };
  const prefix = (kind: LineKind) => {
    const { start, end } = read();
    apply(toggleLinePrefix(value, start, end, kind));
  };
  const openLink = () => {
    selection.current = read();
    setAddress("https://");
    setAddressError(false);
    setLinkOpen(true);
  };
  const addLink = () => {
    const edit = insertLink(value, selection.current.start, selection.current.end, address);
    if (!edit) {
      setAddressError(true);
      return;
    }
    setLinkOpen(false);
    apply(edit);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (key === "b" || key === "i") {
      event.preventDefault();
      wrap(key === "b" ? "**" : "*");
    }
  };

  const run = (action: Action) => {
    if (action === "bold") wrap("**");
    else if (action === "italic") wrap("*");
    else if (action === "heading") prefix("h2");
    else if (action === "bullets") prefix("bullet");
    else if (action === "numbers") prefix("numbered");
    else openLink();
  };

  return (
    <div className="field rich-editor">
      {disabled ? (
        <span className="field-label" id={`${id}-label`}>
          {label}
        </span>
      ) : (
        <label htmlFor={id}>{label}</label>
      )}
      {disabled ? null : (
        <div className="rich-toolbar" role="toolbar" aria-label={t("richToolbar")}>
          {TOOLS.map((tool) => (
            <button
              key={tool.key}
              type="button"
              className="rich-tool"
              aria-label={t(tool.label)}
              title={t(tool.label)}
              disabled={preview}
              onClick={() => run(tool.key)}
            >
              <tool.icon size={16} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            className="rich-tool rich-preview-toggle"
            aria-pressed={preview}
            onClick={() => setPreview(!preview)}
          >
            {t("richPreview")}
          </button>
        </div>
      )}
      {disabled ? (
        <div className="rich-preview" id={id} data-testid="rich-readonly">
          {value.trim() ? <RichText value={value} /> : <p className="muted">—</p>}
        </div>
      ) : preview ? (
        <div className="rich-preview" data-testid="rich-preview" aria-live="polite">
          {value.trim() ? <RichText value={value} /> : <p className="muted">{t("richNothing")}</p>}
        </div>
      ) : (
        <textarea
          id={id}
          ref={area}
          rows={6}
          value={value}
          disabled={disabled}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          aria-describedby={`${id}-hint`}
        />
      )}
      {disabled ? null : (
        <small id={`${id}-hint`} className="field-hint">
          {t("richHint")}
        </small>
      )}
      {createPortal(
        <Modal open={linkOpen} title={t("richLinkTitle")} onClose={() => setLinkOpen(false)}>
          <form
            noValidate
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              addLink();
            }}
          >
            <div className="field">
              <label htmlFor={`${id}-address`}>{t("richLinkAddress")}</label>
              <input
                id={`${id}-address`}
                value={address}
                autoFocus
                aria-invalid={addressError || undefined}
                aria-describedby={addressError ? `${id}-address-error` : undefined}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setAddressError(false);
                }}
              />
              {addressError ? (
                <small id={`${id}-address-error`} className="field-error">
                  {t("richLinkInvalid")}
                </small>
              ) : null}
            </div>
            <div className="dialog-actions">
              <Button onClick={() => setLinkOpen(false)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit">
                {t("richLinkAdd")}
              </Button>
            </div>
          </form>
        </Modal>,
        document.body,
      )}
    </div>
  );
}
