/**
 * Phone number with a country code: a searchable country-code list next to the number. The value is
 * the E.164 string the server stores ("+8801712345678"), or "" when no number is entered.
 */
import { useEffect, useId, useMemo, useState } from "react";

import { useOrganizationCountry, useReferenceData } from "../data";
import { callingCountries, splitPhone, toE164 } from "../phone";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";

/** What the user has typed. ``emitted`` is the value it produced; when the parent's value differs
 * (a reset, a different record) the field starts again from the parent's value. */
type Edit = { text: string; country: string | null; emitted: string };

export function PhoneField({
  label,
  value,
  onChange,
  defaultCountry,
  error,
  hint,
  required = false,
  readOnly = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** ISO country that supplies the code until the user picks one (for example the branch country). */
  defaultCountry?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  readOnly?: boolean;
}) {
  const reference = useReferenceData();
  const organizationCountry = useOrganizationCountry();
  const countries = useMemo(() => callingCountries(reference.data), [reference.data]);
  const options = useMemo<ComboOption[]>(
    () =>
      countries.map((c) => ({
        value: c.code,
        label: c.name,
        detail: c.calling,
        display: c.calling,
        keywords: `${c.code} ${c.calling.replace("+", "")}`,
      })),
    [countries],
  );
  const hasCode = (code?: string) => Boolean(code && countries.some((c) => c.code === code));
  const fallback = hasCode(defaultCountry)
    ? (defaultCountry as string)
    : hasCode(organizationCountry)
      ? (organizationCountry as string)
      : "";
  const calling = (code: string) => countries.find((c) => c.code === code)?.calling ?? "";

  const [edit, setEdit] = useState<Edit | null>(null);
  const parsed = splitPhone(value, countries, fallback);
  // A number typed without a chosen code follows the default country, so it stays "ours" when the
  // default changes and the value is recomputed below.
  const followed =
    edit && edit.country === null && fallback && !edit.text.trim().startsWith("+")
      ? toE164(calling(fallback), edit.text)
      : null;
  const mine = edit && (edit.emitted === value || followed === value);
  const current: Edit = mine
    ? edit
    : { text: parsed?.national ?? value, country: parsed?.country ?? null, emitted: value };
  const country = current.country ?? fallback;

  function emit(text: string, picked: string | null) {
    const code = picked ?? fallback;
    const digits = text.replace(/\D/g, "");
    const international = text.trim().startsWith("+");
    // A full "+88..." number, or no code known: send what was typed. Otherwise code plus number.
    const next =
      international || !code
        ? digits
          ? `${international ? "+" : ""}${digits}`
          : ""
        : toE164(calling(code), text);
    setEdit({ text, country: picked, emitted: next });
    onChange(next);
  }

  // The default country can change while the user is typing (the branch country is chosen later).
  useEffect(() => {
    if (followed !== null && followed !== value) onChange(followed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followed]);

  const id = useId();
  const inputId = `${id}-number`;
  const labelId = `${id}-label`;
  const describedBy = [error ? `${inputId}-error` : null, hint ? `${inputId}-hint` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="field phone-field" role="group" aria-labelledby={labelId}>
      <label id={labelId} htmlFor={inputId} data-required={required ? "true" : undefined}>
        {label}
      </label>
      <div className="phone-row">
        <Combobox
          className="phone-code"
          label={t("countryCodeFor", { name: label })}
          hideLabel
          options={options}
          value={country}
          onChange={(code) => emit(current.text, code)}
          placeholder={t("codePlaceholder")}
          disabled={readOnly}
        />
        <input
          id={inputId}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          spellCheck={false}
          value={current.text}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          aria-describedby={describedBy || undefined}
          onChange={(event) => {
            const text = event.target.value;
            const full = text.trim().startsWith("+") ? splitPhone(text, countries, fallback) : null;
            if (full) emit(full.national, full.country);
            else emit(text, current.country);
          }}
        />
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
