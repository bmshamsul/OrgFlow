/**
 * Settings > Print designs (printing.design.manage). One company design for every printed
 * document: a form in sections on the left and a live preview of a SAMPLE document (invented data,
 * never a real record) on the right. The preview is the server's PDF in a frame of this same
 * origin: the page's content security policy allows frames only from the same origin, so the
 * settings travel as query parameters instead of a posted body.
 */
import {
  printingDesignGet,
  printingDesignReset,
  printingDesignUpdate,
  printingDesignVersions,
  printingKinds,
  printingLogoRemove,
  printingLogoUpload,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  Chip,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  SelectField,
  Switch,
  TableWrap,
  TextField,
} from "../components/ui";
import { PrintDocuments, type Documents, type KindSchema } from "../components/PrintDocuments";
import { formatDateTime } from "../format";
import { t } from "../strings";

export type Settings = {
  logo_file_id: string | null;
  logo_position: string;
  logo_height: number;
  company_name: string;
  tax_id: string;
  show_address: boolean;
  show_phone: boolean;
  show_email: boolean;
  show_website: boolean;
  show_tax_id: boolean;
  header_text: string;
  accent_color: string;
  text_color: string;
  font_family: string;
  base_font_size: number;
  paper: string;
  margin_mm: number;
  table_style: string;
  footer_text: string;
  show_page_numbers: boolean;
  show_printed_date: boolean;
  watermark_mode: string;
  watermark_text: string;
  watermark_size: number;
  watermark_angle: number;
  watermark_opacity: number;
  status_watermarks: boolean;
  documents: Documents;
};
type Design = { version: string; number: number; settings: Settings; note: string };
type Version = {
  version: string;
  number: number;
  created_at: string;
  created_by: string | null;
  note: string;
};

const PREVIEW_DELAY_MS = 600;
const URL_LIMIT = 7000;
const STATUS_MARKS = ["", "DRAFT", "COPY", "PAID", "VOID", "CANCELLED", "DECLINED"];

/** The settings that differ from the saved design, as query parameters of the preview address. */
export function previewAddress(
  kind: string,
  draft: Settings,
  saved: Settings,
  status: string,
): string {
  const params = new URLSearchParams({ kind });
  if (status) params.set("status_label", status);
  for (const key of Object.keys(draft) as (keyof Settings)[]) {
    if (key === "logo_file_id" || key === "documents" || draft[key] === saved[key]) continue;
    params.set(key, String(draft[key]));
  }
  // The choices for this document (layout, parts, columns, text blocks) travel as JSON.
  const mine = draft.documents?.[kind];
  const before = saved.documents?.[kind];
  if (JSON.stringify(mine ?? null) !== JSON.stringify(before ?? null)) {
    params.set("doc", JSON.stringify(mine ?? {}));
  }
  return `/api/v1/printing/preview?${params.toString()}`;
}

function ColorField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={`${id}-hex`}>{label}</label>
      <div className="prn-color">
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : "#000000"}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
          aria-label={t("prnColorPicker", { label })}
        />
        <input
          id={`${id}-hex`}
          type="text"
          value={value}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-label={t("prnColorHex", { label })}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      {error ? <small className="field-error">{error}</small> : null}
    </div>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  error,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  error?: string;
  hint?: string;
}) {
  // The text is kept as typed ("0." must survive); the number goes up when it parses.
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : "");
  const [seen, setSeen] = useState(value);
  if (!Object.is(seen, value)) {
    setSeen(value);
    if (Number(text) !== value && !(Number.isNaN(value) && text.trim() === "")) {
      setText(Number.isFinite(value) ? String(value) : "");
    }
  }
  return (
    <TextField
      label={label}
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const n = Number(event.target.value);
        onChange(event.target.value.trim() === "" || Number.isNaN(n) ? NaN : n);
      }}
      error={error}
      hint={hint}
    />
  );
}

