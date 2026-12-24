/** Customers and vendors on the phone: the list, the form, and the profile with contacts, sales,
 * notes, documents and activity. A customer is shared (BR-82): the server decides who sees it. */
import {
  salesContactsCreate,
  salesContactsDelete,
  salesContactsUpdate,
  salesPartiesCreate,
  salesPartiesUpdate,
  salesPartyNotesCreate,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Building2, FileText, Plus, Receipt, Trash2 } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useParamSearch, useParamState } from "../paramState";
import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { countryChoices, currencyChoices, labelOf } from "../admin/refOptions";
import { relativeTime } from "../format";
import { useSession } from "../SessionContext";
import { countryName, useReferenceData } from "../referenceData";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  FilterChip,
  ListGroup,
  ListRow,
  PageHeader,
  Picker,
  PickerField,
  PhoneField,
  Screen,
  SearchField,
  SectionCard,
  Skeleton,
  Snackbar,
  SwitchRow,
  TabsBar,
  TextField,
  Txt,
} from "../ui";
import { salesAccess } from "./access";
import {
  PAGE_SIZE,
  loadActivity,
  loadInvoices,
  loadNotes,
  loadParties,
  loadParty,
  loadPartyFiles,
  loadQuotations,
  scall,
} from "./api";
import {
  EmailRow,
  FeedList,
  FilesSection,
  InvoiceStatus,
  PhoneRow,
  QuotationStatus,
  usePageFeed,
} from "./Bits";
import { OPEN_INVOICE, money, num, type Contact, type Party, type PartyNote } from "./model";

const kindText = (p: { is_customer: boolean; is_vendor: boolean }): string =>
  p.is_customer && p.is_vendor ? t("salKindBoth") : p.is_vendor ? t("salVendor") : t("salCustomer");

// --- the list -----------------------------------------------------------------------------------

