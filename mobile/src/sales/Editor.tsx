/** The editor for a draft quotation or invoice: customer, lines with live totals, notes and terms.
 * The live totals use the server's rules (``computeFigures``); after saving, the detail screen
 * shows only what the server saved. A line is edited in a sheet. */
import {
  salesInvoicesCreate,
  salesInvoicesUpdate,
  salesQuotationsCreate,
  salesQuotationsUpdate,
} from "@orgflow/api-client";
import { router, useLocalSearchParams } from "expo-router";
import { Plus, Trash2 } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { PersonPicker, type PersonRef } from "../admin/PersonPicker";
import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { currencyChoices, labelOf } from "../admin/refOptions";
import { longDay } from "../format";
import { addDays } from "../leave/common";
import { useReferenceData } from "../referenceData";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  DateField,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SegmentedControl,
  Skeleton,
  TextField,
  Txt,
} from "../ui";
import {
  loadCatalog,
  loadInvoice,
  loadParty,
  loadQuotation,
  loadTaxRates,
  scall,
  searchParties,
} from "./api";
import { LiveTotals } from "./Bits";
import {
  blankLine,
  centsText,
  computeFigures,
  isFigures,
  lineFrom,
  lineInput,
  todayInZone,
  linePayload,
  money,
  percentText,
  quantityText,
  type CatalogItem,
  type Invoice,
  type LineDraft,
  type Party,
  type Quotation,
  type TaxRate,
} from "./model";

type Kind = "quotation" | "invoice";

let lineCounter = 0;
const nextLineKey = () => `line-${(lineCounter += 1)}`;

const detailPath = (kind: Kind) =>
  kind === "quotation" ? ("/sales/quotation/[id]" as const) : ("/sales/invoice/[id]" as const);

// --- one line, in a sheet -----------------------------------------------------------------------

