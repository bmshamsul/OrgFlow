/**
 * One renderer for every HR field type (the fields are data, so the form is built from them):
 * ``DynamicField`` edits a value, ``FieldValue`` shows one. Choice fields show radios up to seven
 * options and a searchable list beyond that; several choices become a checkbox list that gains a
 * search box beyond seven.
 */
import { filesUpload } from "@orgflow/api-client";
import { Lock, Paperclip, X } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { ApiError, call } from "../api";
import { useReferenceData } from "../data";
import { formatDate } from "../format";
import {
  isBlank,
  offeredOptions,
  type DraftValue,
  type HrFieldDef,
  type ProfileItem,
  type StoredFile,
} from "../hrData";
import { callingCountries, formatPhone } from "../phone";
import { t } from "../strings";
import { Combobox } from "./Combobox";
import { downloadFrom, TextArea } from "./LeaveBits";
import { PhoneField } from "./PhoneField";
import { Button, Checkbox, SearchField, TextField } from "./ui";

export const MANY_CHOICES = 7;
export const FIELD_FILE_PURPOSE = "hr.field_file";

type Props = {
  /** Where an uploaded file of a ``file`` field is stored (default: HR field files). */
  filePurpose?: string;
  field: HrFieldDef;
  value: DraftValue | undefined;
  onChange: (value: DraftValue) => void;
  error?: string;
  disabled?: boolean;
};