export function Parties() {
  const { me } = useSession();
  const access = salesAccess(me);
  const [text, setText] = useParamSearch("q");
  const [role, setRole] = useParamState("role");
  const [state, setState] = useParamState("state", "active");
  const [pickRole, setPickRole] = useState(false);
  const [pickState, setPickState] = useState(false);
  const feed = usePageFeed<Party>(
    (page) => loadParties(page, text.trim(), role, state),
    `${text.trim()}|${role}|${state}`,
    PAGE_SIZE,
  );
  const reload = feed.reload;
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  return (
    <Screen
      testID="parties"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        access.partiesManage ? (
          <Fab
            label={t("salNewParty")}
            icon={Plus}
            onPress={() => router.push("/sales/customers/new")}
            testID="party-new"
          />
        ) : undefined
      }
    >
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("salSearchParties")}
        testID="parties-search"
      />
      <View style={styles.row}>
        <FilterChip
          label={t("salFilterKind")}
          value={role ? (role === "customer" ? t("salCustomer") : t("salVendor")) : null}
          onPress={() => setPickRole(true)}
          testID="filter-kind"
        />
        <FilterChip
          label={t("salFilterState")}
          value={
            state === "active"
              ? null
              : state === "inactive"
                ? t("salStateInactive")
                : t("salStateAll")
          }
          onPress={() => setPickState(true)}
          testID="filter-state"
        />
      </View>
      <Picker
        visible={pickRole}
        title={t("salFilterKind")}
        options={[
          { key: "customer", label: t("salCustomer") },
          { key: "vendor", label: t("salVendor") },
        ]}
        selected={role || null}
        clearLabel={t("salAllKinds")}
        onClose={() => setPickRole(false)}
        onSelect={(key) => {
          setPickRole(false);
          setRole(key ?? "");
        }}
        testID="filter-kind-picker"
      />
      <Picker
        visible={pickState}
        title={t("salFilterState")}
        options={[
          { key: "active", label: t("salStateActive") },
          { key: "inactive", label: t("salStateInactive") },
          { key: "all", label: t("salStateAll") },
        ]}
        selected={state}
        onClose={() => setPickState(false)}
        onSelect={(key) => {
          setPickState(false);
          if (key) setState(key);
        }}
        testID="filter-state-picker"
      />
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("salPartiesNone")} testID="parties-list">
          {(rows) => (
            <ListGroup>
              {rows.map((p) => (
                <ListRow
                  key={p.id}
                  icon={Building2}
                  title={p.name}
                  subtitle={[
                    p.code,
                    kindText(p),
                    p.primary_contact?.name,
                    p.is_active ? null : t("salInactive"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  onPress={() =>
                    router.push({ pathname: "/sales/customer/[id]", params: { id: p.id } })
                  }
                  testID={`party-${p.id}`}
                />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- the form -----------------------------------------------------------------------------------

type Draft = {
  name: string;
  legal_name: string;
  is_customer: boolean;
  is_vendor: boolean;
  tax_id: string;
  email: string;
  phone: string;
  website: string;
  billing_address: string;
  shipping_address: string;
  country: string;
  default_currency: string;
  payment_terms_days: string;
  notes: string;
  is_active: boolean;
};

const blank = (): Draft => ({
  name: "",
  legal_name: "",
  is_customer: true,
  is_vendor: false,
  tax_id: "",
  email: "",
  phone: "",
  website: "",
  billing_address: "",
  shipping_address: "",
  country: "",
  default_currency: "",
  payment_terms_days: "",
  notes: "",
  is_active: true,
});

const draftOf = (p: Party): Draft => ({
  name: p.name,
  legal_name: p.legal_name,
  is_customer: p.is_customer,
  is_vendor: p.is_vendor,
  tax_id: p.tax_id,
  email: p.email,
  phone: p.phone,
  website: p.website,
  billing_address: p.billing_address ?? "",
  shipping_address: p.shipping_address ?? "",
  country: p.country,
  default_currency: p.default_currency,
  payment_terms_days: String(p.payment_terms_days),
  notes: p.notes ?? "",
  is_active: p.is_active,
});

function PartyFormBody({ party }: { party: Party | null }) {
  const reference = useReferenceData();
  const [draft, setDraft] = useState<Draft>(() => (party ? draftOf(party) : blank()));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [pick, setPick] = useState<"country" | "currency" | null>(null);
  const errors = { ...fieldErrors(failure), ...local };
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const countries = countryChoices(reference);
  const currencies = currencyChoices(reference);

  async function save() {
    const found: Record<string, string> = {};
    if (!draft.name.trim()) found.name = t("fieldRequired");
    if (!draft.is_customer && !draft.is_vendor) found.is_customer = t("salKindNeeded");
    setLocal(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setFailure(null);
    const body = {
      ...draft,
      name: draft.name.trim(),
      payment_terms_days: draft.payment_terms_days ? Number(draft.payment_terms_days) : undefined,
    };
    const result = await scall<Party>(
      party
        ? salesPartiesUpdate({ path: { party_id: party.id }, body: body as never })
        : salesPartiesCreate({ body: body as never }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    router.replace({ pathname: "/sales/customer/[id]", params: { id: result.data.id } });
  }

  return (
    <Screen testID="party-form">
      <TextField
        label={t("salPartyName")}
        value={draft.name}
        maxLength={200}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        testID="party-name"
      />
      <TextField
        label={t("salLegalName")}
        value={draft.legal_name}
        maxLength={200}
        onChangeText={(legal_name) => set({ legal_name })}
        error={errors.legal_name}
        testID="party-legal-name"
      />
      <SectionCard padded={false}>
        <ListGroup>
          <SwitchRow
            label={t("salKindCustomer")}
            value={draft.is_customer}
            onChange={(is_customer) => set({ is_customer })}
            testID="party-is-customer"
          />
          <SwitchRow
            label={t("salKindVendor")}
            value={draft.is_vendor}
            onChange={(is_vendor) => set({ is_vendor })}
            testID="party-is-vendor"
          />
        </ListGroup>
      </SectionCard>
      {errors.is_customer ? (
        <ErrorText testID="party-kind-error">{errors.is_customer}</ErrorText>
      ) : null}
      <TextField
        label={t("salEmail")}
        value={draft.email}
        keyboardType="email-address"
        autoCapitalize="none"
        onChangeText={(email) => set({ email })}
        error={errors.email}
        testID="party-email"
      />
      <PhoneField
        label={t("salPhone")}
        value={draft.phone}
        onChange={(phone) => set({ phone })}
        reference={reference}
        defaultCountry={draft.country || undefined}
        error={errors.phone}
        testID="party-phone"
      />
      <TextField
        label={t("salWebsite")}
        value={draft.website}
        autoCapitalize="none"
        onChangeText={(website) => set({ website })}
        error={errors.website}
        testID="party-website"
      />
      <TextField
        label={t("salTaxId")}
        value={draft.tax_id}
        maxLength={60}
        onChangeText={(tax_id) => set({ tax_id })}
        error={errors.tax_id}
        testID="party-tax-id"
      />
      <PickerField
        label={t("salCountry")}
        value={draft.country ? countryName(reference, draft.country) : ""}
        onPress={() => setPick("country")}
        error={errors.country}
        testID="party-country"
      />
      <PickerField
        label={t("salDefaultCurrency")}
        value={draft.default_currency ? labelOf(currencies, draft.default_currency) : ""}
        onPress={() => setPick("currency")}
        error={errors.default_currency}
        testID="party-currency"
      />
      <Picker
        visible={pick === "country"}
        title={t("salCountry")}
        options={countries}
        selected={draft.country || null}
        clearLabel={t("salChoose")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          set({ country: key ?? "" });
        }}
        testID="party-country-picker"
      />
      <Picker
        visible={pick === "currency"}
        title={t("salDefaultCurrency")}
        options={currencies}
        selected={draft.default_currency || null}
        clearLabel={t("salChoose")}
        onClose={() => setPick(null)}
        onSelect={(key) => {
          setPick(null);
          set({ default_currency: key ?? "" });
        }}
        testID="party-currency-picker"
      />
      <TextField
        label={t("salPaymentTerms")}
        value={draft.payment_terms_days}
        keyboardType="number-pad"
        helper={t("salPartyTermsHint")}
        onChangeText={(payment_terms_days) => set({ payment_terms_days })}
        error={errors.payment_terms_days}
        testID="party-terms"
      />
      <TextField
        label={t("salBillingAddress")}
        value={draft.billing_address}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        onChangeText={(billing_address) => set({ billing_address })}
        error={errors.billing_address}
        testID="party-billing"
      />
      <TextField
        label={t("salShippingAddress")}
        value={draft.shipping_address}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        onChangeText={(shipping_address) => set({ shipping_address })}
        error={errors.shipping_address}
        testID="party-shipping"
      />
      <TextField
        label={t("salNotes")}
        value={draft.notes}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        onChangeText={(notes) => set({ notes })}
        error={errors.notes}
        testID="party-notes-field"
      />
      {party ? (
        <SectionCard padded={false}>
          <SwitchRow
            label={t("salPartyActive")}
            value={draft.is_active}
            onChange={(is_active) => set({ is_active })}
            testID="party-active"
          />
        </SectionCard>
      ) : null}
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="party-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSave")} busy={busy} onPress={() => void save()} testID="party-save" />
    </Screen>
  );
}

/** A new customer or vendor, or (with ``id``) one being changed. */
export function PartyForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const loaded = useLoad(() => loadParty(String(id)), String(id ?? ""), Boolean(id));
  if (id && loaded.loading)
    return (
      <Screen testID="party-form">
        <Skeleton height={200} />
      </Screen>
    );
  if (id && !loaded.data)
    return (
      <Screen testID="party-form">
        <ErrorText>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
      </Screen>
    );
  return <PartyFormBody key={id ?? "new"} party={loaded.data} />;
}

// --- the profile --------------------------------------------------------------------------------

function ContactBody({
  partyId,
  contact,
  onDone,
}: {
  partyId: string;
  contact: Contact | null;
  onDone: (message: string) => void;
}) {
  const reference = useReferenceData();
  const [form, setForm] = useState({
    name: contact?.name ?? "",
    title: contact?.title ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
    is_primary: contact?.is_primary ?? false,
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const errors = { ...fieldErrors(failure), ...local };
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    if (!form.name.trim()) {
      setLocal({ name: t("fieldRequired") });
      return;
    }
    setLocal({});
    setBusy(true);
    setFailure(null);
    const body = { ...form, name: form.name.trim() } as never;
    const result = await scall<Contact>(
      contact
        ? salesContactsUpdate({ path: { party_id: partyId, contact_id: contact.id }, body })
        : salesContactsCreate({ path: { party_id: partyId }, body }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone(t("salDone.contact"));
  }

  return (
    <>
      <TextField
        label={t("salContactName")}
        value={form.name}
        maxLength={200}
        onChangeText={(name) => set({ name })}
        error={errors.name}
        testID="contact-name"
      />
      <TextField
        label={t("salContactTitle")}
        value={form.title}
        maxLength={100}
        onChangeText={(title) => set({ title })}
        error={errors.title}
        testID="contact-title"
      />
      <TextField
        label={t("salEmail")}
        value={form.email}
        keyboardType="email-address"
        autoCapitalize="none"
        onChangeText={(email) => set({ email })}
        error={errors.email}
        testID="contact-email"
      />
      <PhoneField
        label={t("salPhone")}
        value={form.phone}
        onChange={(phone) => set({ phone })}
        reference={reference}
        error={errors.phone}
        testID="contact-phone"
      />
      <SwitchRow
        label={t("salContactPrimary")}
        value={form.is_primary}
        onChange={(is_primary) => set({ is_primary })}
        testID="contact-primary"
      />
      {failure && !failure.ok && Object.keys(fieldErrors(failure)).length === 0 ? (
        <ErrorText testID="contact-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button label={t("salSave")} busy={busy} onPress={() => void save()} testID="contact-save" />
    </>
  );
}

function Overview({
  party,
  canManage,
  reload,
  flash,
}: {
  party: Party;
  canManage: boolean;
  reload: () => void;
  flash: (message: string) => void;
}) {
  const reference = useReferenceData();
  const [editing, setEditing] = useState<Contact | "new" | null>(null);
  const [removing, setRemoving] = useState<Contact | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const contacts = party.contacts ?? [];

  async function remove() {
    if (!removing) return;
    setBusy(true);
    setError("");
    const result = await scall<unknown>(
      salesContactsDelete({ path: { party_id: party.id, contact_id: removing.id } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setRemoving(null);
    flash(t("salDone.contactRemoved"));
    reload();
  }

  return (
    <>
      <SectionCard title={t("salDetails")} padded={false} testID="party-details">
        <ListGroup>
          <ListRow title={t("salPartyName")} value={party.name} />
          {party.legal_name ? <ListRow title={t("salLegalName")} value={party.legal_name} /> : null}
          <EmailRow label={t("salEmail")} value={party.email} testID="party-email-link" />
          <PhoneRow label={t("salPhone")} value={party.phone} testID="party-phone-link" />
          {party.website ? <ListRow title={t("salWebsite")} value={party.website} /> : null}
          {party.tax_id ? <ListRow title={t("salTaxId")} value={party.tax_id} /> : null}
          {party.country ? (
            <ListRow title={t("salCountry")} value={countryName(reference, party.country)} />
          ) : null}
          {party.default_currency ? (
            <ListRow title={t("salDefaultCurrency")} value={party.default_currency} />
          ) : null}
          <ListRow
            title={t("salPaymentTerms")}
            value={String(party.payment_terms_days)}
            testID="party-terms-row"
          />
          {party.billing_address ? (
            <ListRow title={t("salBillingAddress")} value={party.billing_address} />
          ) : null}
          {party.shipping_address ? (
            <ListRow title={t("salShippingAddress")} value={party.shipping_address} />
          ) : null}
          {party.notes ? <ListRow title={t("salNotes")} value={party.notes} /> : null}
        </ListGroup>
      </SectionCard>
      <SectionCard
        title={t("salContacts")}
        padded={false}
        action={
          canManage
            ? { label: t("salAddContact"), onPress: () => setEditing("new"), testID: "contact-add" }
            : undefined
        }
        testID="party-contacts"
      >
        {contacts.length === 0 ? (
          <View style={styles.pad}>
            <Txt variant="secondary" tone="muted" testID="contacts-none">
              {t("salContactsNone")}
            </Txt>
          </View>
        ) : (
          <ListGroup>
            {contacts.map((c) => (
              <View key={c.id}>
                <ListRow
                  title={c.name}
                  subtitle={[c.title, c.is_primary ? t("salContactPrimary") : null]
                    .filter(Boolean)
                    .join(" · ")}
                  onPress={canManage ? () => setEditing(c) : undefined}
                  chevron={canManage}
                  testID={`contact-${c.id}`}
                />
                <EmailRow
                  label={t("salWriteTo")}
                  value={c.email}
                  testID={`contact-email-${c.id}`}
                />
                <PhoneRow label={t("salCall")} value={c.phone} testID={`contact-phone-${c.id}`} />
              </View>
            ))}
          </ListGroup>
        )}
      </SectionCard>
      <FormSheet
        visible={editing !== null}
        title={editing === "new" ? t("salAddContact") : t("salEditContact")}
        onClose={() => setEditing(null)}
        testID="contact-sheet"
      >
        {editing ? (
          <>
            <ContactBody
              key={editing === "new" ? "new" : editing.id}
              partyId={party.id}
              contact={editing === "new" ? null : editing}
              onDone={(message) => {
                setEditing(null);
                flash(message);
                reload();
              }}
            />
            {editing !== "new" ? (
              <Button
                label={t("salDocumentRemove")}
                kind="danger"
                icon={Trash2}
                onPress={() => {
                  setRemoving(editing);
                  setEditing(null);
                }}
                testID="contact-remove"
              />
            ) : null}
          </>
        ) : null}
      </FormSheet>
      <ConfirmDialog
        visible={removing !== null}
        title={t("salContactRemoveTitle")}
        body={t("salContactRemoveBody", { name: removing?.name ?? "" })}
        confirmLabel={t("salDocumentRemove")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
        testID="contact-remove-confirm"
      />
    </>
  );
}

/** Quotations and invoices of this customer and what they still owe (never added across
 * currencies). */
function SalesTab({ party }: { party: Party }) {
  const { me } = useSession();
  const access = salesAccess(me);
  const quotations = useLoad(
    () => loadQuotations(1, "", "", party.id, 50),
    `q-${party.id}`,
    access.quotations,
  );
  const invoices = useLoad(
    () => loadInvoices(1, "", "", party.id, 100),
    `i-${party.id}`,
    access.invoices,
  );
  const owed = new Map<string, number>();
  let overdue = 0;
  for (const i of invoices.data?.results ?? []) {
    if (!OPEN_INVOICE.has(i.status)) continue;
    owed.set(i.currency, (owed.get(i.currency) ?? 0) + num(i.balance));
    if (i.status === "overdue") overdue += 1;
  }
  return (
    <>
      {access.invoices ? (
        <SectionCard title={t("salReceivables")} padded={false} testID="party-receivables">
          <ListGroup>
            {owed.size === 0 ? (
              <ListRow title={t("salNothingOwed")} chevron={false} testID="owed-none" />
            ) : (
              [...owed.entries()].map(([currency, amount]) => (
                <ListRow
                  key={currency}
                  title={t("salOwedIn", { currency })}
                  value={money(amount.toFixed(2), currency)}
                  testID={`owed-${currency}`}
                />
              ))
            )}
            {overdue > 0 ? (
              <ListRow
                title={t("salIStatus.overdue")}
                value={String(overdue)}
                testID="owed-overdue"
              />
            ) : null}
          </ListGroup>
        </SectionCard>
      ) : null}
      {access.quotations ? (
        <SectionCard title={t("salRelatedQuotations")} padded={false} testID="party-quotations">
          {(quotations.data?.results ?? []).length === 0 ? (
            <View style={styles.pad}>
              <Txt variant="secondary" tone="muted">
                {t("salRelatedNone")}
              </Txt>
            </View>
          ) : (
            <ListGroup>
              {(quotations.data?.results ?? []).map((q) => (
                <ListRow
                  key={q.id}
                  icon={FileText}
                  title={q.number || t("salDraftNumber")}
                  subtitle={money(q.total, q.currency)}
                  trailing={<QuotationStatus status={q.status} />}
                  onPress={() =>
                    router.push({ pathname: "/sales/quotation/[id]", params: { id: q.id } })
                  }
                  testID={`related-quotation-${q.id}`}
                />
              ))}
            </ListGroup>
          )}
        </SectionCard>
      ) : null}
      {access.invoices ? (
        <SectionCard title={t("salRelatedInvoices")} padded={false} testID="party-invoices">
          {(invoices.data?.results ?? []).length === 0 ? (
            <View style={styles.pad}>
              <Txt variant="secondary" tone="muted">
                {t("salRelatedNone")}
              </Txt>
            </View>
          ) : (
            <ListGroup>
              {(invoices.data?.results ?? []).map((i) => (
                <ListRow
                  key={i.id}
                  icon={Receipt}
                  title={i.number || t("salDraftNumber")}
                  subtitle={money(i.total, i.currency)}
                  trailing={<InvoiceStatus status={i.status} daysOverdue={i.days_overdue} />}
                  onPress={() =>
                    router.push({ pathname: "/sales/invoice/[id]", params: { id: i.id } })
                  }
                  testID={`related-invoice-${i.id}`}
                />
              ))}
            </ListGroup>
          )}
        </SectionCard>
      ) : null}
    </>
  );
}

function NotesTab({
  party,
  canManage,
  flash,
}: {
  party: Party;
  canManage: boolean;
  flash: (message: string) => void;
}) {
  const feed = usePageFeed<PartyNote>((page) => loadNotes(party.id, page), party.id, PAGE_SIZE);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    const result = await scall<PartyNote>(
      salesPartyNotesCreate({ path: { party_id: party.id }, body: { body: body.trim() } }),
    );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setBody("");
    flash(t("salDone.note"));
    feed.reload();
  }

  return (
    <>
      {canManage ? (
        <SectionCard testID="note-form">
          <Txt variant="secondary" tone="secondary">
            {t("salNotesHelp")}
          </Txt>
          <TextField
            label={t("salAddNote")}
            value={body}
            multiline
            numberOfLines={3}
            textAlignVertical="top"
            maxLength={2000}
            onChangeText={setBody}
            testID="note-body"
          />
          {error ? <ErrorText testID="note-error">{error}</ErrorText> : null}
          <Button
            label={t("salSaveNote")}
            busy={busy}
            missing={!body.trim() ? t("missingNote") : null}
            onPress={() => void save()}
            testID="note-save"
          />
        </SectionCard>
      ) : null}
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("salNotesNone")} testID="notes">
          {(rows) => (
            <ListGroup>
              {rows.map((n) => (
                <ListRow
                  key={n.id}
                  title={n.body}
                  subtitle={[n.author.name, relativeTime(n.created_at)].filter(Boolean).join(" · ")}
                  chevron={false}
                  testID={`note-${n.id}`}
                />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </>
  );
}

function ActivityTab({ party }: { party: Party }) {
  const loaded = useLoad(() => loadActivity(party.id), party.id);
  const rows = loaded.data ?? [];
  if (loaded.loading) return <Skeleton height={120} />;
  if (rows.length === 0)
    return <EmptyState icon={FileText} title={t("salActivityNone")} testID="activity-none" />;
  return (
    <SectionCard padded={false} testID="party-activity">
      <ListGroup>
        {rows.map((a) => (
          <ListRow
            key={`${a.at}-${a.title}`}
            title={a.title}
            subtitle={[a.actor, relativeTime(a.at)].filter(Boolean).join(" · ")}
            chevron={false}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

function PartyFiles({
  party,
  canManage,
  flash,
}: {
  party: Party;
  canManage: boolean;
  flash: (message: string) => void;
}) {
  const files = useLoad(() => loadPartyFiles(party.id), party.id);
  return (
    <FilesSection
      kind="party"
      recordId={party.id}
      files={files.data ?? []}
      canManage={canManage}
      onChanged={(message) => {
        flash(message);
        files.reload();
      }}
    />
  );
}

export function PartyDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = salesAccess(me);
  const loaded = useLoad(() => loadParty(id), id);
  const [tab, setTab] = useState("overview");
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  const reload = loaded.reload;
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  const p = loaded.data;
  if (!p)
    return (
      <Screen testID="party">
        {loaded.failed ? (
          <>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
          </>
        ) : (
          <Skeleton height={200} />
        )}
      </Screen>
    );
  const tabs = [
    { key: "overview", label: t("salTabOverview"), testID: "party-tab-overview" },
    ...(access.quotations || access.invoices
      ? [{ key: "sales", label: t("salTabSales"), testID: "party-tab-sales" }]
      : []),
    { key: "notes", label: t("salTabNotes"), testID: "party-tab-notes" },
    { key: "documents", label: t("salTabDocuments"), testID: "party-tab-documents" },
    { key: "activity", label: t("salTabActivity"), testID: "party-tab-activity" },
  ];
  return (
    <Screen
      testID="party"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="party-flash" />}
    >
      <PageHeader icon={Building2} title={p.name} subtitle={p.code}>
        <Chip label={kindText(p)} />
        {p.is_active ? null : <Chip label={t("salInactive")} />}
      </PageHeader>
      {access.partiesManage ? (
        <Button
          label={t("salEdit")}
          kind="outlined"
          onPress={() => router.push({ pathname: "/sales/customers/edit", params: { id: p.id } })}
          testID="party-edit"
        />
      ) : null}
      {p.is_customer && p.is_active && access.quotationsManage ? (
        <Button
          label={t("salNewQuotation")}
          kind="outlined"
          onPress={() =>
            router.push({ pathname: "/sales/quotations/new", params: { party: p.id } })
          }
          testID="party-new-quotation"
        />
      ) : null}
      {p.is_customer && p.is_active && access.invoicesManage ? (
        <Button
          label={t("salNewInvoice")}
          kind="outlined"
          onPress={() => router.push({ pathname: "/sales/invoices/new", params: { party: p.id } })}
          testID="party-new-invoice"
        />
      ) : null}
      <TabsBar tabs={tabs} value={tab} onChange={setTab} />
      {tab === "overview" ? (
        <Overview
          party={p}
          canManage={access.partiesManage}
          reload={loaded.reload}
          flash={setMessage}
        />
      ) : null}
      {tab === "sales" ? <SalesTab party={p} /> : null}
      {tab === "notes" ? (
        <NotesTab party={p} canManage={access.partiesManage} flash={setMessage} />
      ) : null}
      {tab === "documents" ? (
        <PartyFiles party={p} canManage={access.partiesManage} flash={setMessage} />
      ) : null}
      {tab === "activity" ? <ActivityTab party={p} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  pad: { padding: space.lg, gap: space.md },
});