function LineBody({
  start,
  items,
  rates,
  currency,
  onSave,
  onRemove,
}: {
  start: LineDraft;
  items: CatalogItem[];
  rates: TaxRate[];
  currency: string;
  onSave: (line: LineDraft) => void;
  onRemove: (() => void) | null;
}) {
  const [line, setLine] = useState(start);
  const [picking, setPicking] = useState<"item" | "tax" | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (patch: Partial<LineDraft>) => setLine((l) => ({ ...l, ...patch }));
  const item = items.find((i) => i.id === line.itemId);
  const taxLabel = line.taxRateId
    ? `${line.taxName || rates.find((r) => r.id === line.taxRateId)?.name || ""} (${percentText(line.taxPercent)})`
    : t("salNoTax");

  function pickItem(id: string | null) {
    setPicking(null);
    const found = items.find((i) => i.id === id);
    if (!found) {
      set({ itemId: "" });
      return;
    }
    set({
      itemId: found.id,
      description: found.name,
      unit: found.unit,
      unitPrice: found.unit_price,
      taxRateId: found.default_tax?.id ?? "",
      taxName: found.default_tax?.name ?? "",
      taxPercent: found.default_tax?.percent ?? "0",
    });
  }

  function done() {
    const found: Record<string, string> = {};
    if (!line.description.trim()) found.description = t("salLineNeedsText");
    const figures = computeFigures([lineInput(line)], "amount", "0");
    if (!isFigures(figures)) {
      if (figures.field === "quantity") found.quantity = t("salAmountInvalid");
      else if (figures.field === "unit_price") found.unit_price = t("salAmountInvalid");
      else if (figures.field === "discount_value") found.discount_value = t("salAmountInvalid");
    }
    setErrors(found);
    if (Object.keys(found).length === 0) onSave({ ...line, description: line.description.trim() });
  }

  const own = computeFigures([lineInput(line)], "amount", "0");
  return (
    <>
      <PickerField
        label={t("salLineItem")}
        value={item?.name ?? ""}
        placeholder={t("salLineFreeText")}
        onPress={() => setPicking("item")}
        testID="line-item"
      />
      <TextField
        label={t("salLineDescription")}
        value={line.description}
        maxLength={300}
        onChangeText={(description) => set({ description })}
        error={errors.description}
        testID="line-description"
      />
      <TextField
        label={t("salLineQuantity")}
        value={line.quantity}
        keyboardType="decimal-pad"
        onChangeText={(quantity) => set({ quantity })}
        error={errors.quantity}
        testID="line-quantity"
      />
      <TextField
        label={t("salLineUnit")}
        value={line.unit}
        maxLength={20}
        onChangeText={(unit) => set({ unit })}
        testID="line-unit"
      />
      <TextField
        label={t("salLinePrice")}
        value={line.unitPrice}
        keyboardType="decimal-pad"
        onChangeText={(unitPrice) => set({ unitPrice })}
        error={errors.unit_price}
        testID="line-price"
      />
      <Txt variant="label" tone="secondary">
        {t("salLineDiscountType")}
      </Txt>
      <SegmentedControl
        segments={[
          { key: "percent", label: t("salDiscountPercent"), testID: "line-discount-percent" },
          { key: "amount", label: t("salDiscountAmount"), testID: "line-discount-amount" },
        ]}
        value={line.discountType}
        onChange={(key) => set({ discountType: key as "percent" | "amount" })}
      />
      <TextField
        label={t("salLineDiscount")}
        value={line.discountValue}
        keyboardType="decimal-pad"
        onChangeText={(discountValue) => set({ discountValue })}
        error={errors.discount_value}
        testID="line-discount"
      />
      <PickerField
        label={t("salLineTax")}
        value={taxLabel}
        onPress={() => setPicking("tax")}
        testID="line-tax"
      />
      <Txt variant="body" testID="line-figure">
        {isFigures(own)
          ? `${t("salTotal")}: ${money(centsText(own.lines[0]?.total ?? 0n), currency)}`
          : ""}
      </Txt>
      <Button label={t("salLineDone")} onPress={done} testID="line-done" />
      {onRemove ? (
        <Button
          label={t("salLineRemove")}
          kind="danger"
          icon={Trash2}
          onPress={onRemove}
          testID="line-remove"
        />
      ) : null}
      <Picker
        visible={picking === "item"}
        title={t("salLineItem")}
        options={items.map((i) => ({
          key: i.id,
          label: i.name,
          detail: `${i.code} · ${money(i.unit_price, currency)}`,
        }))}
        selected={line.itemId || null}
        clearLabel={t("salLineFreeText")}
        onClose={() => setPicking(null)}
        onSelect={pickItem}
        testID="line-item-picker"
      />
      <Picker
        visible={picking === "tax"}
        title={t("salLineTax")}
        options={[
          ...rates.map((r) => ({ key: r.id, label: `${r.name} (${percentText(r.percent)})` })),
          ...(line.taxRateId && !rates.some((r) => r.id === line.taxRateId)
            ? [
                {
                  key: line.taxRateId,
                  label: `${line.taxName} (${percentText(line.taxPercent)})`,
                },
              ]
            : []),
        ]}
        selected={line.taxRateId || null}
        clearLabel={t("salNoTax")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          const rate = rates.find((r) => r.id === key);
          set({
            taxRateId: key ?? "",
            taxName: rate?.name ?? (key ? line.taxName : ""),
            taxPercent: rate?.percent ?? (key ? line.taxPercent : "0"),
          });
        }}
        testID="line-tax-picker"
      />
    </>
  );
}

// --- the customer picker (the server searches) --------------------------------------------------

