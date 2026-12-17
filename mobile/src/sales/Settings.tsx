/** Sales settings: numbering, defaults and company details (``sales.settings.manage``), the
 * catalogue of items (``sales.item.manage``) and tax rates (``sales.tax.manage``). Each tab shows
 * only with its own permission. */
import {
  salesItemsCreate,
  salesItemsDelete,
  salesItemsUpdate,
  salesSettingsUpdate,
  salesTaxRatesCreate,
  salesTaxRatesDelete,
  salesTaxRatesUpdate,
} from "@orgflow/api-client";
import { Package, Percent } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  Snackbar,
  StatusPill,
  SwitchRow,
  TabsBar,
  TextField,
  Txt,
} from "../ui";
import { salesAccess } from "./access";
import { loadItems, loadSettings, loadTaxRates, scall, PAGE_SIZE } from "./api";
import { FeedList, usePageFeed } from "./Bits";
import {
  isAmount,
  money,
  percentText,
  type CatalogItem,
  type SalesSettings,
  type TaxRate,
} from "./model";

// --- documents ----------------------------------------------------------------------------------

type SettingsDraft = Record<
  keyof Omit<SalesSettings, "example_quotation_number" | "example_invoice_number">,
  string
>;

const draftOfSettings = (s: SalesSettings): SettingsDraft => ({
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
});

function DocumentSettings({ flash }: { flash: (message: string) => void }) {
  const loaded = useLoad(() => loadSettings(), "settings");
  if (loaded.loading) return <Skeleton height={200} />;
  if (!loaded.data)
    return (
      <>
        <ErrorText>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
      </>
    );
  return <SettingsForm start={loaded.data} flash={flash} />;
}

