/**
 * Settings > Print designs > Documents: per kind of document, the layout style, which parts and
 * table columns show, their headings, the order of the parts and the company's own text blocks.
 * It edits the `documents` setting of the design (saved with it, versioned with it); the server
 * validates everything again.
 */
import { ArrowDown, ArrowUp, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";

import { printingSectionNames, type printingStrings } from "../strings.printing";
import { t } from "../strings";
import { Button, IconButton, SectionCard, SelectField, Switch, TextField } from "./ui";
import { TextArea } from "./LeaveBits";

export type SectionChoice = { visible: boolean; label: string; order: number };
export type ColumnChoice = { visible: boolean; label: string };
export type TextBlock = { title: string; body: string; position: string };
export type DocConfig = {
  layout: string;
  sections: Record<string, SectionChoice>;
  columns: Record<string, ColumnChoice>;
  texts: TextBlock[];
};
export type KindSchema = {
  key: string;
  label: string;
  sections?: {
    key: string;
    label: string;
    can_hide: boolean;
    movable: boolean;
    labelled: boolean;
  }[];
  columns?: { key: string; label: string; weight: number; can_hide: boolean }[];
  defaults?: DocConfig;
  layouts?: string[];
  positions?: string[];
  limits?: { text_blocks: number; title: number; body: number; label: number };
};
export type Documents = Record<string, DocConfig>;

const LAYOUTS = ["classic", "modern", "compact"] as const;
const POSITIONS = ["after_details", "before_signatures", "end"] as const;
type MessageKey = keyof typeof printingStrings;
const layoutKey = (layout: string, help: boolean) =>
  `prnLayout${layout}${help ? "Help" : ""}` as MessageKey;
const positionKey = (position: string) =>
  ({
    after_details: "prnPosAfterDetails",
    before_signatures: "prnPosBeforeSignatures",
    end: "prnPosEnd",
  })[position] as MessageKey;

const sectionName = (key: string, label: string) => printingSectionNames[key] ?? (label || key);

/** The choices of a kind with nothing changed (what the server calls the defaults). */
export function defaultsOf(schema: KindSchema): DocConfig {
  if (schema.defaults) return schema.defaults;
  return { layout: "classic", sections: {}, columns: {}, texts: [] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Thumb({ layout }: { layout: string }) {
  return (
    <span className={`prn-thumb prn-thumb-${layout}`} aria-hidden="true">
      <i className="prn-t-title" />
      <i className="prn-t-line" />
      <i className="prn-t-head" />
      <i className="prn-t-row" />
      <i className="prn-t-row" />
      <i className="prn-t-line short" />
    </span>
  );
}

export function PrintDocuments({
  kinds,
  kind,
  onKind,
  documents,
  onChange,
  errors,
}: {
  kinds: KindSchema[];
  kind: string;
  onKind: (key: string) => void;
  documents: Documents;
  onChange: (documents: Documents) => void;
  errors: Record<string, string>;
}) {
  const [announce, setAnnounce] = useState("");
  const schema = kinds.find((k) => k.key === kind);
  if (!schema) return null;
  const defaults = defaultsOf(schema);
  const config: DocConfig = documents[kind] ?? defaults;
  const limits = schema.limits ?? { text_blocks: 5, title: 60, body: 1000, label: 60 };
  const changed = documents[kind] !== undefined;

  const update = (next: DocConfig) => {
    const rest = { ...documents };
    if (same(next, defaults)) delete rest[kind];
    else rest[kind] = next;
    onChange(rest);
  };
  const section = (key: string): SectionChoice =>
    config.sections[key] ?? defaults.sections[key] ?? { visible: true, label: "", order: 0 };
  const setSection = (key: string, patch: Partial<SectionChoice>) =>
    update({ ...config, sections: { ...config.sections, [key]: { ...section(key), ...patch } } });
  const setColumn = (key: string, patch: Partial<ColumnChoice>) =>
    update({
      ...config,
      columns: {
        ...config.columns,
        [key]: { ...(config.columns[key] ?? { visible: true, label: "" }), ...patch },
      },
    });
  const setText = (index: number, patch: Partial<TextBlock>) =>
    update({
      ...config,
      texts: config.texts.map((block, n) => (n === index ? { ...block, ...patch } : block)),
    });

  const declared = schema.sections ?? [];
  const ordered = [...declared].sort(
    (a, b) =>
      section(a.key).order - section(b.key).order || declared.indexOf(a) - declared.indexOf(b),
  );
  const move = (key: string, direction: -1 | 1) => {
    const movable = ordered.filter((s) => s.movable);
    const at = movable.findIndex((s) => s.key === key);
    const other = movable[at + direction];
    if (at < 0 || !other) return;
    const mine = section(key).order;
    const theirs = section(other.key).order;
    const name = sectionName(key, declared.find((s) => s.key === key)?.label ?? "");
    update({
      ...config,
      sections: {
        ...config.sections,
        [key]: { ...section(key), order: theirs },
        [other.key]: { ...section(other.key), order: mine },
      },
    });
    setAnnounce(
      t("prnMoved", {
        name,
        position: movable.findIndex((s) => s.key === key) + 1 + direction,
        total: movable.length,
      }),
    );
  };
  const movable = ordered.filter((s) => s.movable);
  const errorsFor = (path: string) => errors[`documents.${kind}.${path}`];

  return (
    <SectionCard title={t("prnDocuments")} description={t("prnDocumentsHelp")}>
      <div className="stack prn-docs" data-testid="print-documents">
        <SelectField
          label={t("prnDocType")}
          value={kind}
          onChange={(e) => onKind(e.target.value)}
          options={kinds.map((k) => ({ value: k.key, label: k.label }))}
        />
        <p className="field-hint">{t("prnDocTypeHint")}</p>

        <fieldset className="prn-layouts">
          <legend>{t("prnLayout")}</legend>
          <div className="prn-layout-cards">
            {LAYOUTS.map((layout) => (
              <label
                key={layout}
                className={`prn-layout-card${config.layout === layout ? " is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name={`prn-layout-${kind}`}
                  className="sr-only"
                  value={layout}
                  checked={config.layout === layout}
                  onChange={() => update({ ...config, layout })}
                />
                <Thumb layout={layout} />
                <strong>{t(layoutKey(layout, false))}</strong>
                <small>{t(layoutKey(layout, true))}</small>
              </label>
            ))}
          </div>
          {errorsFor("layout") ? (
            <small className="field-error">{errorsFor("layout")}</small>
          ) : null}
        </fieldset>

        <section aria-labelledby="prn-sections-title" className="prn-list">
          <h3 id="prn-sections-title">{t("prnSections")}</h3>
          <p className="field-hint">{t("prnSectionsHelp")}</p>
          <div className="prn-row prn-row-head" aria-hidden="true">
            <span>{t("prnSectionName")}</span>
            <span>{t("prnShowHeader")}</span>
            <span>{t("prnHeadingHeader")}</span>
            <span />
          </div>
          <ol className="prn-rows">
            {ordered.map((def) => {
              const choice = section(def.key);
              const name = sectionName(def.key, def.label);
              const at = movable.findIndex((s) => s.key === def.key);
              return (
                <li key={def.key} className="prn-row" data-testid={`section-${def.key}`}>
                  <span className="prn-row-name">
                    {name}
                    {!def.can_hide ? <small className="muted"> {t("prnRequired")}</small> : null}
                  </span>
                  <span title={!def.can_hide ? t("prnRequiredHint") : undefined}>
                    <Switch
                      label={t("prnShowSection", { name })}
                      hideLabel
                      checked={choice.visible}
                      disabled={!def.can_hide}
                      onChange={(e) => setSection(def.key, { visible: e.target.checked })}
                    />
                  </span>
                  {def.labelled ? (
                    <TextField
                      className="prn-row-label"
                      label={t("prnHeadingOf", { name })}
                      placeholder={def.label}
                      value={choice.label}
                      maxLength={limits.label}
                      onChange={(e) => setSection(def.key, { label: e.target.value })}
                      error={errorsFor(`sections.${def.key}.label`)}
                    />
                  ) : (
                    <span className="muted prn-row-label">{t("prnNoHeading")}</span>
                  )}
                  <span className="prn-row-move">
                    {def.movable ? (
                      <>
                        <IconButton
                          icon={ArrowUp}
                          label={t("prnMoveUp", { name })}
                          disabled={at <= 0}
                          onClick={() => move(def.key, -1)}
                        />
                        <IconButton
                          icon={ArrowDown}
                          label={t("prnMoveDown", { name })}
                          disabled={at < 0 || at >= movable.length - 1}
                          onClick={() => move(def.key, 1)}
                        />
                      </>
                    ) : (
                      <small className="muted">{t("prnFixedPlace")}</small>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="sr-only" role="status" aria-live="polite">
            {announce}
          </div>
        </section>

        {(schema.columns ?? []).length ? (
          <section aria-labelledby="prn-columns-title" className="prn-list">
            <h3 id="prn-columns-title">{t("prnColumns")}</h3>
            <p className="field-hint">{t("prnColumnsHelp")}</p>
            <ul className="prn-rows">
              {(schema.columns ?? []).map((col) => {
                const choice = config.columns[col.key] ?? { visible: true, label: "" };
                return (
                  <li
                    key={col.key}
                    className="prn-row prn-row-column"
                    data-testid={`column-${col.key}`}
                  >
                    <span className="prn-row-name">
                      {col.label}
                      {!col.can_hide ? <small className="muted"> {t("prnRequired")}</small> : null}
                    </span>
                    <span title={!col.can_hide ? t("prnRequiredHint") : undefined}>
                      <Switch
                        label={t("prnShowColumn", { name: col.label })}
                        hideLabel
                        checked={choice.visible}
                        disabled={!col.can_hide}
                        onChange={(e) => setColumn(col.key, { visible: e.target.checked })}
                      />
                    </span>
                    <TextField
                      className="prn-row-label"
                      label={t("prnColumnHeadingOf", { name: col.label })}
                      placeholder={col.label}
                      value={choice.label}
                      maxLength={limits.label}
                      onChange={(e) => setColumn(col.key, { label: e.target.value })}
                      error={errorsFor(`columns.${col.key}.label`)}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="prn-texts-title" className="prn-list">
          <h3 id="prn-texts-title">{t("prnTextBlocks")}</h3>
          <p className="field-hint">{t("prnTextBlocksHelp", { max: limits.text_blocks })}</p>
          {config.texts.map((block, n) => (
            <div key={n} className="prn-text-block" data-testid={`text-block-${n + 1}`}>
              <TextField
                label={t("prnTextTitle", { n: n + 1 })}
                value={block.title}
                maxLength={limits.title}
                onChange={(e) => setText(n, { title: e.target.value })}
                error={errorsFor(`texts.${n}.title`)}
              />
              <TextArea
                label={t("prnTextBody", { n: n + 1 })}
                rows={3}
                maxLength={limits.body}
                value={block.body}
                onChange={(e) => setText(n, { body: e.target.value })}
                error={errorsFor(`texts.${n}.body`)}
              />
              <SelectField
                label={t("prnTextPosition", { n: n + 1 })}
                value={block.position}
                onChange={(e) => setText(n, { position: e.target.value })}
                options={(schema.positions ?? [...POSITIONS]).map((p) => ({
                  value: p,
                  label: t(positionKey(p)),
                }))}
                error={errorsFor(`texts.${n}.position`)}
              />
              <Button
                icon={Trash2}
                kind="ghost"
                onClick={() => update({ ...config, texts: config.texts.filter((_, i) => i !== n) })}
              >
                {t("prnTextRemove", { n: n + 1 })}
              </Button>
            </div>
          ))}
          {errorsFor("texts") ? <small className="field-error">{errorsFor("texts")}</small> : null}
          <div className="prn-text-add">
            <Button
              icon={Plus}
              disabled={config.texts.length >= limits.text_blocks}
              onClick={() =>
                update({
                  ...config,
                  texts: [...config.texts, { title: "", body: "", position: "end" }],
                })
              }
            >
              {t("prnTextAdd")}
            </Button>
            {config.texts.length >= limits.text_blocks ? (
              <small className="muted">{t("prnTextFull", { max: limits.text_blocks })}</small>
            ) : null}
          </div>
        </section>

        <div className="prn-doc-footer">
          <span className="muted">{changed ? t("prnDocChanged") : t("prnDocIsDefault")}</span>
          <Button
            icon={RotateCcw}
            disabled={!changed}
            onClick={() => {
              const rest = { ...documents };
              delete rest[kind];
              onChange(rest);
              setAnnounce(t("prnDocResetDone"));
            }}
          >
            {t("prnDocReset")}
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