function CustomerPicker({
  value,
  onChange,
  error,
}: {
  value: { id: string; name: string } | null;
  onChange: (party: Party) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<Party[]>([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticket = useRef(0);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  function search(query: string) {
    if (timer.current) clearTimeout(timer.current);
    setSearching(true);
    timer.current = setTimeout(() => {
      const mine = ++ticket.current;
      void searchParties(query.trim(), "customer").then((result) => {
        if (mine !== ticket.current) return;
        setSearching(false);
        setFound(result.ok ? result.data.results : []);
      });
    }, 250);
  }

  return (
    <>
      <PickerField
        label={t("salCustomer")}
        value={value?.name}
        onPress={() => {
          setOpen(true);
          // Open with the first customers already listed.
          search("");
        }}
        error={error}
        testID="doc-customer"
      />
      <Picker
        visible={open}
        title={t("salCustomer")}
        options={found.map((p) => ({ key: p.id, label: p.name, detail: p.code }))}
        selected={value?.id ?? null}
        searchable
        onSearch={search}
        loading={searching}
        searchPlaceholder={t("salSearchParties")}
        emptyText={t("salPartiesNone")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          const party = found.find((p) => p.id === key);
          if (party) onChange(party);
        }}
        testID="doc-customer-picker"
      />
    </>
  );
}

// --- the form -----------------------------------------------------------------------------------

type Saved = Quotation | Invoice;

function EditorForm({
  kind,
  doc,
  linked,
}: {
  kind: Kind;
  doc: Saved | null;
  linked: Party | null;
}) {
  const { me } = useSession();
  const reference = useReferenceData();
  const rates = useLoad(() => loadTaxRates(false), "tax-rates");
  const catalog = useLoad(() => loadCatalog(false), "catalog");
  const id = doc?.id;
  const [party, setParty] = useState<{ id: string; name: string } | null>(() =>
    doc
      ? { id: doc.party.id, name: doc.party.name }
      : linked
        ? { id: linked.id, name: linked.name }
        : null,
  );
  const partyRecord = useLoad(
    () => loadParty(party?.id ?? ""),
    `party-${party?.id ?? ""}`,
    Boolean(party),
  );
  const contacts = partyRecord.data?.contacts ?? [];
  const [contactId, setContactId] = useState(
    doc ? (doc.contact?.id ?? "") : (linked?.primary_contact?.id ?? ""),
  );
  const [owner, setOwner] = useState<PersonRef | null>(
    doc?.owner
      ? { id: doc.owner.id, full_name: doc.owner.name, employee_code: doc.owner.code }
      : null,
  );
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
  const [lines, setLines] = useState<LineDraft[]>(() =>
    (doc?.lines ?? []).map((l) => lineFrom(l, nextLineKey())),
  );
  const [sheet, setSheet] = useState<{ line: LineDraft; index: number | null } | null>(null);
  const [pickCurrency, setPickCurrency] = useState(false);
  const [pickContact, setPickContact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const errors = { ...fieldErrors(failure), ...local };

  const items = (catalog.data?.results ?? []).filter(
    (i) => i.is_active || lines.some((l) => l.itemId === i.id),
  );
  const figures = useMemo(
    () =>
      computeFigures(
        lines.map((l) => lineInput(l, rates.data ?? [])),
        discountType,
        discountValue,
      ),
    [lines, discountType, discountValue, rates.data],
  );
  const live = isFigures(figures) ? figures : null;
  const currencies = currencyChoices(reference);

  function choose(next: Party) {
    setParty({ id: next.id, name: next.name });
    setContactId(next.primary_contact?.id ?? "");
    if (next.default_currency) setCurrency(next.default_currency);
    if (kind === "invoice") setTermsDays(String(next.payment_terms_days));
  }

  async function save() {
    const found: Record<string, string> = {};
    if (!party) found.party_id = t("fieldRequired");
    if (lines.length === 0) found.lines = t("salLinesNone");
    setLocal(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    const body = {
      party_id: party?.id ?? "",
      contact_id: contactId || null,
      ...(ownerTouched && owner ? { owner_id: owner.id } : {}),
      currency,
      notes,
      terms,
      discount_type: discountType,
      discount_value: discountValue.trim() || "0",
      lines: lines.map(linePayload),
      ...(kind === "quotation"
        ? {
            ...(issueDate ? { issue_date: issueDate } : {}),
            ...(validUntil ? { valid_until: validUntil } : {}),
          }
        : termsDays
          ? { payment_terms_days: Number(termsDays) }
          : {}),
    } as never;
    const result: Outcome<Saved> =
      kind === "quotation"
        ? await scall<Quotation>(
            id
              ? salesQuotationsUpdate({ path: { quotation_id: id }, body })
              : salesQuotationsCreate({ body }),
          )
        : await scall<Invoice>(
            id
              ? salesInvoicesUpdate({ path: { invoice_id: id }, body })
              : salesInvoicesCreate({ body }),
          );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    router.replace({ pathname: detailPath(kind), params: { id: result.data.id } });
  }

  const lineErrors = (index: number): string[] =>
    Object.entries(errors)
      .filter(([key]) => key.startsWith(`lines[${index}]`) || key.startsWith(`lines.${index}.`))
      .map(([, message]) => message);

  return (
    <Screen testID={`${kind}-form`}>
      <Txt variant="secondary" tone="secondary">
        {kind === "quotation" ? t("salQuotationHelp") : t("salInvoiceHelp")}
      </Txt>
      <CustomerPicker value={party} onChange={choose} error={errors.party_id} />
      <PickerField
        label={t("salContact")}
        value={contacts.find((c) => c.id === contactId)?.name ?? ""}
        placeholder={t("salNoContact")}
        disabled={!party}
        onPress={() => setPickContact(true)}
        error={errors.contact_id}
        testID="doc-contact"
      />
      <Picker
        visible={pickContact}
        title={t("salContact")}
        options={contacts.map((c) => ({ key: c.id, label: c.name, detail: c.title }))}
        selected={contactId || null}
        clearLabel={t("salNoContact")}
        onClose={() => setPickContact(false)}
        onSelect={(key) => {
          setPickContact(false);
          setContactId(key ?? "");
        }}
        testID="doc-contact-picker"
      />
      <PersonPicker
        label={t("salSalesperson")}
        value={owner}
        onChange={(person) => {
          setOwner(person);
          setOwnerTouched(true);
        }}
        helper={t("salSalespersonHint")}
        error={errors.owner_id}
        testID="doc-owner"
      />
      <PickerField
        label={t("salCurrency")}
        value={currency ? labelOf(currencies, currency) : ""}
        onPress={() => setPickCurrency(true)}
        error={errors.currency}
        testID="doc-currency"
      />
      <Picker
        visible={pickCurrency}
        title={t("salCurrency")}
        options={currencies}
        selected={currency || null}
        onClose={() => setPickCurrency(false)}
        onSelect={(key) => {
          setPickCurrency(false);
          if (key) setCurrency(key);
        }}
        testID="doc-currency-picker"
      />
      {kind === "quotation" ? (
        <>
          <DateField
            label={t("salIssueDate")}
            value={issueDate}
            onChange={setIssueDate}
            helper={t("salDefaultToday")}
            error={errors.issue_date}
            testID="doc-issue-date"
          />
          <DateField
            label={t("salValidUntil")}
            value={validUntil}
            onChange={setValidUntil}
            helper={t("salDefaultValid", {
              date:
                longDay(addDays(issueDate || todayInZone(me?.organization?.timezone), 30)) ?? "",
            })}
            error={errors.valid_until}
            testID="doc-valid-until"
          />
        </>
      ) : (
        <TextField
          label={t("salPaymentTerms")}
          value={termsDays}
          keyboardType="number-pad"
          helper={t("salPaymentTermsHint")}
          onChangeText={setTermsDays}
          error={errors.payment_terms_days}
          testID="doc-terms-days"
        />
      )}
      <SectionCard title={t("salLines")} padded={false} testID="doc-lines-editor">
        {lines.length === 0 ? (
          <View style={styles.pad}>
            <Txt variant="secondary" tone="muted" testID="doc-lines-none">
              {t("salLinesNone")}
            </Txt>
          </View>
        ) : (
          <ListGroup>
            {lines.map((line, index) => {
              const own = live?.lines[index];
              return (
                <View key={line.key}>
                  <ListRow
                    title={line.description || t("salLineUntitled")}
                    subtitle={`${quantityText(line.quantity || "0")}${line.unit ? ` ${line.unit}` : ""} × ${line.unitPrice || "0"}`}
                    trailing={
                      <Txt variant="body" testID={`doc-line-total-${index}`}>
                        {own ? money(centsText(own.total), currency) : "—"}
                      </Txt>
                    }
                    onPress={() => setSheet({ line, index })}
                    testID={`doc-line-${index}`}
                  />
                  {lineErrors(index).map((message) => (
                    <View key={message} style={styles.itemError}>
                      <ErrorText testID={`doc-line-error-${index}`}>{message}</ErrorText>
                    </View>
                  ))}
                </View>
              );
            })}
          </ListGroup>
        )}
        <View style={styles.pad}>
          {errors.lines ? <ErrorText testID="doc-lines-error">{errors.lines}</ErrorText> : null}
          <Button
            label={t("salAddLine")}
            kind="outlined"
            icon={Plus}
            onPress={() => setSheet({ line: blankLine(nextLineKey()), index: null })}
            testID="doc-add-line"
          />
        </View>
      </SectionCard>
      <Txt variant="label" tone="secondary">
        {t("salDocumentDiscountType")}
      </Txt>
      <SegmentedControl
        segments={[
          { key: "percent", label: t("salDiscountPercent"), testID: "doc-discount-percent" },
          { key: "amount", label: t("salDiscountAmount"), testID: "doc-discount-amount" },
        ]}
        value={discountType}
        onChange={(key) => setDiscountType(key as "percent" | "amount")}
      />
      <TextField
        label={t("salDocumentDiscount")}
        value={discountValue}
        keyboardType="decimal-pad"
        onChangeText={setDiscountValue}
        error={errors.discount_value}
        testID="doc-discount"
      />
      {live ? (
        <LiveTotals figures={live} currency={currency} />
      ) : (
        <Txt variant="secondary" tone="muted" testID="live-waiting">
          {t("salTotalsWaiting")}
        </Txt>
      )}
      {doc ? (
        <Txt variant="secondary" tone="muted" testID="saved-total">
          {t("salSavedTotal", { total: money(doc.total, doc.currency) })}
        </Txt>
      ) : null}
      <TextField
        label={t("salNotes")}
        value={notes}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        maxLength={2000}
        onChangeText={setNotes}
        error={errors.notes}
        testID="doc-notes"
      />
      <TextField
        label={t("salTerms")}
        value={terms}
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        maxLength={4000}
        onChangeText={setTerms}
        error={errors.terms}
        testID="doc-terms"
      />
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="doc-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSaveDraft")} busy={busy} onPress={() => void save()} testID="doc-save" />
      <FormSheet
        visible={sheet !== null}
        title={t("salLineTitle", { number: (sheet?.index ?? lines.length) + 1 })}
        onClose={() => setSheet(null)}
        testID="line-sheet"
      >
        {sheet ? (
          <LineBody
            key={sheet.line.key}
            start={sheet.line}
            items={items}
            rates={rates.data ?? []}
            currency={currency}
            onSave={(line) => {
              setLines((all) =>
                sheet.index === null
                  ? [...all, line]
                  : all.map((l, i) => (i === sheet.index ? line : l)),
              );
              setSheet(null);
            }}
            onRemove={
              sheet.index === null
                ? null
                : () => {
                    setLines((all) => all.filter((_, i) => i !== sheet.index));
                    setSheet(null);
                  }
            }
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

/** A new document (``party`` in the link starts it for that customer) or, with ``id``, a draft. */
export function DocumentEditor({ kind }: { kind: Kind }) {
  const { id, party } = useLocalSearchParams<{ id?: string; party?: string }>();
  const saved = useLoad<Saved>(
    () => (kind === "quotation" ? loadQuotation(String(id)) : loadInvoice(String(id))),
    `${kind}-${id ?? ""}`,
    Boolean(id),
  );
  const linked = useLoad(
    () => loadParty(String(party)),
    `linked-${party ?? ""}`,
    Boolean(party && !id),
  );
  const waiting = (id && saved.loading) || (party && !id && linked.loading);
  if (waiting)
    return (
      <Screen testID={`${kind}-form`}>
        <Skeleton height={200} />
      </Screen>
    );
  if (id && (!saved.data || !saved.data.can_edit))
    return (
      <Screen testID={`${kind}-form`}>
        <ErrorText>{t("salLoadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={saved.reload} />
      </Screen>
    );
  return (
    <EditorForm
      key={id ?? party ?? "new"}
      kind={kind}
      doc={id ? saved.data : null}
      linked={!id ? linked.data : null}
    />
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  itemError: { paddingHorizontal: space.lg, paddingBottom: space.sm },
});