function SettingsForm({
  start,
  flash,
}: {
  start: SalesSettings;
  flash: (message: string) => void;
}) {
  const [draft, setDraft] = useState(() => draftOfSettings(start));
  const [example, setExample] = useState({
    q: start.example_quotation_number ?? "",
    i: start.example_invoice_number ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const errors = fieldErrors(failure);
  const set = (key: keyof SettingsDraft) => (value: string) =>
    setDraft((d) => ({ ...d, [key]: value }));

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await scall<SalesSettings>(
      salesSettingsUpdate({
        body: {
          ...draft,
          number_width: Number(draft.number_width),
          default_valid_days: Number(draft.default_valid_days),
          default_payment_terms_days: Number(draft.default_payment_terms_days),
        } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setExample({
      q: result.data.example_quotation_number ?? "",
      i: result.data.example_invoice_number ?? "",
    });
    flash(t("salSaved"));
  }

  const text = (
    key: keyof SettingsDraft,
    label: string,
    extra: { multiline?: boolean; numeric?: boolean; max?: number } = {},
  ) => (
    <TextField
      label={label}
      value={draft[key]}
      keyboardType={extra.numeric ? "number-pad" : undefined}
      multiline={extra.multiline}
      numberOfLines={extra.multiline ? 4 : undefined}
      textAlignVertical={extra.multiline ? "top" : undefined}
      maxLength={extra.max}
      onChangeText={set(key)}
      error={errors[key]}
      testID={`settings-${key}`}
    />
  );

  return (
    <>
      <SectionCard title={t("salNumbering")} testID="settings-numbering">
        <Txt variant="secondary" tone="secondary">
          {t("salNumberingHelp")}
        </Txt>
        {text("quotation_prefix", t("salQuotationPrefix"), { max: 10 })}
        {text("invoice_prefix", t("salInvoicePrefix"), { max: 10 })}
        {text("number_width", t("salNumberWidth"), { numeric: true })}
        <Txt variant="secondary" tone="muted" testID="settings-example">
          {t("salNumberExample", { quotation: example.q, invoice: example.i })}
        </Txt>
      </SectionCard>
      <SectionCard title={t("salDefaults")}>
        {text("default_valid_days", t("salDefaultValidDays"), { numeric: true })}
        {text("default_payment_terms_days", t("salDefaultPaymentTerms"), { numeric: true })}
        {text("quotation_terms", t("salQuotationTerms"), { multiline: true, max: 4000 })}
        {text("invoice_terms", t("salInvoiceTerms"), { multiline: true, max: 4000 })}
      </SectionCard>
      <SectionCard title={t("salCompany")}>
        {text("company_name", t("salCompanyName"), { max: 200 })}
        {text("company_address", t("salCompanyAddress"), { multiline: true, max: 500 })}
        {text("company_tax_id", t("salCompanyTaxId"), { max: 60 })}
        {text("company_email", t("salEmail"), { max: 200 })}
        {text("company_phone", t("salPhone"), { max: 50 })}
        {text("footer", t("salFooter"), { max: 300 })}
      </SectionCard>
      {failure && !failure.ok && Object.keys(errors).length === 0 ? (
        <ErrorText testID="settings-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSave")} busy={busy} onPress={() => void save()} testID="settings-save" />
    </>
  );
}

// --- tax rates ----------------------------------------------------------------------------------

function TaxBody({ rate, onDone }: { rate: TaxRate | null; onDone: (message: string) => void }) {
  const [name, setName] = useState(rate?.name ?? "");
  const [percent, setPercent] = useState(rate ? String(Number(rate.percent)) : "");
  const [active, setActive] = useState(rate?.is_active ?? true);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const errors = { ...fieldErrors(failure), ...local };

  async function save() {
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = t("fieldRequired");
    if (!isAmount(percent) || Number(percent) > 100) found.percent = t("salAmountInvalid");
    setLocal(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    const body = { name: name.trim(), percent: percent.trim(), is_active: active } as never;
    const result = await scall<TaxRate>(
      rate
        ? salesTaxRatesUpdate({ path: { tax_id: rate.id }, body })
        : salesTaxRatesCreate({ body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone(t("salSaved"));
  }

  async function remove() {
    if (!rate) return;
    setBusy(true);
    const result = await scall<unknown>(salesTaxRatesDelete({ path: { tax_id: rate.id } }));
    setBusy(false);
    if (!result.ok) {
      setConfirm(false);
      setFailure(result);
      return;
    }
    onDone(t("salSaved"));
  }

  return (
    <>
      <TextField
        label={t("salTaxName")}
        value={name}
        maxLength={100}
        onChangeText={setName}
        error={errors.name}
        testID="tax-name"
      />
      <TextField
        label={t("salTaxPercent")}
        value={percent}
        keyboardType="decimal-pad"
        onChangeText={setPercent}
        error={errors.percent}
        testID="tax-percent"
      />
      <SwitchRow
        label={t("salTaxActive")}
        value={active}
        onChange={setActive}
        testID="tax-active"
      />
      {rate?.in_use ? <Notice testID="tax-in-use">{t("salTaxInUse")}</Notice> : null}
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="tax-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSave")} busy={busy} onPress={() => void save()} testID="tax-save" />
      {rate && !rate.in_use ? (
        <Button
          label={t("salDocumentRemove")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="tax-remove"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("salRemoveTaxTitle")}
        body={t("salRemoveTaxBody", { name: rate?.name ?? "" })}
        confirmLabel={t("salDocumentRemove")}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="tax-remove-confirm"
      />
    </>
  );
}

function TaxRates({ flash }: { flash: (message: string) => void }) {
  const loaded = useLoad(() => loadTaxRates(true), "taxes-all");
  const [editing, setEditing] = useState<TaxRate | "new" | null>(null);
  const rows = loaded.data ?? [];
  return (
    <>
      <Txt variant="secondary" tone="secondary">
        {t("salTaxRatesHelp")}
      </Txt>
      <Button
        label={t("salAddTaxRate")}
        kind="outlined"
        onPress={() => setEditing("new")}
        testID="tax-add"
      />
      <SectionCard padded={false}>
        {loaded.loading ? (
          <Skeleton height={80} />
        ) : rows.length === 0 ? (
          <EmptyState icon={Percent} title={t("salTaxRatesNone")} testID="taxes-empty" />
        ) : (
          <ListGroup>
            {rows.map((r) => (
              <ListRow
                key={r.id}
                icon={Percent}
                title={r.name}
                subtitle={percentText(r.percent)}
                trailing={
                  r.is_active ? undefined : <StatusPill label={t("salInactive")} tone="neutral" />
                }
                onPress={() => setEditing(r)}
                testID={`tax-${r.id}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
      <FormSheet
        visible={editing !== null}
        title={editing === "new" ? t("salAddTaxRate") : t("salEditTaxRate")}
        onClose={() => setEditing(null)}
        testID="tax-sheet"
      >
        {editing ? (
          <TaxBody
            key={editing === "new" ? "new" : editing.id}
            rate={editing === "new" ? null : editing}
            onDone={(message) => {
              setEditing(null);
              flash(message);
              loaded.reload();
            }}
          />
        ) : null}
      </FormSheet>
    </>
  );
}

// --- items --------------------------------------------------------------------------------------

function ItemBody({
  item,
  rates,
  onDone,
}: {
  item: CatalogItem | null;
  rates: TaxRate[];
  onDone: (message: string) => void;
}) {
  const [form, setForm] = useState({
    code: item?.code ?? "",
    name: item?.name ?? "",
    description: item?.description ?? "",
    kind: item?.kind ?? "product",
    unit: item?.unit ?? "",
    unit_price: item?.unit_price ?? "",
    default_tax_id: item?.default_tax?.id ?? "",
    is_active: item?.is_active ?? true,
  });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const errors = { ...fieldErrors(failure), ...local };
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const tax = rates.find((r) => r.id === form.default_tax_id) ?? null;

  async function save() {
    const found: Record<string, string> = {};
    if (!form.name.trim()) found.name = t("fieldRequired");
    if (!isAmount(form.unit_price)) found.unit_price = t("salAmountInvalid");
    setLocal(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    const body = {
      ...form,
      name: form.name.trim(),
      code: form.code.trim() || undefined,
      default_tax_id: form.default_tax_id || null,
    } as never;
    const result = await scall<CatalogItem>(
      item ? salesItemsUpdate({ path: { item_id: item.id }, body }) : salesItemsCreate({ body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone(t("salSaved"));
  }

  async function remove() {
    if (!item) return;
    setBusy(true);
    const result = await scall<unknown>(salesItemsDelete({ path: { item_id: item.id } }));
    setBusy(false);
    if (!result.ok) {
      setConfirm(false);
      setFailure(result);
      return;
    }
    onDone(t("salSaved"));
  }

  return (
    <>
      <TextField
        label={t("salItemName")}
        value={form.name}
        maxLength={200}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        testID="item-name"
      />
      <TextField
        label={t("salItemCode")}
        value={form.code}
        maxLength={20}
        autoCapitalize="characters"
        helper={item ? undefined : t("salItemCodeHint")}
        onChangeText={(code) => set({ code })}
        error={errors.code}
        testID="item-code"
      />
      <Txt variant="label" tone="secondary">
        {t("salItemKind")}
      </Txt>
      <SegmentedControl
        segments={[
          { key: "product", label: t("salKindProduct"), testID: "item-kind-product" },
          { key: "service", label: t("salKindService"), testID: "item-kind-service" },
        ]}
        value={form.kind}
        onChange={(kind) => set({ kind: kind as "product" | "service" })}
      />
      <TextField
        label={t("salItemUnit")}
        value={form.unit}
        maxLength={20}
        onChangeText={(unit) => set({ unit })}
        error={errors.unit}
        testID="item-unit"
      />
      <TextField
        label={t("salItemPrice")}
        value={form.unit_price}
        keyboardType="decimal-pad"
        onChangeText={(unit_price) => set({ unit_price })}
        error={errors.unit_price}
        testID="item-price"
      />
      <PickerField
        label={t("salItemDefaultTax")}
        value={tax ? `${tax.name} (${percentText(tax.percent)})` : t("salNoTax")}
        onPress={() => setPicking(true)}
        testID="item-tax"
      />
      <Picker
        visible={picking}
        title={t("salItemDefaultTax")}
        options={rates.map((r) => ({ key: r.id, label: `${r.name} (${percentText(r.percent)})` }))}
        selected={form.default_tax_id || null}
        clearLabel={t("salNoTax")}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          set({ default_tax_id: key ?? "" });
        }}
        testID="item-tax-picker"
      />
      <TextField
        label={t("salItemDescription")}
        value={form.description}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        maxLength={1000}
        onChangeText={(description) => set({ description })}
        error={errors.description}
        testID="item-description"
      />
      <SwitchRow
        label={t("salItemActive")}
        value={form.is_active}
        onChange={(is_active) => set({ is_active })}
        testID="item-active"
      />
      {item?.in_use ? <Notice testID="item-in-use">{t("salItemInUse")}</Notice> : null}
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="item-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSave")} busy={busy} onPress={() => void save()} testID="item-save" />
      {item && !item.in_use ? (
        <Button
          label={t("salDocumentRemove")}
          kind="danger"
          onPress={() => setConfirm(true)}
          testID="item-remove"
        />
      ) : null}
      <ConfirmDialog
        visible={confirm}
        title={t("salRemoveItemTitle")}
        body={t("salRemoveItemBody", { name: item?.name ?? "" })}
        confirmLabel={t("salDocumentRemove")}
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirm(false)}
        testID="item-remove-confirm"
      />
    </>
  );
}

function Items({ flash }: { flash: (message: string) => void }) {
  const feed = usePageFeed<CatalogItem>((page) => loadItems(page), "items", PAGE_SIZE);
  const rates = useLoad(() => loadTaxRates(false), "taxes-active");
  const [editing, setEditing] = useState<CatalogItem | "new" | null>(null);
  return (
    <>
      <Button
        label={t("salAddItem")}
        kind="outlined"
        onPress={() => setEditing("new")}
        testID="item-add"
      />
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("salItemsNone")} testID="items-list">
          {(rows) => (
            <ListGroup>
              {rows.map((i) => (
                <ListRow
                  key={i.id}
                  icon={Package}
                  title={i.name}
                  subtitle={[
                    i.code,
                    i.kind === "service" ? t("salKindService") : t("salKindProduct"),
                    money(i.unit_price, ""),
                  ].join(" · ")}
                  trailing={
                    i.is_active ? undefined : <StatusPill label={t("salInactive")} tone="neutral" />
                  }
                  onPress={() => setEditing(i)}
                  testID={`item-${i.id}`}
                />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
      <FormSheet
        visible={editing !== null}
        title={editing === "new" ? t("salAddItem") : t("salEditItem")}
        onClose={() => setEditing(null)}
        testID="item-sheet"
      >
        {editing ? (
          <ItemBody
            key={editing === "new" ? "new" : editing.id}
            item={editing === "new" ? null : editing}
            rates={rates.data ?? []}
            onDone={(message) => {
              setEditing(null);
              flash(message);
              feed.reload();
            }}
          />
        ) : null}
      </FormSheet>
    </>
  );
}

// --- the screen ---------------------------------------------------------------------------------

export function Settings() {
  const { me } = useSession();
  const access = salesAccess(me);
  const tabs = [
    ...(access.settingsDocuments
      ? [{ key: "documents", label: t("salTabDocumentSettings"), testID: "settings-tab-documents" }]
      : []),
    ...(access.items
      ? [{ key: "items", label: t("salTabItems"), testID: "settings-tab-items" }]
      : []),
    ...(access.taxes
      ? [{ key: "taxes", label: t("salTabTaxRates"), testID: "settings-tab-taxes" }]
      : []),
  ];
  const [tab, setTab] = useState(tabs[0]?.key ?? "documents");
  const [message, setMessage] = useState("");
  return (
    <Screen
      testID="sales-settings"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="settings-flash" />
      }
    >
      {tabs.length > 1 ? <TabsBar tabs={tabs} value={tab} onChange={setTab} /> : null}
      {tab === "documents" && access.settingsDocuments ? (
        <DocumentSettings flash={setMessage} />
      ) : null}
      {tab === "items" && access.items ? <Items flash={setMessage} /> : null}
      {tab === "taxes" && access.taxes ? <TaxRates flash={setMessage} /> : null}
      <View style={styles.spacer} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  spacer: { height: space.sm },
});
