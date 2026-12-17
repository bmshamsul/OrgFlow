import { calendarPeople, employeesList, messagingPeople } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Paperclip, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { call } from "../api";
import { as, fileSize, textBlocks, type PersonRef } from "../commData";
import { t } from "../strings";
import { Combobox, type ComboOption } from "./Combobox";
import { downloadFrom } from "./LeaveBits";

/** A text drawn as paragraphs and bullet lists. Nothing in it is ever treated as markup. */
export function TextBlocks({ text, className }: { text: string; className?: string }) {
  return (
    <div className={`cm-text${className ? ` ${className}` : ""}`}>
      {textBlocks(text).map((block, index) =>
        block.type === "p" ? (
          <p key={index}>{block.text}</p>
        ) : (
          <ul key={index}>
            {block.items.map((item, at) => (
              <li key={at}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

export type Choice = { id: string; name: string };

/** Chosen things shown as removable chips. */
export function ChipList({
  label,
  items,
  onRemove,
  disabled = false,
}: {
  label: string;
  items: Choice[];
  onRemove: (id: string) => void;
  disabled?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="cm-chips" aria-label={label}>
      {items.map((item) => (
        <li key={item.id} className="cm-chip">
          <span>{item.name}</span>
          {disabled ? null : (
            <button
              type="button"
              className="cm-chip-remove"
              aria-label={t("cmRemoveName", { name: item.name })}
              onClick={() => onRemove(item.id)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

type Source = "employees" | "messaging" | "calendar";

/**
 * Finds a person with an account by name on the server and hands the chosen one to ``onPick``;
 * the box empties afterwards. ``source`` names the list that decides who may be offered:
 * the directory (people), the people one may message or the people one may invite.
 */
export function PersonPicker({
  label,
  source,
  onPick,
  exclude,
  hideLabel,
  enabled = true,
  placeholder,
}: {
  label: string;
  source: Source;
  onPick: (person: PersonRef) => void;
  exclude?: Set<string>;
  hideLabel?: boolean;
  enabled?: boolean;
  placeholder?: string;
}) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const found = useQuery({
    enabled,
    queryKey: ["comm-people", source, q],
    queryFn: async (): Promise<PersonRef[]> => {
      if (source === "employees") {
        const page = await call(employeesList({ query: { q: q || undefined, page_size: 20 } }));
        return page.results
          .filter((e) => e.user_id)
          .map((e) => ({
            id: e.user_id as string,
            name: e.full_name,
            employee_id: e.id,
            job_title: e.job_title ?? "",
          }));
      }
      const page =
        source === "messaging"
          ? await call(messagingPeople({ query: { q: q || undefined, page_size: 20 } }))
          : await call(calendarPeople({ query: { q: q || undefined, page_size: 20 } }));
      return as<{ results: PersonRef[] }>(page).results;
    },
  });
  const rows = (found.data ?? []).filter((p) => !exclude?.has(p.id));
  const options: ComboOption[] = rows.map((p) => ({
    value: p.id,
    label: p.name,
    detail: p.job_title || undefined,
    seed: p.id,
  }));
  return (
    <Combobox
      key={resetKey}
      label={label}
      hideLabel={hideLabel}
      options={options}
      value=""
      loading={found.isFetching}
      placeholder={placeholder ?? t("cmSearchPerson")}
      emptyText={t("cmNoPeople")}
      onQueryChange={setTyped}
      onChange={(id) => {
        const person = rows.find((p) => p.id === id);
        if (!person) return;
        onPick(person);
        setTyped("");
        setQ("");
        setResetKey((n) => n + 1);
      }}
    />
  );
}

/** A file list: each name downloads through the API client's transport. */
export function FileList({
  files,
  label,
}: {
  files: { id: string; name: string; size: number }[];
  label?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (files.length === 0) return null;
  return (
    <div>
      <ul className="attachment-list" aria-label={label ?? t("attachments")}>
        {files.map((file) => (
          <li key={file.id}>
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
              <span className="muted"> ({fileSize(file.size)})</span>
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="field-error">
          {t("downloadFailed")}
        </p>
      ) : null}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="cm-fieldset">
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}