function Logo({ design, onChanged }: { design: Design; onChanged: (design: Design) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const fileId = design.settings.logo_file_id;
  const upload = useMutation({
    mutationFn: (file: File) =>
      call(printingLogoUpload({ body: { file: file as unknown as string } })),
    onSuccess: (saved) => {
      onChanged(saved as unknown as Design);
      toast(t("prnLogoSaved"));
    },
  });
  const remove = useMutation({
    mutationFn: () => call(printingLogoRemove()),
    onSuccess: (saved) => {
      onChanged(saved as unknown as Design);
      toast(t("prnLogoRemoved"));
    },
  });
  const error = upload.error ?? remove.error;
  return (
    <div className="field prn-logo">
      <span className="field-label" id="prn-logo-label">
        {t("prnLogo")}
      </span>
      <div className="prn-logo-row">
        {fileId ? (
          <img
            className="prn-logo-image"
            src={`/api/v1/files/${fileId}/view`}
            alt={t("prnLogoAlt")}
          />
        ) : (
          <span className="muted">{t("prnLogoNone")}</span>
        )}
        <div className="prn-logo-actions">
          <input
            ref={input}
            type="file"
            className="sr-only"
            accept="image/png,image/jpeg"
            tabIndex={-1}
            aria-labelledby="prn-logo-label"
            data-testid="logo-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) upload.mutate(file);
            }}
          />
          <Button icon={ImagePlus} busy={upload.isPending} onClick={() => input.current?.click()}>
            {fileId ? t("prnLogoChange") : t("prnLogoUpload")}
          </Button>
          {fileId ? (
            <Button
              icon={Trash2}
              kind="ghost"
              busy={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {t("prnLogoRemove")}
            </Button>
          ) : null}
        </div>
      </div>
      <small className="field-hint">{t("prnLogoHelp")}</small>
      <ErrorBanner error={error} />
    </div>
  );
}

function VersionList({ rows, current }: { rows: Version[]; current: string }) {
  return (
    <SectionCard title={t("prnVersions")} description={t("prnVersionsHelp")}>
      <TableWrap label={t("prnVersionsTable")}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t("prnVersionNumber")}</th>
              <th scope="col">{t("prnVersionBy")}</th>
              <th scope="col">{t("prnVersionAt")}</th>
              <th scope="col">{t("prnVersionNote")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.version} data-testid={`version-${row.number}`}>
                <th scope="row">
                  {row.number}{" "}
                  {row.version === current ? <Chip>{t("prnVersionCurrent")}</Chip> : null}
                </th>
                <td>{row.created_by ?? t("prnVersionSystem")}</td>
                <td>{formatDateTime(row.created_at)}</td>
                <td>{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </SectionCard>
  );
}

