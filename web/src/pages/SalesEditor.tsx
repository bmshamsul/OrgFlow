/** The editor for a draft quotation or invoice: customer, lines with live totals, notes and terms.
 * The live totals use the same rules as the server (``computeFigures``); after saving, the
 * server's own totals are the ones shown. */
import {
  salesInvoicesCreate,
  salesInvoicesGet,
  salesInvoicesUpdate,
  salesQuotationsCreate,
  salesQuotationsGet,
  salesQuotationsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { TextArea } from "../components/LeaveBits";
import { PartyPicker } from "../components/PartyPicker";
import { Totals, figuresData } from "../components/SalesBits";
import {
  Button,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  SelectField,
  TextField,
} from "../components/ui";
import { currencyOptions, useReferenceData } from "../data";
import {
  addDays,
  as,
  centsText,
  computeFigures,
  isFigures,
  salesOn,
  useCatalog,
  useMoney,
  useParty,
  useTaxRates,
  useToday,
  type CatalogItem,
  type DocLine,
  type Invoice,
  type Party,
  type Quotation,
  type TaxRate,
} from "../salesData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

type Kind = "quotation" | "invoice";

type LineState = {
  key: string;
  itemId: string;
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountType: "percent" | "amount";
  discountValue: string;
  taxRateId: string;
  /** Kept so a tax rate that is no longer offered still shows on a line that has it. */
  taxName: string;
  taxPercent: string;
};

let counter = 0;
const nextKey = () => `line-${(counter += 1)}`;

const blankLine = (): LineState => ({
  key: nextKey(),
  itemId: "",
  description: "",
  quantity: "1",
  unit: "",
  unitPrice: "",
  discountType: "percent",
  discountValue: "",
  taxRateId: "",
  taxName: "",
  taxPercent: "0",
});

const fromSaved = (line: DocLine): LineState => ({
  key: nextKey(),
  itemId: line.item?.id ?? "",
  description: line.description,
  quantity: String(Number(line.quantity)),
  unit: line.unit,
  unitPrice: line.unit_price,
  discountType: line.discount_type,
  discountValue: Number(line.discount_value) ? line.discount_value : "",
  taxRateId: line.tax_rate_id ?? "",
  taxName: line.tax_name,
  taxPercent: line.tax_percent,
});

const percentText = (value: string) => `${Number(value)}%`;

function LineFields({
  index,
  line,
  items,
  rates,
  currency,
  figureTotal,
  errors,
  onChange,
  onRemove,
  removable,
}: {
  index: number;
  line: LineState;
  items: CatalogItem[];
  rates: TaxRate[];
  currency: string;
  figureTotal: string | null;
  errors: Record<string, string>;
  onChange: (patch: Partial<LineState>) => void;
  onRemove: () => void;
  removable: boolean;
}) {
  const money = useMoney();
  const problem = (field: string) => errors[`lines[${index}].${field}`];
  const taxOptions = [
    { value: "", label: t("salNoTax") },
    ...rates.map((r) => ({ value: r.id, label: `${r.name} (${percentText(r.percent)})` })),
    ...(line.taxRateId && !rates.some((r) => r.id === line.taxRateId)
      ? [
          {
            value: line.taxRateId,
            label: `${line.taxName} (${percentText(line.taxPercent)})`,
          },
        ]
      : []),
  ];
  function pick(itemId: string) {
    const item = items.find((i) => i.id === itemId);
    if (!item) {
      onChange({ itemId: "" });
      return;
    }
    onChange({
      itemId: item.id,
      description: item.name,
      unit: item.unit,
      unitPrice: item.unit_price,
      taxRateId: item.default_tax?.id ?? "",
      taxName: item.default_tax?.name ?? "",
      taxPercent: item.default_tax?.percent ?? "0",
    });
  }
  return (
    <fieldset className="sales-line">
      <legend>{t("salLineNumber", { number: index + 1 })}</legend>
      <div className="sales-line-grid">
        <Combobox
          label={t("salLineItem")}
          className="sales-line-item"
          options={items.map((i) => ({
            value: i.id,
            label: i.name,
            detail: `${i.code} · ${money(i.unit_price, currency)}`,
            keywords: i.code,
          }))}
          value={line.itemId}
          onChange={pick}
          clearable
          placeholder={t("salLineFreeText")}
          error={problem("item_id")}
        />
        <TextField
          label={t("salLineDescription")}
          className="sales-line-desc"
          value={line.description}
          maxLength={300}
          onChange={(e) => onChange({ description: e.target.value })}
          error={problem("description")}
        />
        <TextField
          label={t("salLineQuantity")}
          inputMode="decimal"
          value={line.quantity}
          onChange={(e) => onChange({ quantity: e.target.value })}
          error={problem("quantity")}
        />
        <TextField
          label={t("salLineUnit")}
          value={line.unit}
          maxLength={20}
          onChange={(e) => onChange({ unit: e.target.value })}
          error={problem("unit")}
        />
        <TextField
          label={t("salLinePrice")}
          inputMode="decimal"
          value={line.unitPrice}
          onChange={(e) => onChange({ unitPrice: e.target.value })}
          error={problem("unit_price")}
        />
        <SelectField
          label={t("salLineDiscountType")}
          value={line.discountType}
          onChange={(e) => onChange({ discountType: e.target.value as "percent" | "amount" })}
          options={[
            { value: "percent", label: t("salDiscountPercent") },
            { value: "amount", label: t("salDiscountAmount") },
          ]}
        />
        <TextField
          label={t("salLineDiscount")}
          inputMode="decimal"
          value={line.discountValue}
          onChange={(e) => onChange({ discountValue: e.target.value })}
          error={problem("discount_value")}
        />
        <SelectField
          label={t("salLineTax")}
          value={line.taxRateId}
          onChange={(e) => {
            const rate = rates.find((r) => r.id === e.target.value);
            onChange({
              taxRateId: e.target.value,
              taxName: rate?.name ?? line.taxName,
              taxPercent: rate?.percent ?? (e.target.value ? line.taxPercent : "0"),
            });
          }}
          options={taxOptions}
          error={problem("tax_rate_id")}
        />
        <div className="sales-line-total">
          <span className="fin-figure-label">{t("salLineTotal")}</span>
          <output
            className="fin-figure-value"
            aria-label={t("salLineTotalOf", { number: index + 1 })}
          >
            {figureTotal === null ? "—" : money(figureTotal, currency)}
          </output>
        </div>
      </div>
      {removable ? (
        <Button kind="ghost" icon={Trash2} onClick={onRemove}>
          {t("salLineRemove")}
          <span className="sr-only"> {t("salLineNumber", { number: index + 1 })}</span>
        </Button>
      ) : null}
    </fieldset>
  );
}

/** Loads what the editor needs (the saved draft, or the customer named in the link) and then
 * hands it to the form, which starts from it. */
export function DocumentEditor({ kind }: { kind: Kind }) {
  const { id } = useParams();
  const [search] = useSearchParams();
  const { me } = useSession();
  const feature = kind === "quotation" ? "quotations" : "invoices";
  const manage = kind === "quotation" ? "sales.quotation.manage" : "sales.invoice.manage";
  const allowed = salesOn(me, feature) && can(me, manage);
  const saved = useQuery({
    enabled: allowed && Boolean(id),
    queryKey: ["sales", kind, "one", id],
    queryFn: async () =>
      kind === "quotation"
        ? as<Quotation>(await call(salesQuotationsGet({ path: { quotation_id: id ?? "" } })))
        : as<Invoice>(await call(salesInvoicesGet({ path: { invoice_id: id ?? "" } }))),
  });
  const partyFromLink = search.get("party");
  const linked = useParty(partyFromLink ?? undefined, allowed && !id);
  if (!allowed) return <NotFound />;
  if (id && saved.isPending) return <Loading />;
  if (id && (saved.isError || !saved.data?.can_edit)) return <NotFound />;
  if (!id && partyFromLink && linked.isPending) return <Loading />;
  return (
    <EditorForm
      key={id ?? partyFromLink ?? "new"}
      kind={kind}
      doc={id ? (saved.data ?? null) : null}
      linked={!id ? (linked.data ?? null) : null}
    />
  );
}

function EditorForm({
  kind,
  doc,
  linked,
}: {
  kind: Kind;
  doc: Quotation | Invoice | null;
  linked: Party | null;
}) {
  const id = doc?.id;
  const { me } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const today = useToday();
  const money = useMoney();
  const reference = useReferenceData();
  const rates = useTaxRates();
  const catalog = useCatalog();
  const [partyRef, setPartyRef] = useState<{ id: string; name: string; code?: string } | null>(
    () =>
      doc
        ? { id: doc.party.id, name: doc.party.name, code: doc.party.code }
        : linked
          ? { id: linked.id, name: linked.name, code: linked.code }
          : null,
  );
  const [contactId, setContactId] = useState(
    doc ? (doc.contact?.id ?? "") : (linked?.primary_contact?.id ?? ""),
  );
  const [owner, setOwner] = useState<PersonRef | null>(null);
  const [ownerTouched, setOwnerTouched] = useState(false);
  const [currency, setCurrency] = useState(
    doc?.currency || linked?.default_currency || me?.organization?.base_currency || "",
  );
  const [issueDate, setIssueDate] = useState(doc?.issue_date ?? "");
  const [validUntil, setValidUntil] = useState(doc && "valid_until" in doc ? doc.valid_until : "");
  const [termsDays, setTermsDays] = useState(
    doc && "payment_terms_days" in doc
      ? String(doc.payment_terms_days)
      : linked && kind === "invoice"
        ? String(linked.payment_terms_days)
        : "",
  );
  const [notes, setNotes] = useState(doc?.notes ?? "");
  const [terms, setTerms] = useState(doc?.terms ?? "");
  const [discountType, setDiscountType] = useState<"percent" | "amount">(
    doc?.discount_type ?? "percent",
  );
  const [discountValue, setDiscountValue] = useState(
    doc && Number(doc.discount_value) ? doc.discount_value : "",
  );
  const [lines, setLines] = useState<LineState[]>(() => {
    const found = (doc?.lines ?? []).map(fromSaved);
    return found.length ? found : [blankLine()];
  });
  const party = useParty(partyRef?.id);

  function choose(next: Party | null) {
    setPartyRef(next ? { id: next.id, name: next.name, code: next.code } : null);
    setContactId(next?.primary_contact?.id ?? "");
    if (next) {
      if (next.default_currency) setCurrency(next.default_currency);
      if (kind === "invoice") setTermsDays(String(next.payment_terms_days));
    }
  }

  const rateList = rates.data ?? [];
  const items = (catalog.data ?? []).filter(
    (i) => i.is_active || lines.some((l) => l.itemId === i.id),
  );
  const figures = useMemo(
    () =>
      computeFigures(
        lines.map((l) => ({
          quantity: l.quantity,
          unit_price: l.unitPrice,
          discount_type: l.discountType,
          discount_value: l.discountValue,
          // The server applies the rate's percent as it is now, so the screen does too.
          tax_percent: l.taxRateId
            ? (rates.data?.find((r) => r.id === l.taxRateId)?.percent ?? l.taxPercent)
            : "0",
        })),
        discountType,
        discountValue,
      ),
    [lines, discountType, discountValue, rates.data],
  );

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        party_id: partyRef?.id ?? "",
        contact_id: contactId || null,
        ...(ownerTouched && owner ? { owner_id: owner.id } : {}),
        currency,
        notes,
        terms,
        discount_type: discountType,
        discount_value: discountValue.trim() || "0",
        lines: lines.map((l) => ({
          item_id: l.itemId || null,
          description: l.description,
          quantity: l.quantity,
          unit: l.unit,
          unit_price: l.unitPrice.trim(),
          discount_type: l.discountType,
          discount_value: l.discountValue.trim() || "0",
          tax_rate_id: l.taxRateId || null,
        })),
      };
      if (kind === "quotation") {
        const extra = {
          ...(issueDate ? { issue_date: issueDate } : {}),
          ...(validUntil ? { valid_until: validUntil } : {}),
        };
        const sent = { ...body, ...extra } as never;
        return id
          ? as<Quotation>(
              await call(salesQuotationsUpdate({ path: { quotation_id: id }, body: sent })),
            )
          : as<Quotation>(await call(salesQuotationsCreate({ body: sent })));
      }
      const sent = {
        ...body,
        ...(termsDays ? { payment_terms_days: Number(termsDays) } : {}),
      } as never;
      return id
        ? as<Invoice>(await call(salesInvoicesUpdate({ path: { invoice_id: id }, body: sent })))
        : as<Invoice>(await call(salesInvoicesCreate({ body: sent })));
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      navigate(`/sales/${kind === "quotation" ? "quotations" : "invoices"}/${saved.id}`);
    },
  });

  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const hasFieldErrors = Object.keys(errors).length > 0;
  const list = kind === "quotation" ? "/sales/quotations" : "/sales/invoices";
  const titleKey = (
    id
      ? kind === "quotation"
        ? "salEditQuotation"
        : "salEditInvoice"
      : kind === "quotation"
        ? "salNewQuotation"
        : "salNewInvoice"
  ) as MessageKey;
  const contacts = party.data?.contacts ?? [];
  const live = isFigures(figures) ? figures : null;
  const setLine = (key: string, patch: Partial<LineState>) =>
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const defaultValid = validUntil || addDays(issueDate || today, 30);

  return (
    <Page
      title={t(titleKey)}
      description={t(kind === "quotation" ? "salQuotationEditorHelp" : "salInvoiceEditorHelp")}
      back={{
        to: id ? `${list}/${id}` : list,
        label: t(kind === "quotation" ? "salNavQuotations" : "salNavInvoices"),
      }}
    >
      <form
        className="stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner error={hasFieldErrors ? null : save.error} />
        <SectionCard title={t("salCustomerSection")}>
          <div className="form-grid">
            <PartyPicker
              label={t("salCustomer")}
              role="customer"
              value={partyRef}
              onChange={choose}
              error={errors["party_id"]}
            />
            <SelectField
              label={t("salContact")}
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              options={[
                { value: "", label: t("salNoContact") },
                ...contacts.map((c) => ({ value: c.id, label: c.name })),
              ]}
              disabled={!partyRef}
              error={errors["contact_id"]}
            />
            <EmployeePicker
              label={t("salSalesperson")}
              value={
                owner ??
                (doc?.owner
                  ? { id: doc.owner.id, employee_code: doc.owner.code, full_name: doc.owner.name }
                  : null)
              }
              onChange={(person) => {
                setOwner(person);
                setOwnerTouched(true);
              }}
              hint={t("salSalespersonHint")}
              error={errors["owner_id"]}
            />
            <Combobox
              label={t("salCurrency")}
              options={currencyOptions(reference.data)}
              value={currency}
              onChange={setCurrency}
              error={errors["currency"]}
              placeholder={t("choose")}
            />
            {kind === "quotation" ? (
              <>
                <TextField
                  label={t("salIssueDate")}
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  hint={t("salDefaultToday")}
                  error={errors["issue_date"]}
                />
                <TextField
                  label={t("salValidUntil")}
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  hint={t("salDefaultValid", { date: defaultValid })}
                  error={errors["valid_until"]}
                />
              </>
            ) : (
              <TextField
                label={t("salPaymentTerms")}
                inputMode="numeric"
                value={termsDays}
                onChange={(e) => setTermsDays(e.target.value)}
                hint={t("salPaymentTermsHint")}
                error={errors["payment_terms_days"]}
              />
            )}
          </div>
        </SectionCard>

        <SectionCard title={t("salLines")}>
          {errors["lines"] ? (
            <p role="alert" className="field-error">
              {errors["lines"]}
            </p>
          ) : null}
          <div className="sales-lines">
            {lines.map((line, index) => (
              <LineFields
                key={line.key}
                index={index}
                line={line}
                items={items}
                rates={rateList}
                currency={currency}
                figureTotal={live?.lines[index] ? centsText(live.lines[index].total) : null}
                errors={errors}
                onChange={(patch) => setLine(line.key, patch)}
                onRemove={() => setLines((all) => all.filter((l) => l.key !== line.key))}
                removable={lines.length > 1}
              />
            ))}
          </div>
          <div className="sales-lines-actions">
            <Button icon={Plus} onClick={() => setLines((all) => [...all, blankLine()])}>
              {t("salAddLine")}
            </Button>
          </div>
          <div className="sales-footer">
            <div className="sales-discount">
              <SelectField
                label={t("salDocumentDiscountType")}
                value={discountType}
                onChange={(e) => setDiscountType(e.target.value as "percent" | "amount")}
                options={[
                  { value: "percent", label: t("salDiscountPercent") },
                  { value: "amount", label: t("salDiscountAmount") },
                ]}
              />
              <TextField
                label={t("salDocumentDiscount")}
                inputMode="decimal"
                value={discountValue}
                onChange={(e) => setDiscountValue(e.target.value)}
                error={errors["discount_value"]}
              />
            </div>
            <div>
              {live ? (
                <Totals data={figuresData(live)} currency={currency} label={t("salLiveTotals")} />
              ) : (
                <p className="muted">{t("salTotalsWaiting")}</p>
              )}
              {doc ? (
                <p className="muted sales-saved" data-testid="saved-total">
                  {t("salSavedTotal", { total: money(doc.total, doc.currency) })}
                </p>
              ) : null}
            </div>
          </div>
        </SectionCard>

        <SectionCard title={t("salNotesTerms")}>
          <div className="stack">
            <TextArea
              label={t("salNotes")}
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
              error={errors["notes"]}
            />
            <TextArea
              label={t("salTerms")}
              value={terms}
              maxLength={4000}
              rows={5}
              hint={t("salTermsHint")}
              onChange={(e) => setTerms(e.target.value)}
              error={errors["terms"]}
            />
          </div>
        </SectionCard>
        <div className="form-actions">
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("salSaveDraft")}
          </Button>
          <Button onClick={() => navigate(id ? `${list}/${id}` : list)}>{t("cancel")}</Button>
        </div>
      </form>
    </Page>
  );
}