export function DynamicField({
  field,
  value,
  onChange,
  error,
  disabled = false,
  filePurpose,
}: Props) {
  const hint = field.help_text || undefined;
  const common = {
    label: field.label,
    hint,
    error,
    disabled,
    "aria-required": field.required || undefined,
  };
  switch (field.field_type) {
    case "long_text":
      return (
        <TextArea
          {...common}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "number":
    case "decimal":
      return (
        <TextField
          {...common}
          type="number"
          inputMode={field.field_type === "number" ? "numeric" : "decimal"}
          step={field.field_type === "number" ? 1 : "any"}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "date":
      return (
        <TextField
          {...common}
          type="date"
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "email":
      return (
        <TextField
          {...common}
          type="email"
          autoComplete="off"
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "url":
      return (
        <TextField
          {...common}
          type="url"
          placeholder="https://"
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "phone":
      return (
        <PhoneField
          label={field.label}
          hint={hint}
          error={error}
          readOnly={disabled}
          value={typeof value === "string" ? value : ""}
          onChange={onChange}
        />
      );
    case "yes_no":
      return <YesNoField {...props(field, value, onChange, error, disabled)} />;
    case "single_choice":
      return <SingleChoice {...props(field, value, onChange, error, disabled)} />;
    case "multi_choice":
      return <MultiChoice {...props(field, value, onChange, error, disabled)} />;
    case "country":
      return <CountryField {...props(field, value, onChange, error, disabled)} />;
    case "file":
      return (
        <FileField {...props(field, value, onChange, error, disabled)} filePurpose={filePurpose} />
      );
    default:
      return (
        <TextField
          {...common}
          maxLength={
            typeof field.validation.max_length === "number"
              ? field.validation.max_length
              : undefined
          }
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

function props(
  field: HrFieldDef,
  value: DraftValue | undefined,
  onChange: (value: DraftValue) => void,
  error: string | undefined,
  disabled: boolean,
): Props {
  return { field, value, onChange, error, disabled };
}

/** Label, hint and error around a group of controls (radios, checkboxes, a file). */
function Group({
  field,
  error,
  children,
  className,
}: {
  field: HrFieldDef;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <fieldset
      className={`field hr-group${className ? ` ${className}` : ""}`}
      aria-describedby={[field.help_text ? `${id}-hint` : null, error ? `${id}-error` : null]
        .filter(Boolean)
        .join(" ")}
      aria-invalid={error ? true : undefined}
    >
      <legend>{field.label}</legend>
      {field.help_text ? (
        <small id={`${id}-hint`} className="field-hint">
          {field.help_text}
        </small>
      ) : null}
      {children}
      {error ? (
        <small id={`${id}-error`} className="field-error">
          {error}
        </small>
      ) : null}
    </fieldset>
  );
}

function YesNoField({ field, value, onChange, error, disabled }: Props) {
  const name = useId();
  return (
    <Group field={field} error={error}>
      <div className="hr-radios hr-radios-inline">
        {[
          { v: true, label: t("hrYes") },
          { v: false, label: t("hrNo") },
        ].map((o) => (
          <label key={String(o.v)} className="hr-radio">
            <input
              type="radio"
              name={name}
              disabled={disabled}
              checked={value === o.v}
              onChange={() => onChange(o.v)}
            />
            <span>{o.label}</span>
          </label>
        ))}
        {!field.required && value !== null && value !== undefined && !disabled ? (
          <Button kind="ghost" onClick={() => onChange(null)}>
            {t("hrClearChoice")}
            <span className="sr-only"> {field.label}</span>
          </Button>
        ) : null}
      </div>
    </Group>
  );
}

function SingleChoice({ field, value, onChange, error, disabled }: Props) {
  const name = useId();
  const current = typeof value === "string" ? value : "";
  const options = offeredOptions(field, current);
  if (options.length > MANY_CHOICES) {
    return (
      <Combobox
        label={field.label}
        hint={field.help_text || undefined}
        error={error}
        disabled={disabled}
        clearable={!field.required}
        placeholder={t("choose")}
        value={current}
        onChange={onChange}
        options={options.map((o) => ({
          value: o.value,
          label: o.retired ? `${o.label} (${t("hrRetired").toLowerCase()})` : o.label,
        }))}
      />
    );
  }
  return (
    <Group field={field} error={error}>
      <div className="hr-radios">
        {options.map((o) => (
          <label key={o.value} className="hr-radio">
            <input
              type="radio"
              name={name}
              disabled={disabled}
              checked={current === o.value}
              onChange={() => onChange(o.value)}
            />
            <span>{o.label}</span>
          </label>
        ))}
        {!field.required && current && !disabled ? (
          <Button kind="ghost" onClick={() => onChange("")}>
            {t("hrClearChoice")}
            <span className="sr-only"> {field.label}</span>
          </Button>
        ) : null}
      </div>
    </Group>
  );
}

function MultiChoice({ field, value, onChange, error, disabled }: Props) {
  const [query, setQuery] = useState("");
  const picked = Array.isArray(value) ? value : [];
  const options = offeredOptions(field, picked);
  const searchable = options.length > MANY_CHOICES;
  const needle = query.trim().toLowerCase();
  const shown =
    searchable && needle
      ? options.filter((o) => o.label.toLowerCase().includes(needle) || picked.includes(o.value))
      : options;
  const toggle = (optionValue: string, on: boolean) =>
    onChange(on ? [...picked, optionValue] : picked.filter((x) => x !== optionValue));
  return (
    <Group field={field} error={error}>
      {searchable ? (
        <SearchField
          label={`${t("hrSearchChoices")}: ${field.label}`}
          placeholder={t("hrSearchChoices")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <div className="hr-checks">
        {shown.map((o) => (
          <Checkbox
            key={o.value}
            label={o.label}
            disabled={disabled}
            checked={picked.includes(o.value)}
            onChange={(event) => toggle(o.value, event.target.checked)}
          />
        ))}
        {shown.length === 0 ? <p className="muted">{t("hrNoChoicesFound")}</p> : null}
      </div>
    </Group>
  );
}

function CountryField({ field, value, onChange, error, disabled }: Props) {
  const reference = useReferenceData();
  const options = useMemo(
    () => (reference.data?.countries ?? []).map((c) => ({ value: c.code, label: c.name })),
    [reference.data],
  );
  return (
    <Combobox
      label={field.label}
      hint={field.help_text || undefined}
      error={error}
      disabled={disabled}
      clearable={!field.required}
      placeholder={t("choose")}
      loading={reference.isPending}
      value={typeof value === "string" ? value : ""}
      onChange={onChange}
      options={options}
    />
  );
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Uploads one file through the files service for the given purpose. */
export async function uploadFile(chosen: File, purpose: string): Promise<StoredFile> {
  const saved = await call(filesUpload({ body: { file: chosen as unknown as string, purpose } }));
  return { id: saved.id, name: saved.name, size: saved.size };
}

export function FileChooser({
  label,
  hint,
  purpose,
  value,
  onChange,
  error,
  disabled = false,
}: {
  label: string;
  hint?: string;
  purpose: string;
  value: StoredFile | null;
  onChange: (value: StoredFile | null) => void;
  error?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setFailed(null);
    setBusy(true);
    try {
      onChange(await uploadFile(chosen, purpose));
    } catch (caught) {
      setFailed(caught instanceof ApiError ? caught.text : t("hrFileUploadFailed"));
    } finally {
      setBusy(false);
    }
  }
  const message = failed ?? error;
  return (
    <div className="field hr-file">
      <label htmlFor={id}>{label}</label>
      {hint ? <small className="field-hint">{hint}</small> : null}
      {value ? (
        <p className="hr-file-chosen">
          <Paperclip size={14} aria-hidden="true" />
          <span>{value.name}</span>
          <span className="muted">({sizeText(value.size)})</span>
          {!disabled ? (
            <Button kind="ghost" onClick={() => onChange(null)}>
              <X size={14} aria-hidden="true" />
              {t("hrRemoveFile")}
              <span className="sr-only"> {value.name}</span>
            </Button>
          ) : null}
        </p>
      ) : null}
      <input
        id={id}
        type="file"
        disabled={disabled || busy}
        aria-invalid={message ? true : undefined}
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {busy ? (
        <small role="status" className="muted">
          {t("hrUploading")}
        </small>
      ) : null}
      {message ? (
        <small role="alert" className="field-error">
          {message}
        </small>
      ) : null}
    </div>
  );
}

function FileField({ field, value, onChange, error, disabled, filePurpose }: Props) {
  return (
    <FileChooser
      label={field.label}
      hint={field.help_text || undefined}
      purpose={filePurpose ?? FIELD_FILE_PURPOSE}
      value={value && typeof value === "object" && !Array.isArray(value) ? value : null}
      onChange={onChange}
      error={error}
      disabled={disabled}
    />
  );
}

// --- reading --------------------------------------------------------------------------------------

/** A stored value as readable content (dash for nothing). */
export function FieldValue({ item }: { item: ProfileItem }) {
  const reference = useReferenceData();
  const countries = callingCountries(reference.data);
  const value = item.value;
  if (item.field_type === "file") {
    const file = item.file;
    if (!file) return <span className="muted">—</span>;
    return <FileLink file={file} />;
  }
  if (isBlank(value) && value !== false) return <span className="muted">—</span>;
  switch (item.field_type) {
    case "yes_no":
      return <>{value ? t("hrYes") : t("hrNo")}</>;
    case "date":
      return <>{formatDate(String(value))}</>;
    case "single_choice":
      return <>{item.options.find((o) => o.value === value)?.label ?? String(value)}</>;
    case "multi_choice":
      return (
        <>
          {(value as string[])
            .map((v) => item.options.find((o) => o.value === v)?.label ?? v)
            .join(", ")}
        </>
      );
    case "country":
      return <>{reference.data?.countries.find((c) => c.code === value)?.name ?? String(value)}</>;
    case "email":
      return <a href={`mailto:${String(value)}`}>{String(value)}</a>;
    case "phone":
      return <a href={`tel:${String(value)}`}>{formatPhone(String(value), countries)}</a>;
    case "url":
      return (
        <a href={String(value)} target="_blank" rel="noopener noreferrer">
          {String(value)}
        </a>
      );
    case "long_text":
      return <span className="hr-multiline">{String(value)}</span>;
    default:
      return <>{String(value)}</>;
  }
}

export function FileLink({ file }: { file: StoredFile }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        className="link-button"
        onClick={() => {
          setFailed(false);
          downloadFrom(`/api/v1/files/${file.id}`, file.name).catch(() => setFailed(true));
        }}
      >
        <Paperclip size={14} aria-hidden="true" />
        {file.name}
        <span className="muted"> ({sizeText(file.size)})</span>
      </button>
      {failed ? (
        <small role="alert" className="field-error">
          {t("downloadFailed")}
        </small>
      ) : null}
    </>
  );
}

/** A label that marks a private field with a lock (the lock has a text for screen readers). */
export function FieldLabel({ item }: { item: Pick<HrFieldDef, "label" | "private"> }) {
  return (
    <span className="hr-label">
      {item.label}
      {item.private ? (
        <span className="hr-lock" title={t("hrPrivateLock")}>
          <Lock size={13} aria-hidden="true" />
          <span className="sr-only">{t("hrPrivateLock")}</span>
        </span>
      ) : null}
    </span>
  );
}