function Editor({ saved, kinds }: { saved: Design; kinds: KindSchema[] }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [base, setBase] = useState<Design>(saved);
  const [draft, setDraft] = useState<Settings>(saved.settings);
  const [kind, setKind] = useState(kinds[0]?.key ?? "");
  const [status, setStatus] = useState("");
  const [asking, setAsking] = useState(false);
  const versions = useQuery({
    queryKey: ["printing", "versions"],
    queryFn: () => call(printingDesignVersions()).then((r) => r as unknown as Version[]),
  });
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const dirty = useMemo(
    () =>
      (Object.keys(draft) as (keyof Settings)[]).some((key) =>
        key === "documents"
          ? JSON.stringify(draft.documents ?? {}) !== JSON.stringify(base.settings.documents ?? {})
          : draft[key] !== base.settings[key],
      ),
    [draft, base],
  );
  const apply = (next: Design, keepDraft: boolean) => {
    setBase(next);
    setDraft(
      keepDraft ? (old) => ({ ...old, logo_file_id: next.settings.logo_file_id }) : next.settings,
    );
    queryClient.setQueryData(["printing", "design"], next);
    void queryClient.invalidateQueries({ queryKey: ["printing", "versions"] });
  };
  const save = useMutation({
    mutationFn: () => {
      // A kind that went back to its defaults is sent as null (the server keeps the others).
      const documents: Record<string, unknown> = { ...(draft.documents ?? {}) };
      for (const key of Object.keys(base.settings.documents ?? {})) {
        if (!(key in documents)) documents[key] = null;
      }
      return call(
        printingDesignUpdate({
          body: { settings: { ...draft, logo_file_id: undefined, documents } },
        }),
      );
    },
    onSuccess: (result) => {
      const next = result as unknown as Design;
      toast(
        next.number === base.number
          ? t("prnNothingChanged")
          : t("prnSaved", { number: next.number }),
      );
      apply(next, false);
    },
  });
  const reset = useMutation({
    mutationFn: () => call(printingDesignReset()),
    onSuccess: (result) => {
      const next = result as unknown as Design;
      toast(t("prnResetDone", { number: next.number }));
      setAsking(false);
      apply(next, false);
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};

  // The preview follows the form after a short pause.
  const [address, setAddress] = useState("");
  const tooLong = address.length > URL_LIMIT;
  useEffect(() => {
    if (!kind) return;
    const timer = window.setTimeout(
      () => setAddress(previewAddress(kind, draft, base.settings, status)),
      PREVIEW_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [kind, draft, base.settings, status]);

  const kindLabel = kinds.find((k) => k.key === kind)?.label ?? "";
  const hasLogo = Boolean(draft.logo_file_id);
  return (
    <div className="prn-layout">
      <form
        className="prn-form"
        aria-label={t("prnFormLabel")}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner error={Object.keys(errors).length ? null : save.error} />
        <SectionCard title={t("prnHeader")} description={t("prnHeaderHelp")}>
          <div className="stack">
            <Logo design={base} onChanged={(next) => apply(next, true)} />
            <SelectField
              label={t("prnLogoPosition")}
              value={draft.logo_position}
              onChange={(e) => set("logo_position", e.target.value)}
              options={[
                { value: "left", label: t("prnLeft") },
                { value: "center", label: t("prnCenter") },
                { value: "right", label: t("prnRight") },
              ]}
              error={errors["logo_position"]}
            />
            <NumberField
              label={t("prnLogoHeight")}
              value={draft.logo_height}
              min={20}
              max={120}
              onChange={(v) => set("logo_height", v)}
              error={errors["logo_height"]}
            />
            <TextField
              label={t("prnCompanyName")}
              hint={t("prnCompanyNameHint")}
              value={draft.company_name}
              maxLength={200}
              onChange={(e) => set("company_name", e.target.value)}
              error={errors["company_name"]}
            />
            <TextField
              label={t("prnTaxId")}
              value={draft.tax_id}
              maxLength={60}
              onChange={(e) => set("tax_id", e.target.value)}
              error={errors["tax_id"]}
            />
            <div className="prn-switches">
              <Switch
                label={t("prnShowAddress")}
                checked={draft.show_address}
                onChange={(e) => set("show_address", e.target.checked)}
              />
              <Switch
                label={t("prnShowPhone")}
                checked={draft.show_phone}
                onChange={(e) => set("show_phone", e.target.checked)}
              />
              <Switch
                label={t("prnShowEmail")}
                checked={draft.show_email}
                onChange={(e) => set("show_email", e.target.checked)}
              />
              <Switch
                label={t("prnShowWebsite")}
                checked={draft.show_website}
                onChange={(e) => set("show_website", e.target.checked)}
              />
              <Switch
                label={t("prnShowTaxId")}
                checked={draft.show_tax_id}
                onChange={(e) => set("show_tax_id", e.target.checked)}
              />
            </div>
            <p className="field-hint">{t("prnBranchNote")}</p>
            <TextArea
              label={t("prnHeaderText")}
              hint={t("prnHeaderTextHint")}
              rows={3}
              maxLength={500}
              value={draft.header_text}
              onChange={(e) => set("header_text", e.target.value)}
              error={errors["header_text"]}
            />
          </div>
        </SectionCard>

        <SectionCard title={t("prnFooter")} description={t("prnFooterHelp")}>
          <div className="stack">
            <TextArea
              label={t("prnFooterText")}
              hint={t("prnFooterTextHint")}
              rows={3}
              maxLength={500}
              value={draft.footer_text}
              onChange={(e) => set("footer_text", e.target.value)}
              error={errors["footer_text"]}
            />
            <Switch
              label={t("prnShowPageNumbers")}
              checked={draft.show_page_numbers}
              onChange={(e) => set("show_page_numbers", e.target.checked)}
            />
            <Switch
              label={t("prnShowPrintedDate")}
              checked={draft.show_printed_date}
              onChange={(e) => set("show_printed_date", e.target.checked)}
            />
          </div>
        </SectionCard>

        <SectionCard title={t("prnWatermark")} description={t("prnWatermarkHelp")}>
          <div className="stack">
            <SelectField
              label={t("prnWatermarkMode")}
              value={draft.watermark_mode}
              onChange={(e) => set("watermark_mode", e.target.value)}
              options={[
                { value: "none", label: t("prnWatermarkNone") },
                { value: "text", label: t("prnWatermarkText") },
                ...(hasLogo ? [{ value: "logo", label: t("prnWatermarkLogo") }] : []),
              ]}
              error={errors["watermark_mode"]}
            />
            {draft.watermark_mode === "text" ? (
              <>
                <TextField
                  label={t("prnWatermarkTextLabel")}
                  value={draft.watermark_text}
                  maxLength={40}
                  onChange={(e) => set("watermark_text", e.target.value)}
                  error={errors["watermark_text"]}
                />
                <NumberField
                  label={t("prnWatermarkSize")}
                  value={draft.watermark_size}
                  min={20}
                  max={200}
                  onChange={(v) => set("watermark_size", v)}
                  error={errors["watermark_size"]}
                />
              </>
            ) : null}
            {draft.watermark_mode !== "none" ? (
              <>
                <NumberField
                  label={t("prnWatermarkAngle")}
                  value={draft.watermark_angle}
                  min={-90}
                  max={90}
                  onChange={(v) => set("watermark_angle", v)}
                  error={errors["watermark_angle"]}
                />
                <NumberField
                  label={t("prnWatermarkOpacity")}
                  value={draft.watermark_opacity}
                  min={0.03}
                  max={0.3}
                  step={0.01}
                  onChange={(v) => set("watermark_opacity", v)}
                  error={errors["watermark_opacity"]}
                />
              </>
            ) : null}
            <Switch
              label={t("prnStatusWatermarks")}
              checked={draft.status_watermarks}
              onChange={(e) => set("status_watermarks", e.target.checked)}
            />
            <p className="field-hint">{t("prnStatusWatermarksHint")}</p>
          </div>
        </SectionCard>

        <SectionCard title={t("prnLook")} description={t("prnLookHelp")}>
          <div className="stack">
            <ColorField
              label={t("prnAccent")}
              value={draft.accent_color}
              onChange={(v) => set("accent_color", v)}
              error={errors["accent_color"]}
            />
            <ColorField
              label={t("prnTextColor")}
              value={draft.text_color}
              onChange={(v) => set("text_color", v)}
              error={errors["text_color"]}
            />
            <SelectField
              label={t("prnFont")}
              value={draft.font_family}
              onChange={(e) => set("font_family", e.target.value)}
              options={[
                { value: "helvetica", label: t("prnFontHelvetica") },
                { value: "times", label: t("prnFontTimes") },
                { value: "courier", label: t("prnFontCourier") },
              ]}
              error={errors["font_family"]}
            />
            <SelectField
              label={t("prnFontSize")}
              value={String(draft.base_font_size)}
              onChange={(e) => set("base_font_size", Number(e.target.value))}
              options={[9, 10, 11, 12].map((size) => ({
                value: String(size),
                label: t("prnFontSizePt", { size }),
              }))}
              error={errors["base_font_size"]}
            />
            <SelectField
              label={t("prnTableStyle")}
              value={draft.table_style}
              onChange={(e) => set("table_style", e.target.value)}
              options={[
                { value: "lines", label: t("prnTableLines") },
                { value: "shaded", label: t("prnTableShaded") },
                { value: "plain", label: t("prnTablePlain") },
              ]}
              error={errors["table_style"]}
            />
          </div>
        </SectionCard>

        <SectionCard title={t("prnPaper")} description={t("prnPaperHelp")}>
          <div className="stack">
            <SelectField
              label={t("prnPaperSize")}
              value={draft.paper}
              onChange={(e) => set("paper", e.target.value)}
              options={[
                { value: "a4", label: t("prnPaperA4") },
                { value: "letter", label: t("prnPaperLetter") },
              ]}
              error={errors["paper"]}
            />
            <NumberField
              label={t("prnMargin")}
              hint={t("prnMarginHint")}
              value={draft.margin_mm}
              min={10}
              max={30}
              onChange={(v) => set("margin_mm", v)}
              error={errors["margin_mm"]}
            />
          </div>
        </SectionCard>

        <PrintDocuments
          kinds={kinds}
          kind={kind}
          onKind={setKind}
          documents={draft.documents ?? {}}
          onChange={(documents) => set("documents", documents)}
          errors={errors}
        />

        <div className="prn-actions">
          {dirty ? <span className="muted">{t("prnUnsaved")}</span> : null}
          <Button icon={RotateCcw} onClick={() => setAsking(true)}>
            {t("prnReset")}
          </Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("prnSave")}
          </Button>
        </div>
        <ConfirmDialog
          open={asking}
          title={t("prnResetTitle")}
          body={t("prnResetBody")}
          confirmLabel={t("prnReset")}
          busy={reset.isPending}
          onConfirm={() => reset.mutate()}
          onCancel={() => {
            setAsking(false);
            reset.reset();
          }}
          error={<ErrorBanner error={reset.error} />}
        />
      </form>

      <aside className="prn-preview" aria-label={t("prnPreview")}>
        <SectionCard title={t("prnPreview")} description={t("prnPreviewNote")}>
          <div className="stack">
            <div className="prn-preview-controls">
              <SelectField
                label={t("prnPreviewKind")}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                options={kinds.map((k) => ({ value: k.key, label: k.label }))}
              />
              <SelectField
                label={t("prnPreviewStatus")}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                options={STATUS_MARKS.map((mark) => ({
                  value: mark,
                  label: mark || t("prnStatusNone"),
                }))}
              />
            </div>
            {tooLong ? (
              <p role="alert" className="field-error">
                {t("prnPreviewTooLong")}
              </p>
            ) : address ? (
              <iframe
                className="prn-frame"
                title={t("prnPreviewFrame", { kind: kindLabel })}
                src={address}
                data-testid="preview-frame"
              />
            ) : (
              <Loading />
            )}
          </div>
        </SectionCard>
        <VersionList rows={versions.data ?? []} current={base.version} />
      </aside>
    </div>
  );
}

export function PrintDesignsPage() {
  const design = useQuery({
    queryKey: ["printing", "design"],
    queryFn: () => call(printingDesignGet()).then((r) => r as unknown as Design),
  });
  const kinds = useQuery({
    queryKey: ["printing", "kinds"],
    queryFn: () => call(printingKinds()).then((r) => r as unknown as KindSchema[]),
  });
  return (
    <Page title={t("prnTitle")} description={t("prnDescription")}>
      <ErrorBanner error={design.error ?? kinds.error} />
      {design.isPending || kinds.isPending ? (
        <Loading />
      ) : design.data && kinds.data ? (
        <Editor saved={design.data} kinds={kinds.data} />
      ) : null}
    </Page>
  );
}
