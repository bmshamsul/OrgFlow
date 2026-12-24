import {
  payrollPaymentInstitutionsCreate,
  payrollPaymentInstitutionsDelete,
  payrollPaymentInstitutionsUpdate,
  payrollPaymentLayoutsCreate,
  payrollPaymentLayoutsDelete,
  payrollPaymentLayoutsExamples,
  payrollPaymentLayoutsPreview,
  payrollPaymentLayoutsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Copy, FileText, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  appliesLabel,
  usePaymentFileOptions,
  usePaymentInstitutions,
  usePaymentLayouts,
  type AppliesTo,
  type Institution,
  type Layout,
  type LayoutColumn,
  type LayoutSpec,
} from "../paymentData";
import { t } from "../strings";

// --- banks and wallet providers ------------------------------------------------------------------

type InstitutionForm = {
  id: string | null;
  kind: "bank" | "wallet";
  name: string;
  routing_number: string;
  is_active: boolean;
};

const blankInstitution: InstitutionForm = {
  id: null,
  kind: "bank",
  name: "",
  routing_number: "",
  is_active: true,
};

export function BanksPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = usePaymentInstitutions();
  const [form, setForm] = useState<InstitutionForm | null>(null);
  const [removing, setRemoving] = useState<Institution | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const save = useMutation({
    mutationFn: (f: InstitutionForm) => {
      const body = {
        name: f.name.trim(),
        routing_number: f.kind === "bank" ? f.routing_number.trim() : "",
        ...(f.id ? { is_active: f.is_active } : { kind: f.kind }),
      };
      return call(
        f.id
          ? payrollPaymentInstitutionsUpdate({ path: { institution_id: f.id }, body })
          : payrollPaymentInstitutionsCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(form?.id ? t("pfInstitutionSaved") : t("pfInstitutionAdded"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      call(payrollPaymentInstitutionsDelete({ path: { institution_id: id } })),
    onSuccess: () => {
      toast(t("pfInstitutionDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = list.data ?? [];
  return (
    <SectionCard
      title={t("pfBanksTitle")}
      description={t("pfBanksDescription")}
      flush
      actions={
        <Button
          kind="primary"
          icon={Plus}
          onClick={() => {
            save.reset();
            setForm(blankInstitution);
          }}
        >
          {t("pfAddInstitution")}
        </Button>
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title={t("pfNoInstitutions")}
          body={t("pfNoInstitutionsBody")}
        />
      ) : (
        <TableWrap label={t("pfBanksTitle")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("pfInstitutionName")}</th>
                <th scope="col">{t("pfInstitutionKind")}</th>
                <th scope="col">{t("pfRoutingNumber")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id}>
                  <td>{i.name}</td>
                  <td>{i.kind === "bank" ? t("pfKindBank") : t("pfKindWallet")}</td>
                  <td>{i.routing_number || "—"}</td>
                  <td>
                    <ActivePill active={i.is_active} />
                  </td>
                  <td className="cell-end">
                    <IconButton
                      icon={Pencil}
                      label={`${t("edit")} ${i.name}`}
                      onClick={() => {
                        save.reset();
                        setForm({
                          id: i.id,
                          kind: i.kind,
                          name: i.name,
                          routing_number: i.routing_number,
                          is_active: i.is_active,
                        });
                      }}
                    />
                    {!i.in_use ? (
                      <IconButton
                        icon={Trash2}
                        label={`${t("delete")} ${i.name}`}
                        onClick={() => setRemoving(i)}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={form !== null}
        title={form?.id ? t("pfEditInstitution") : t("pfAddInstitution")}
        onClose={() => setForm(null)}
      >
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <SelectField
              label={t("pfInstitutionKind")}
              value={form.kind}
              disabled={form.id !== null}
              onChange={(e) => setForm({ ...form, kind: e.target.value as "bank" | "wallet" })}
              options={[
                { value: "bank", label: t("pfKindBank") },
                { value: "wallet", label: t("pfKindWallet") },
              ]}
            />
            <TextField
              label={t("pfInstitutionName")}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={fieldError(save.error, "name")}
            />
            {form.kind === "bank" ? (
              <TextField
                label={t("pfRoutingNumber")}
                hint={t("pfRoutingHint")}
                value={form.routing_number}
                onChange={(e) => setForm({ ...form, routing_number: e.target.value })}
                error={fieldError(save.error, "routing_number")}
              />
            ) : null}
            {form.id ? (
              <Checkbox
                label={t("pfActive")}
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
            ) : null}
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={save.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("pfDeleteInstitutionTitle", { name: removing?.name ?? "" })}
        body={t("pfDeleteInstitutionBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

// --- layouts -------------------------------------------------------------------------------------

type LayoutDraft = {
  id: string | null;
  name: string;
  applies_to: AppliesTo;
  is_active: boolean;
  spec: LayoutSpec;
};

const blankColumn = (field = "amount"): LayoutColumn => ({
  field,
  label: "",
  width: "",
  align: field === "amount" ? "right" : "left",
  pad: " ",
  text: "",
});

const blankSpec = (): LayoutSpec => ({
  file_type: "csv",
  separator: ",",
  quote: "minimal",
  header_row: true,
  header_text: "",
  trailer_text: "",
  line_ending: "crlf",
  encoding: "utf-8",
  date_format: "YYYY-MM-DD",
  amount: { decimals: 2, thousands: "", decimal_mark: "." },
  debit_account: "",
  filter: { kinds: [], institution_ids: [] },
  columns: [blankColumn("employee_code"), blankColumn("amount")],
});

function draftOf(layout: Layout | null, copy = false): LayoutDraft {
  if (!layout)
    return { id: null, name: "", applies_to: "bank", is_active: true, spec: blankSpec() };
  return {
    id: copy ? null : layout.id,
    name: copy ? t("pfCopyOf", { name: layout.name }) : layout.name,
    applies_to: layout.applies_to,
    is_active: layout.is_active,
    spec: JSON.parse(JSON.stringify(layout.spec)) as LayoutSpec,
  };
}

/** What the server is sent: widths and decimals as numbers where they are given. */
function specBody(spec: LayoutSpec, appliesTo: AppliesTo): Record<string, unknown> {
  const kinds = appliesTo === "any" ? spec.filter.kinds : [];
  return {
    ...spec,
    amount: { ...spec.amount, decimals: Number(spec.amount.decimals) },
    filter: { kinds, institution_ids: spec.filter.institution_ids },
    columns: spec.columns.map((c) => ({
      field: c.field,
      label: c.label.trim(),
      width: c.width === "" || c.width === null ? null : Number(c.width),
      align: c.align,
      pad: c.pad,
      text: c.text,
    })),
  };
}

function Preview({ draft }: { draft: LayoutDraft }) {
  const body = specBody(draft.spec, draft.applies_to);
  const key = JSON.stringify([draft.applies_to, body]);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(key), 400);
    return () => window.clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: ["payroll", "payment-layout-preview", settled],
    queryFn: () => {
      const [applies, spec] = JSON.parse(settled) as [AppliesTo, Record<string, unknown>];
      return call(payrollPaymentLayoutsPreview({ body: { applies_to: applies, spec } }));
    },
    retry: false,
  });
  const lines = (preview.data?.lines ?? []) as string[];
  const problems = (preview.data?.problems ?? []) as { message: string }[];
  return (
    <div className="field">
      <span className="field-label" id="pf-preview-label">
        {t("pfPreview")}
      </span>
      <small className="field-hint">{t("pfPreviewNote")}</small>
      <ErrorBanner error={preview.error} />
      {problems.length > 0 ? <Notice>{problems[0]?.message}</Notice> : null}
      <pre className="pf-preview" aria-labelledby="pf-preview-label" data-testid="pf-preview">
        {lines.length > 0 ? lines.join("\n") : t("pfPreviewEmpty")}
      </pre>
    </div>
  );
}

function LayoutEditor({ initial, onClose }: { initial: LayoutDraft; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const options = usePaymentFileOptions();
  const institutions = usePaymentInstitutions(true, false);
  const [draft, setDraft] = useState<LayoutDraft>(initial);
  const headerId = useId();
  const trailerId = useId();
  const spec = draft.spec;
  const setSpec = (patch: Partial<LayoutSpec>) =>
    setDraft((d) => ({ ...d, spec: { ...d.spec, ...patch } }));
  const setColumn = (index: number, patch: Partial<LayoutColumn>) =>
    setSpec({ columns: spec.columns.map((c, i) => (i === index ? { ...c, ...patch } : c)) });
  const move = (index: number, by: number) => {
    const next = [...spec.columns];
    const target = index + by;
    const [item] = next.splice(index, 1);
    if (!item || target < 0 || target > next.length) return;
    next.splice(target, 0, item);
    setSpec({ columns: next });
  };
  const save = useMutation({
    mutationFn: (d: LayoutDraft) => {
      const body = {
        name: d.name.trim(),
        applies_to: d.applies_to,
        spec: specBody(d.spec, d.applies_to),
        ...(d.id ? { is_active: d.is_active } : {}),
      };
      return call(
        d.id
          ? payrollPaymentLayoutsUpdate({ path: { layout_id: d.id }, body })
          : payrollPaymentLayoutsCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(draft.id ? t("pfLayoutSaved") : t("pfLayoutAdded"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  const fixed = spec.file_type === "fixed_width";
  const fields = (options.data?.fields ?? []).filter(
    (f) =>
      draft.applies_to === "any" ||
      f.for === "both" ||
      (draft.applies_to === "bank" ? f.for === "bank" : f.for === "wallet"),
  );
  const fieldOptions = fields.map((f) => ({ value: f.code, label: f.label }));
  const wanted =
    draft.applies_to === "any"
      ? ["bank", "wallet"]
      : [draft.applies_to === "bank" ? "bank" : "wallet"];
  const chosen = new Set(spec.filter.institution_ids);
  return (
    <form
      noValidate
      className="form-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate(draft);
      }}
    >
      <ErrorBanner error={save.error} />
      <div className="form-grid">
        <TextField
          label={t("pfLayoutName")}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          error={fieldError(save.error, "name")}
        />
        <SelectField
          label={t("pfAppliesTo")}
          value={draft.applies_to}
          onChange={(e) => setDraft({ ...draft, applies_to: e.target.value as AppliesTo })}
          options={[
            { value: "bank", label: t("pfAppliesBank") },
            { value: "mobile_wallet", label: t("pfAppliesWallet") },
            { value: "any", label: t("pfAppliesAny") },
          ]}
        />
        <SelectField
          label={t("pfFileType")}
          value={spec.file_type}
          onChange={(e) => {
            const fileType = e.target.value as LayoutSpec["file_type"];
            setSpec({
              file_type: fileType,
              header_row: fileType === "fixed_width" ? false : spec.header_row,
            });
          }}
          options={[
            { value: "csv", label: t("pfTypeCsv") },
            { value: "fixed_width", label: t("pfTypeFixed") },
            { value: "text_delimited", label: t("pfTypeDelimited") },
          ]}
        />
        {!fixed ? (
          <SelectField
            label={t("pfSeparator")}
            value={spec.separator === "\t" ? "tab" : spec.separator}
            onChange={(e) => setSpec({ separator: e.target.value })}
            options={[
              { value: ",", label: t("pfSepComma") },
              { value: ";", label: t("pfSepSemicolon") },
              { value: "|", label: t("pfSepBar") },
              { value: "tab", label: t("pfSepTab") },
            ]}
          />
        ) : null}
        {spec.file_type === "csv" ? (
          <SelectField
            label={t("pfQuote")}
            value={spec.quote}
            onChange={(e) => setSpec({ quote: e.target.value as LayoutSpec["quote"] })}
            options={[
              { value: "minimal", label: t("pfQuoteMinimal") },
              { value: "all", label: t("pfQuoteAll") },
              { value: "none", label: t("pfQuoteNone") },
            ]}
          />
        ) : null}
        <SelectField
          label={t("pfLineEnding")}
          value={spec.line_ending}
          onChange={(e) => setSpec({ line_ending: e.target.value as "crlf" | "lf" })}
          options={[
            { value: "crlf", label: t("pfCrlf") },
            { value: "lf", label: t("pfLf") },
          ]}
        />
        <SelectField
          label={t("pfEncoding")}
          value={spec.encoding}
          onChange={(e) => setSpec({ encoding: e.target.value as "utf-8" | "ascii" })}
          options={[
            { value: "utf-8", label: t("pfUtf8") },
            { value: "ascii", label: t("pfAscii") },
          ]}
        />
        <SelectField
          label={t("pfDateFormat")}
          value={spec.date_format}
          onChange={(e) => setSpec({ date_format: e.target.value })}
          options={(options.data?.date_formats ?? [spec.date_format]).map((v) => ({
            value: v,
            label: v,
          }))}
        />
        <TextField
          label={t("pfDecimals")}
          inputMode="numeric"
          value={String(spec.amount.decimals)}
          onChange={(e) => setSpec({ amount: { ...spec.amount, decimals: e.target.value } })}
        />
        <SelectField
          label={t("pfThousands")}
          value={spec.amount.thousands}
          onChange={(e) => setSpec({ amount: { ...spec.amount, thousands: e.target.value } })}
          options={[
            { value: "", label: t("pfNone") },
            { value: ",", label: "," },
            { value: ".", label: "." },
            { value: " ", label: t("pfSpace") },
          ]}
        />
        <SelectField
          label={t("pfDecimalMark")}
          value={spec.amount.decimal_mark}
          onChange={(e) => setSpec({ amount: { ...spec.amount, decimal_mark: e.target.value } })}
          options={[
            { value: ".", label: "." },
            { value: ",", label: "," },
          ]}
        />
        <TextField
          label={t("pfDebitAccount")}
          hint={t("pfDebitHint")}
          value={spec.debit_account}
          onChange={(e) => setSpec({ debit_account: e.target.value })}
        />
      </div>
      {fixed ? null : (
        <Checkbox
          label={t("pfHeaderRow")}
          checked={spec.header_row}
          onChange={(e) => setSpec({ header_row: e.target.checked })}
        />
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor={headerId}>{t("pfHeaderText")}</label>
          <textarea
            id={headerId}
            rows={2}
            value={spec.header_text}
            onChange={(e) => setSpec({ header_text: e.target.value })}
          />
          <small className="field-hint">{t("pfPlaceholdersHint")}</small>
          {fieldError(save.error, "spec.header_text") ? (
            <small className="field-error">{fieldError(save.error, "spec.header_text")}</small>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor={trailerId}>{t("pfTrailerText")}</label>
          <textarea
            id={trailerId}
            rows={2}
            value={spec.trailer_text}
            onChange={(e) => setSpec({ trailer_text: e.target.value })}
          />
          {fieldError(save.error, "spec.trailer_text") ? (
            <small className="field-error">{fieldError(save.error, "spec.trailer_text")}</small>
          ) : null}
        </div>
      </div>
      {draft.applies_to === "any" ? (
        <fieldset className="field-group">
          <legend>{t("pfFilterKinds")}</legend>
          {(["bank", "mobile_wallet"] as const).map((kind) => (
            <Checkbox
              key={kind}
              label={kind === "bank" ? t("pfAppliesBank") : t("pfAppliesWallet")}
              checked={spec.filter.kinds.length === 0 || spec.filter.kinds.includes(kind)}
              onChange={(e) => {
                const current =
                  spec.filter.kinds.length === 0 ? ["bank", "mobile_wallet"] : spec.filter.kinds;
                const next = e.target.checked
                  ? [...current, kind]
                  : current.filter((k) => k !== kind);
                setSpec({ filter: { ...spec.filter, kinds: next.length ? next : current } });
              }}
            />
          ))}
        </fieldset>
      ) : null}
      <fieldset className="field-group">
        <legend>{t("pfFilterInstitutions")}</legend>
        {(institutions.data ?? [])
          .filter((i) => wanted.includes(i.kind))
          .map((i) => (
            <Checkbox
              key={i.id}
              label={i.name}
              checked={chosen.has(i.id)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.target.checked) next.add(i.id);
                else next.delete(i.id);
                setSpec({ filter: { ...spec.filter, institution_ids: [...next] } });
              }}
            />
          ))}
      </fieldset>
      <fieldset className="field-group pf-columns">
        <legend>{t("pfColumns")}</legend>
        {fieldError(save.error, "spec.columns") ? (
          <small className="field-error">{fieldError(save.error, "spec.columns")}</small>
        ) : null}
        {spec.columns.map((column, index) => {
          const n = index + 1;
          const needsText = column.field === "reference" || column.field === "constant";
          return (
            <div className="pf-column" key={index} role="group" aria-label={t("pfColumnN", { n })}>
              <SelectField
                label={t("pfColumnField")}
                value={column.field}
                onChange={(e) =>
                  setColumn(index, {
                    field: e.target.value,
                    align: e.target.value === "amount" ? "right" : column.align,
                  })
                }
                options={fieldOptions}
                error={fieldError(save.error, `spec.columns[${index}].field`)}
              />
              <TextField
                label={t("pfColumnLabel")}
                value={column.label}
                onChange={(e) => setColumn(index, { label: e.target.value })}
              />
              {fixed ? (
                <>
                  <TextField
                    label={t("pfColumnWidth")}
                    inputMode="numeric"
                    value={column.width === null ? "" : String(column.width)}
                    onChange={(e) => setColumn(index, { width: e.target.value })}
                    error={fieldError(save.error, `spec.columns[${index}].width`)}
                  />
                  <SelectField
                    label={t("pfColumnAlign")}
                    value={column.align}
                    onChange={(e) =>
                      setColumn(index, { align: e.target.value as "left" | "right" })
                    }
                    options={[
                      { value: "left", label: t("pfAlignLeft") },
                      { value: "right", label: t("pfAlignRight") },
                    ]}
                  />
                  <SelectField
                    label={t("pfColumnPad")}
                    value={column.pad}
                    onChange={(e) => setColumn(index, { pad: e.target.value as " " | "0" })}
                    options={[
                      { value: " ", label: t("pfSpace") },
                      { value: "0", label: "0" },
                    ]}
                  />
                </>
              ) : null}
              {needsText ? (
                <TextField
                  label={t("pfColumnText")}
                  hint={t("pfColumnTextHint")}
                  value={column.text}
                  onChange={(e) => setColumn(index, { text: e.target.value })}
                  error={fieldError(save.error, `spec.columns[${index}].text`)}
                />
              ) : null}
              <div className="pf-column-actions">
                <IconButton
                  icon={ArrowUp}
                  label={t("pfMoveUp", { n })}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                />
                <IconButton
                  icon={ArrowDown}
                  label={t("pfMoveDown", { n })}
                  disabled={index === spec.columns.length - 1}
                  onClick={() => move(index, 1)}
                />
                <IconButton
                  icon={Trash2}
                  label={t("pfRemoveColumn", { n })}
                  disabled={spec.columns.length === 1}
                  onClick={() => setSpec({ columns: spec.columns.filter((_, i) => i !== index) })}
                />
              </div>
            </div>
          );
        })}
        <div>
          <Button
            icon={Plus}
            disabled={spec.columns.length >= (options.data?.max_columns ?? 30)}
            onClick={() =>
              setSpec({
                columns: [...spec.columns, blankColumn(fieldOptions[0]?.value ?? "amount")],
              })
            }
          >
            {t("pfAddColumn")}
          </Button>
        </div>
      </fieldset>
      <Preview draft={draft} />
      {draft.id ? (
        <Checkbox
          label={t("pfActive")}
          checked={draft.is_active}
          onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })}
        />
      ) : null}
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function LayoutsPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = usePaymentLayouts();
  const [editing, setEditing] = useState<LayoutDraft | null>(null);
  const [removing, setRemoving] = useState<Layout | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const examples = useMutation({
    mutationFn: () => call(payrollPaymentLayoutsExamples()),
    onSuccess: (result) => {
      toast(t("pfExamplesAdded", { n: result.added }));
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(payrollPaymentLayoutsDelete({ path: { layout_id: id } })),
    onSuccess: () => {
      toast(t("pfLayoutDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = list.data ?? [];
  return (
    <SectionCard
      title={t("pfLayoutsTitle")}
      description={t("pfLayoutsDescription")}
      flush
      actions={
        <>
          <Button busy={examples.isPending} onClick={() => examples.mutate()}>
            {t("pfAddExamples")}
          </Button>
          <Button kind="primary" icon={Plus} onClick={() => setEditing(draftOf(null))}>
            {t("pfAddLayout")}
          </Button>
        </>
      }
    >
      <ErrorBanner error={list.error ?? examples.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title={t("pfNoLayouts")} body={t("pfNoLayoutsBody")} />
      ) : (
        <TableWrap label={t("pfLayoutsTitle")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("pfAppliesTo")}</th>
                <th scope="col">{t("pfFileType")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((layout) => (
                <tr key={layout.id}>
                  <td>
                    {layout.name}
                    {layout.is_example ? (
                      <small className="muted"> {t("pfExampleNote")}</small>
                    ) : null}
                  </td>
                  <td>{appliesLabel(layout.applies_to)}</td>
                  <td>
                    {layout.spec.file_type === "csv"
                      ? t("pfTypeCsv")
                      : layout.spec.file_type === "fixed_width"
                        ? t("pfTypeFixed")
                        : t("pfTypeDelimited")}
                  </td>
                  <td>
                    <ActivePill active={layout.is_active} />
                  </td>
                  <td className="cell-end">
                    <IconButton
                      icon={Pencil}
                      label={`${t("edit")} ${layout.name}`}
                      onClick={() => setEditing(draftOf(layout))}
                    />
                    <IconButton
                      icon={Copy}
                      label={`${t("pfCopyLayout")} ${layout.name}`}
                      onClick={() => setEditing(draftOf(layout, true))}
                    />
                    <IconButton
                      icon={Trash2}
                      label={`${t("delete")} ${layout.name}`}
                      onClick={() => setRemoving(layout)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={editing !== null}
        wide
        title={editing?.id ? t("pfEditLayout") : t("pfNewLayout")}
        onClose={() => setEditing(null)}
      >
        {editing ? <LayoutEditor initial={editing} onClose={() => setEditing(null)} /> : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("pfDeleteLayoutTitle", { name: removing?.name ?? "" })}
        body={t("pfDeleteLayoutBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}
