/** Sales settings: items, tax rates, numbering and terms, company details for the PDFs. */
import {
  salesItemsCreate,
  salesItemsDelete,
  salesItemsList,
  salesItemsUpdate,
  salesSettingsGet,
  salesSettingsUpdate,
  salesTaxRatesCreate,
  salesTaxRatesDelete,
  salesTaxRatesUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Package, Percent, Plus } from "lucide-react";
import { useState } from "react";

import { ApiError, call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
} from "../components/ui";
import { can } from "../permissions";
import {
  as,
  maySettings,
  useMoney,
  useTaxRates,
  type CatalogItem,
  type Page as PageOf,
  type SalesSettings,
  type TaxRate,
} from "../salesData";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

// --- tax rates -----------------------------------------------------------------------------------------

function TaxRates() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const rates = useTaxRates(true, true);
  const [editing, setEditing] = useState<TaxRate | "new" | null>(null);
  const [asking, setAsking] = useState<TaxRate | null>(null);
  const [form, setForm] = useState({ name: "", percent: "", is_active: true });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sales"] });
  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name, percent: form.percent, is_active: form.is_active };
      return editing && editing !== "new"
        ? call(salesTaxRatesUpdate({ path: { tax_id: editing.id }, body }))
        : call(salesTaxRatesCreate({ body }));
    },
    onSuccess: () => {
      void refresh();
      setEditing(null);
      toast(t("salSaved"));
    },
  });
  const remove = useMutation({
    mutationFn: (rate: TaxRate) => call(salesTaxRatesDelete({ path: { tax_id: rate.id } })),
    onSuccess: () => {
      void refresh();
      setAsking(null);
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  function open(rate: TaxRate | "new") {
    save.reset();
    setForm(
      rate === "new"
        ? { name: "", percent: "", is_active: true }
        : { name: rate.name, percent: String(Number(rate.percent)), is_active: rate.is_active },
    );
    setEditing(rate);
  }
  const list = rates.data ?? [];
  return (
    <SectionCard
      title={t("salTaxRates")}
      description={t("salTaxRatesHelp")}
      actions={
        <Button icon={Plus} onClick={() => open("new")}>
          {t("salAddTaxRate")}
        </Button>
      }
    >
      <ErrorBanner error={rates.error} />
      {rates.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon={Percent} title={t("salTaxRatesNone")} body={t("salTaxRatesNoneBody")} />
      ) : (
        <TableWrap label={t("salTaxRates")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("salTaxName")}</th>
                <th scope="col" className="cell-num">
                  {t("salTaxPercent")}
                </th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  <td className="cell-num">{Number(r.percent)}%</td>
                  <td>
                    <StatusPill tone={r.is_active ? "success" : "neutral"}>
                      {r.is_active ? t("salStateActive") : t("salStateInactive")}
                    </StatusPill>
                  </td>
                  <td className="sales-row-actions">
                    <Button kind="ghost" onClick={() => open(r)}>
                      {t("salEdit")}
                      <span className="sr-only"> {r.name}</span>
                    </Button>
                    {!r.in_use ? (
                      <Button kind="ghost" onClick={() => setAsking(r)}>
                        {t("salRemove")}
                        <span className="sr-only"> {r.name}</span>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={editing !== null}
        title={editing === "new" ? t("salAddTaxRate") : t("salEditTaxRate")}
        onClose={() => setEditing(null)}
      >
        <form
          className="stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <ErrorBanner error={Object.keys(errors).length ? null : save.error} />
          <TextField
            label={t("salTaxName")}
            value={form.name}
            maxLength={60}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            error={errors["name"]}
          />
          <TextField
            label={t("salTaxPercent")}
            inputMode="decimal"
            value={form.percent}
            onChange={(e) => setForm({ ...form, percent: e.target.value })}
            error={errors["percent"]}
          />
          <Checkbox
            label={t("salTaxActive")}
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
          />
          <div className="dialog-actions">
            <Button onClick={() => setEditing(null)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={asking !== null}
        title={t("salRemoveTaxTitle")}
        body={asking ? t("salRemoveTaxBody", { name: asking.name }) : undefined}
        confirmLabel={t("salRemove")}
        danger
        busy={remove.isPending}
        onConfirm={() => asking && remove.mutate(asking)}
        onCancel={() => {
          setAsking(null);
          remove.reset();
        }}
        error={<ErrorBanner error={remove.error} />}
      />
    </SectionCard>
  );
}

// --- items ---------------------------------------------------------------------------------------------

type ItemForm = {
  code: string;
  name: string;
  description: string;
  kind: "product" | "service";
  unit: string;
  unit_price: string;
  default_tax_id: string;
  is_active: boolean;
};

function Items() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const money = useMoney();
  const rates = useTaxRates(true, true);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<CatalogItem | "new" | null>(null);
  const [asking, setAsking] = useState<CatalogItem | null>(null);
  const [form, setForm] = useState<ItemForm>({
    code: "",
    name: "",
    description: "",
    kind: "service",
    unit: "",
    unit_price: "",
    default_tax_id: "",
    is_active: true,
  });
  const list = useQuery({
    queryKey: ["sales", "items", "settings", { page }],
    queryFn: () =>
      call(salesItemsList({ query: { page, page_size: PAGE_SIZE, include_inactive: true } })).then(
        (r) => as<PageOf<CatalogItem>>(r),
      ),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sales"] });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        code: form.code.trim() || undefined,
        default_tax_id: form.default_tax_id || null,
      };
      return editing && editing !== "new"
        ? call(salesItemsUpdate({ path: { item_id: editing.id }, body }))
        : call(salesItemsCreate({ body }));
    },
    onSuccess: () => {
      void refresh();
      setEditing(null);
      toast(t("salSaved"));
    },
  });
  const remove = useMutation({
    mutationFn: (item: CatalogItem) => call(salesItemsDelete({ path: { item_id: item.id } })),
    onSuccess: () => {
      void refresh();
      setAsking(null);
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  function open(item: CatalogItem | "new") {
    save.reset();
    setForm(
      item === "new"
        ? {
            code: "",
            name: "",
            description: "",
            kind: "service",
            unit: "",
            unit_price: "",
            default_tax_id: "",
            is_active: true,
          }
        : {
            code: item.code,
            name: item.name,
            description: item.description,
            kind: item.kind,
            unit: item.unit,
            unit_price: item.unit_price,
            default_tax_id: item.default_tax?.id ?? "",
            is_active: item.is_active,
          },
    );
    setEditing(item);
  }
  const rows = list.data?.results ?? [];
  return (
    <SectionCard
      title={t("salItems")}
      description={t("salItemsHelp")}
      actions={
        <Button icon={Plus} onClick={() => open("new")}>
          {t("salAddItem")}
        </Button>
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={Package} title={t("salItemsNone")} body={t("salItemsNoneBody")} />
      ) : (
        <>
          <TableWrap label={t("salItems")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("salItemName")}</th>
                  <th scope="col">{t("salCode")}</th>
                  <th scope="col">{t("salItemKind")}</th>
                  <th scope="col" className="cell-num">
                    {t("salLinePrice")}
                  </th>
                  <th scope="col">{t("salLineTax")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id}>
                    <th scope="row">{i.name}</th>
                    <td>{i.code}</td>
                    <td>{i.kind === "product" ? t("salKindProduct") : t("salKindService")}</td>
                    <td className="cell-num">
                      {money(i.unit_price)}
                      {i.unit ? <span className="fin-sub">/ {i.unit}</span> : null}
                    </td>
                    <td>{i.default_tax ? i.default_tax.name : ""}</td>
                    <td>
                      <StatusPill tone={i.is_active ? "success" : "neutral"}>
                        {i.is_active ? t("salStateActive") : t("salStateInactive")}
                      </StatusPill>
                    </td>
                    <td className="sales-row-actions">
                      <Button kind="ghost" onClick={() => open(i)}>
                        {t("salEdit")}
                        <span className="sr-only"> {i.name}</span>
                      </Button>
                      {!i.in_use ? (
                        <Button kind="ghost" onClick={() => setAsking(i)}>
                          {t("salRemove")}
                          <span className="sr-only"> {i.name}</span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={setPage} />
        </>
      )}
      <Modal
        open={editing !== null}
        title={editing === "new" ? t("salAddItem") : t("salEditItem")}
        onClose={() => setEditing(null)}
        wide
      >
        <form
          className="stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <ErrorBanner error={Object.keys(errors).length ? null : save.error} />
          <div className="form-grid">
            <TextField
              label={t("salItemName")}
              value={form.name}
              maxLength={200}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              error={errors["name"]}
            />
            <TextField
              label={t("salCode")}
              value={form.code}
              maxLength={30}
              hint={editing === "new" ? t("salItemCodeHint") : undefined}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              error={errors["code"]}
            />
            <SelectField
              label={t("salItemKind")}
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value as "product" | "service" })}
              options={[
                { value: "service", label: t("salKindService") },
                { value: "product", label: t("salKindProduct") },
              ]}
            />
            <TextField
              label={t("salLineUnit")}
              value={form.unit}
              maxLength={20}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
              error={errors["unit"]}
            />
            <TextField
              label={t("salLinePrice")}
              inputMode="decimal"
              value={form.unit_price}
              onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
              error={errors["unit_price"]}
            />
            <SelectField
              label={t("salItemDefaultTax")}
              value={form.default_tax_id}
              onChange={(e) => setForm({ ...form, default_tax_id: e.target.value })}
              options={[
                { value: "", label: t("salNoTax") },
                ...(rates.data ?? [])
                  .filter((r) => r.is_active || r.id === form.default_tax_id)
                  .map((r) => ({ value: r.id, label: `${r.name} (${Number(r.percent)}%)` })),
              ]}
              error={errors["default_tax_id"]}
            />
          </div>
          <TextArea
            label={t("salItemDescription")}
            value={form.description}
            maxLength={1000}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            error={errors["description"]}
          />
          <Checkbox
            label={t("salItemActive")}
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
          />
          <div className="dialog-actions">
            <Button onClick={() => setEditing(null)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={asking !== null}
        title={t("salRemoveItemTitle")}
        body={asking ? t("salRemoveItemBody", { name: asking.name }) : undefined}
        confirmLabel={t("salRemove")}
        danger
        busy={remove.isPending}
        onConfirm={() => asking && remove.mutate(asking)}
        onCancel={() => {
          setAsking(null);
          remove.reset();
        }}
        error={<ErrorBanner error={remove.error} />}
      />
    </SectionCard>
  );
}

// --- numbering, terms, company ------------------------------------------------------------------------

type SettingsDraft = Record<
  keyof Omit<SalesSettings, "example_quotation_number" | "example_invoice_number">,
  string
>;

function toDraft(s: SalesSettings): SettingsDraft {
  return {
    quotation_prefix: s.quotation_prefix,
    invoice_prefix: s.invoice_prefix,
    number_width: String(s.number_width),
    default_valid_days: String(s.default_valid_days),
    default_payment_terms_days: String(s.default_payment_terms_days),
    quotation_terms: s.quotation_terms,
    invoice_terms: s.invoice_terms,
    company_name: s.company_name,
    company_address: s.company_address,
    company_tax_id: s.company_tax_id,
    company_email: s.company_email,
    company_phone: s.company_phone,
    footer: s.footer,
  };
}

function DocumentSettings() {
  const settings = useQuery({
    queryKey: ["sales", "settings"],
    queryFn: () => call(salesSettingsGet()).then((r) => as<SalesSettings>(r)),
  });
  if (settings.isPending) return <Loading />;
  if (!settings.data) return <ErrorBanner error={settings.error} />;
  return <SettingsForm data={settings.data} />;
}

function SettingsForm({ data }: { data: SalesSettings }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<SettingsDraft>(() => toDraft(data));
  const save = useMutation({
    mutationFn: () => {
      const d = draft;
      return call(
        salesSettingsUpdate({
          body: {
            ...d,
            number_width: Number(d.number_width),
            default_valid_days: Number(d.default_valid_days),
            default_payment_terms_days: Number(d.default_payment_terms_days),
          },
        }),
      );
    },
    onSuccess: () => {
      // The refreshed settings (with the new example numbers) remount this form.
      void queryClient.invalidateQueries({ queryKey: ["sales", "settings"] });
      toast(t("salSaved"));
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const set = (patch: Partial<SettingsDraft>) => setDraft({ ...draft, ...patch });
  const field = (key: keyof SettingsDraft) => ({
    value: draft[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
    error: errors[key],
  });
  return (
    <form
      className="stack"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ErrorBanner error={Object.keys(errors).length ? null : save.error} />
      <SectionCard title={t("salNumbering")} description={t("salNumberingHelp")}>
        <div className="form-grid">
          <TextField
            label={t("salQuotationPrefix")}
            maxLength={10}
            {...field("quotation_prefix")}
          />
          <TextField label={t("salInvoicePrefix")} maxLength={10} {...field("invoice_prefix")} />
          <TextField label={t("salNumberWidth")} inputMode="numeric" {...field("number_width")} />
        </div>
        <p className="muted" data-testid="number-example">
          {t("salNumberExample", {
            quotation: data.example_quotation_number ?? "",
            invoice: data.example_invoice_number ?? "",
          })}
        </p>
      </SectionCard>
      <SectionCard title={t("salDefaults")}>
        <div className="form-grid">
          <TextField
            label={t("salDefaultValidDays")}
            inputMode="numeric"
            {...field("default_valid_days")}
          />
          <TextField
            label={t("salDefaultPaymentTerms")}
            inputMode="numeric"
            {...field("default_payment_terms_days")}
          />
        </div>
        <TextArea
          label={t("salQuotationTerms")}
          rows={4}
          maxLength={4000}
          {...field("quotation_terms")}
        />
        <TextArea
          label={t("salInvoiceTerms")}
          rows={4}
          maxLength={4000}
          {...field("invoice_terms")}
        />
      </SectionCard>
      <SectionCard title={t("salCompany")} description={t("salCompanyHelp")}>
        <div className="form-grid">
          <TextField
            label={t("salCompanyName")}
            maxLength={200}
            autoComplete="organization"
            {...field("company_name")}
          />
          <TextField label={t("salTaxId")} maxLength={50} {...field("company_tax_id")} />
          <TextField
            label={t("salEmail")}
            type="email"
            autoComplete="email"
            {...field("company_email")}
          />
          <TextField label={t("salPhone")} autoComplete="tel" {...field("company_phone")} />
        </div>
        <TextArea label={t("salCompanyAddress")} maxLength={500} {...field("company_address")} />
        <TextArea label={t("salFooter")} maxLength={500} {...field("footer")} />
      </SectionCard>
      <div className="form-actions">
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function SalesSettingsPage() {
  const { me } = useSession();
  const [tab, setTab] = useState("documents");
  if (!maySettings(me)) return <NotFound />;
  const tabs = [
    ...(can(me, "sales.settings.manage")
      ? [{ key: "documents", label: t("salTabDocuments"), panel: <DocumentSettings /> }]
      : []),
    ...(can(me, "sales.item.manage")
      ? [{ key: "items", label: t("salItems"), panel: <Items /> }]
      : []),
    ...(can(me, "sales.tax.manage")
      ? [{ key: "taxes", label: t("salTaxRates"), panel: <TaxRates /> }]
      : []),
  ];
  return (
    <Page title={t("salSettings")} description={t("salSettingsDescription")}>
      <Tabs label={t("salSettingsTabs")} tabs={tabs} active={tab} onChange={setTab} />
    </Page>
  );
}
