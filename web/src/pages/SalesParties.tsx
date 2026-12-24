import { useQueryPage, useQuerySearch } from "../queryState";
import {
  salesContactsCreate,
  salesContactsDelete,
  salesContactsUpdate,
  salesInvoicesList,
  salesPartiesCreate,
  salesPartiesList,
  salesPartiesUpdate,
  salesPartyDocumentsList,
  salesPartyActivity,
  salesPartyNotesCreate,
  salesPartyNotesList,
  salesQuotationsList,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { TextArea } from "../components/LeaveBits";
import { PhoneField } from "../components/PhoneField";
import {
  DocumentsPanel,
  Figure,
  InvoiceStatus,
  PartyRoles,
  QuotationStatus,
  dateText,
} from "../components/SalesBits";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  StatusPill,
  TableWrap,
  TextField,
} from "../components/ui";
import { countryOptions, currencyOptions, useReferenceData } from "../data";
import { formatDateTime } from "../format";
import { can } from "../permissions";
import {
  as,
  mayInvoices,
  mayParties,
  mayQuotations,
  useDebounced,
  useMoney,
  useParty,
  type Activity,
  type Contact,
  type DocumentFile,
  type Invoice,
  type Page as PageOf,
  type Party,
  type PartyNote,
  type Quotation,
} from "../salesData";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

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

const blank = (role: string): Draft => ({
  name: "",
  legal_name: "",
  is_customer: role !== "vendor",
  is_vendor: role === "vendor",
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

function PartyForm({
  open,
  party,
  initialRole,
  onClose,
  onSaved,
}: {
  open: boolean;
  party: Party | null;
  initialRole: string;
  onClose: () => void;
  onSaved: (saved: Party) => void;
}) {
  const reference = useReferenceData();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => (party ? draftOf(party) : blank(initialRole)));
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...draft,
        payment_terms_days: draft.payment_terms_days ? Number(draft.payment_terms_days) : undefined,
      };
      return as<Party>(
        party
          ? await call(salesPartiesUpdate({ path: { party_id: party.id }, body }))
          : await call(salesPartiesCreate({ body })),
      );
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      onSaved(saved);
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const hasFieldErrors = Object.keys(errors).length > 0;
  return (
    <Modal open={open} title={party ? t("salEditParty") : t("salNewParty")} onClose={onClose} wide>
      <form
        className="stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <ErrorBanner error={hasFieldErrors ? null : save.error} />
        <div className="form-grid">
          <TextField
            label={t("salPartyName")}
            value={draft.name}
            maxLength={200}
            onChange={(e) => set({ name: e.target.value })}
            error={errors["name"]}
          />
          <TextField
            label={t("salLegalName")}
            value={draft.legal_name}
            maxLength={200}
            onChange={(e) => set({ legal_name: e.target.value })}
            error={errors["legal_name"]}
          />
          <fieldset className="sales-roles-field">
            <legend>{t("salPartyRoles")}</legend>
            <Checkbox
              label={t("salCustomer")}
              checked={draft.is_customer}
              onChange={(e) => set({ is_customer: e.target.checked })}
            />
            <Checkbox
              label={t("salVendor")}
              checked={draft.is_vendor}
              onChange={(e) => set({ is_vendor: e.target.checked })}
            />
            {errors["is_customer"] ? (
              <small className="field-error">{errors["is_customer"]}</small>
            ) : null}
          </fieldset>
          <TextField
            label={t("salTaxId")}
            value={draft.tax_id}
            maxLength={50}
            onChange={(e) => set({ tax_id: e.target.value })}
            error={errors["tax_id"]}
          />
          <TextField
            label={t("salEmail")}
            type="email"
            value={draft.email}
            maxLength={254}
            onChange={(e) => set({ email: e.target.value })}
            error={errors["email"]}
          />
          <PhoneField
            label={t("salPhone")}
            value={draft.phone}
            onChange={(phone) => set({ phone })}
            defaultCountry={draft.country || undefined}
            error={errors["phone"]}
          />
          <TextField
            label={t("salWebsite")}
            value={draft.website}
            maxLength={200}
            onChange={(e) => set({ website: e.target.value })}
            error={errors["website"]}
          />
          <Combobox
            label={t("salCountry")}
            options={countryOptions(reference.data)}
            value={draft.country}
            onChange={(country) => set({ country })}
            clearable
            placeholder={t("choose")}
            error={errors["country"]}
          />
          <Combobox
            label={t("salDefaultCurrency")}
            options={currencyOptions(reference.data)}
            value={draft.default_currency}
            onChange={(default_currency) => set({ default_currency })}
            clearable
            placeholder={t("choose")}
            error={errors["default_currency"]}
          />
          <TextField
            label={t("salPaymentTerms")}
            inputMode="numeric"
            value={draft.payment_terms_days}
            onChange={(e) => set({ payment_terms_days: e.target.value })}
            hint={t("salPaymentTermsPartyHint")}
            error={errors["payment_terms_days"]}
          />
        </div>
        <TextArea
          label={t("salBillingAddress")}
          value={draft.billing_address}
          maxLength={500}
          onChange={(e) => set({ billing_address: e.target.value })}
          error={errors["billing_address"]}
        />
        <TextArea
          label={t("salShippingAddress")}
          value={draft.shipping_address}
          maxLength={500}
          onChange={(e) => set({ shipping_address: e.target.value })}
          error={errors["shipping_address"]}
        />
        <TextArea
          label={t("salNotes")}
          value={draft.notes}
          maxLength={2000}
          onChange={(e) => set({ notes: e.target.value })}
          error={errors["notes"]}
        />
        {party ? (
          <Checkbox
            label={t("salPartyActive")}
            checked={draft.is_active}
            onChange={(e) => set({ is_active: e.target.checked })}
          />
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Customers and vendors: search, role filter, and the way in to a record. */
export function PartiesPage() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useQuerySearch("q");
  const [role, setRole] = useState("");
  const [state, setState] = useState("active");
  const [page, setPage] = useQueryPage();
  const [creating, setCreating] = useState(false);
  const search = useDebounced(q);
  const allowed = mayParties(me);
  const list = useQuery({
    enabled: allowed,
    queryKey: ["sales", "parties", "list", { search, role, state, page }],
    queryFn: () =>
      call(
        salesPartiesList({
          query: {
            page,
            page_size: PAGE_SIZE,
            q: search || undefined,
            role: role || undefined,
            active: state === "all" ? undefined : state === "active",
          },
        }),
      ).then((r) => as<PageOf<Party>>(r)),
    retry: false,
  });
  if (!allowed) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("salParties")}
      description={t("salPartiesDescription")}
      actions={
        can(me, "sales.party.manage") ? (
          <Button kind="primary" icon={Plus} onClick={() => setCreating(true)}>
            {t("salNewParty")}
          </Button>
        ) : undefined
      }
    >
      <SectionCard flush>
        <div className="toolbar" role="search">
          <SearchField
            label={t("search")}
            placeholder={t("salSearchParties")}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <FilterSelect
            label={t("salFilterRole")}
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("salAllRoles") },
              { value: "customer", label: t("salCustomers") },
              { value: "vendor", label: t("salVendors") },
            ]}
          />
          <FilterSelect
            label={t("salFilterState")}
            value={state}
            onChange={(e) => {
              setState(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "active", label: t("salStateActive") },
              { value: "inactive", label: t("salStateInactive") },
              { value: "all", label: t("salStateAll") },
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Building2} title={t("salPartiesNone")} body={t("salPartiesNoneBody")} />
        ) : (
          <>
            <TableWrap label={t("salParties")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salPartyName")}</th>
                    <th scope="col">{t("salCode")}</th>
                    <th scope="col">{t("salPartyRoles")}</th>
                    <th scope="col">{t("salPrimaryContact")}</th>
                    <th scope="col">{t("salPhone")}</th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">
                        <Link to={`/sales/customers/${p.id}`}>{p.name}</Link>
                      </th>
                      <td>{p.code}</td>
                      <td>
                        <PartyRoles party={p} />
                      </td>
                      <td>{p.primary_contact?.name}</td>
                      <td>{p.phone || p.primary_contact?.phone}</td>
                      <td>
                        <StatusPill tone={p.is_active ? "success" : "neutral"}>
                          {p.is_active ? t("salStateActive") : t("salStateInactive")}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      {creating ? (
        <PartyForm
          open
          party={null}
          initialRole={role}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            setCreating(false);
            navigate(`/sales/customers/${saved.id}`);
          }}
        />
      ) : null}
    </Page>
  );
}

// --- one customer or vendor --------------------------------------------------------------------------

function ContactsPanel({ party, canManage }: { party: Party; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Contact | "new" | null>(null);
  const [form, setForm] = useState({
    name: "",
    title: "",
    email: "",
    phone: "",
    is_primary: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["sales"] });
  const save = useMutation({
    mutationFn: () =>
      editing && editing !== "new"
        ? call(
            salesContactsUpdate({
              path: { party_id: party.id, contact_id: editing.id },
              body: form,
            }),
          )
        : call(salesContactsCreate({ path: { party_id: party.id }, body: form })),
    onSuccess: () => {
      void refresh();
      setEditing(null);
    },
  });
  const [removing, setRemoving] = useState<Contact | null>(null);
  const remove = useMutation({
    mutationFn: (contact: Contact) =>
      call(salesContactsDelete({ path: { party_id: party.id, contact_id: contact.id } })),
    onSuccess: () => {
      setRemoving(null);
      void refresh();
    },
  });
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const contacts = party.contacts ?? [];
  function open(contact: Contact | "new") {
    save.reset();
    setForm(
      contact === "new"
        ? { name: "", title: "", email: "", phone: "", is_primary: contacts.length === 0 }
        : {
            name: contact.name,
            title: contact.title,
            email: contact.email,
            phone: contact.phone,
            is_primary: contact.is_primary,
          },
    );
    setEditing(contact);
  }
  return (
    <SectionCard
      title={t("salContacts")}
      actions={
        canManage ? (
          <Button icon={Plus} onClick={() => open("new")}>
            {t("salAddContact")}
          </Button>
        ) : undefined
      }
    >
      <ErrorBanner error={remove.error} />
      {contacts.length === 0 ? (
        <p className="muted">{t("salContactsNone")}</p>
      ) : (
        <ul className="list sales-contacts">
          {contacts.map((c) => (
            <li key={c.id}>
              <div>
                <strong>{c.name}</strong>
                {c.is_primary ? <StatusPill tone="neutral">{t("salPrimary")}</StatusPill> : null}
                <span className="fin-sub">
                  {[c.title, c.email, c.phone].filter(Boolean).join(" · ")}
                </span>
              </div>
              {canManage ? (
                <div className="sales-row-actions">
                  <Button kind="ghost" onClick={() => open(c)}>
                    {t("salEdit")}
                    <span className="sr-only"> {c.name}</span>
                  </Button>
                  <Button kind="ghost" icon={Trash2} onClick={() => setRemoving(c)}>
                    {t("salRemove")}
                    <span className="sr-only"> {c.name}</span>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t("cfmRemoveContactTitle", { name: removing?.name ?? "" })}
        body={t("cfmRemoveContactBody")}
        confirmLabel={t("salRemove")}
        danger
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => {
          remove.reset();
          setRemoving(null);
        }}
      />
      <Modal
        open={editing !== null}
        title={editing === "new" ? t("salAddContact") : t("salEditContact")}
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
            label={t("salContactName")}
            value={form.name}
            maxLength={150}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            error={errors["name"]}
          />
          <TextField
            label={t("salContactTitle")}
            value={form.title}
            maxLength={150}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            error={errors["title"]}
          />
          <TextField
            label={t("salEmail")}
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            error={errors["email"]}
          />
          <PhoneField
            label={t("salPhone")}
            value={form.phone}
            onChange={(phone) => setForm({ ...form, phone })}
            defaultCountry={party.country || undefined}
            error={errors["phone"]}
          />
          <Checkbox
            label={t("salPrimaryContact")}
            checked={form.is_primary}
            onChange={(e) => setForm({ ...form, is_primary: e.target.checked })}
          />
          <div className="dialog-actions">
            <Button onClick={() => setEditing(null)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </Modal>
    </SectionCard>
  );
}

function NotesPanel({ party, canManage }: { party: Party; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const notes = useQuery({
    queryKey: ["sales", "parties", "notes", party.id],
    queryFn: () =>
      call(salesPartyNotesList({ path: { party_id: party.id }, query: { page_size: 50 } })).then(
        (r) => as<PageOf<PartyNote>>(r).results,
      ),
  });
  const add = useMutation({
    mutationFn: () => call(salesPartyNotesCreate({ path: { party_id: party.id }, body: { body } })),
    onSuccess: () => {
      setBody("");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
    },
  });
  const error = add.error instanceof ApiError ? add.error.fieldErrors()["body"] : undefined;
  return (
    <SectionCard title={t("salNotesLog")} description={t("salNotesLogHelp")}>
      {canManage ? (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <ErrorBanner error={error ? null : add.error} />
          <TextArea
            label={t("salAddNote")}
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
            error={error}
          />
          <div>
            <Button kind="primary" type="submit" busy={add.isPending} disabled={!body.trim()}>
              {t("salSaveNote")}
            </Button>
          </div>
        </form>
      ) : null}
      {notes.isPending ? (
        <Loading />
      ) : (notes.data ?? []).length === 0 ? (
        <p className="muted">{t("salNotesNone")}</p>
      ) : (
        <ul className="list sales-notes">
          {notes.data?.map((n) => (
            <li key={n.id}>
              <p className="sales-text">{n.body}</p>
              <span className="fin-sub">
                {n.author.name} · {formatDateTime(n.created_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function ActivityPanel({ party }: { party: Party }) {
  const feed = useQuery({
    queryKey: ["sales", "parties", "activity", party.id],
    queryFn: () =>
      call(salesPartyActivity({ path: { party_id: party.id } })).then((r) => as<Activity[]>(r)),
  });
  const rows = feed.data ?? [];
  return (
    <SectionCard title={t("salActivity")}>
      <ErrorBanner error={feed.error} />
      {feed.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="muted">{t("salActivityNone")}</p>
      ) : (
        <ol className="timeline" aria-label={t("salActivity")}>
          {rows.map((row, i) => (
            <li key={`${row.at}-${i}`}>
              <strong>{row.title}</strong>
              {row.actor ? <span>{row.actor}</span> : null}
              <time dateTime={row.at}>{formatDateTime(row.at)}</time>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}

function PartyFiles({ party, canManage }: { party: Party; canManage: boolean }) {
  const files = useQuery({
    queryKey: ["sales", "parties", "files", party.id],
    queryFn: () =>
      call(salesPartyDocumentsList({ path: { party_id: party.id } })).then((r) =>
        as<DocumentFile[]>(r),
      ),
  });
  return (
    <SectionCard title={t("salDocuments")}>
      <ErrorBanner error={files.error} />
      {files.isPending ? (
        <Loading />
      ) : (
        <DocumentsPanel
          kind="party"
          recordId={party.id}
          files={files.data ?? []}
          canManage={canManage}
          invalidate={["sales", "parties", "files", party.id]}
        />
      )}
    </SectionCard>
  );
}

/** Quotations and invoices of this customer, and what they still owe. */
function RelatedPanel({ party }: { party: Party }) {
  const { me } = useSession();
  const money = useMoney();
  const showQuotations = mayQuotations(me);
  const showInvoices = mayInvoices(me);
  const quotations = useQuery({
    enabled: showQuotations,
    queryKey: ["sales", "quotations", "party", party.id],
    queryFn: () =>
      call(salesQuotationsList({ query: { party: party.id, page_size: 50 } })).then((r) =>
        as<PageOf<Quotation>>(r),
      ),
  });
  const invoices = useQuery({
    enabled: showInvoices,
    queryKey: ["sales", "invoices", "party", party.id],
    queryFn: () =>
      call(salesInvoicesList({ query: { party: party.id, page_size: 50 } })).then((r) =>
        as<PageOf<Invoice>>(r),
      ),
  });
  // Receivables: what is still owed on issued invoices, per currency (currencies are never added).
  const owed = new Map<string, number>();
  let late = 0;
  for (const inv of invoices.data?.results ?? []) {
    if (inv.balance === null || !["issued", "partly_paid", "overdue"].includes(inv.status))
      continue;
    owed.set(inv.currency, (owed.get(inv.currency) ?? 0) + Number(inv.balance));
    if (inv.status === "overdue") late += 1;
  }
  return (
    <>
      {showInvoices ? (
        <SectionCard title={t("salReceivables")}>
          {invoices.isPending ? (
            <Loading />
          ) : (
            <div className="fin-stat-row">
              {owed.size === 0 ? (
                <Figure label={t("salOwed")}>{t("salNothingOwed")}</Figure>
              ) : (
                [...owed.entries()].map(([currency, amount]) => (
                  <Figure key={currency} label={t("salOwedIn", { currency })}>
                    {money(amount.toFixed(2), currency)}
                  </Figure>
                ))
              )}
              <Figure label={t("salOverdueCount")}>{late}</Figure>
            </div>
          )}
        </SectionCard>
      ) : null}
      {showQuotations ? (
        <SectionCard title={t("salQuotations")} flush>
          {quotations.isPending ? (
            <Loading />
          ) : (quotations.data?.results ?? []).length === 0 ? (
            <p className="muted sales-pad">{t("salRelatedNone")}</p>
          ) : (
            <TableWrap label={t("salQuotations")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salNumber")}</th>
                    <th scope="col">{t("salValidUntil")}</th>
                    <th scope="col" className="cell-num">
                      {t("salTotal")}
                    </th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {quotations.data?.results.map((q) => (
                    <tr key={q.id}>
                      <th scope="row">
                        <Link to={`/sales/quotations/${q.id}`}>{q.number}</Link>
                      </th>
                      <td>{dateText(q.valid_until)}</td>
                      <td className="cell-num">{money(q.total, q.currency)}</td>
                      <td>
                        <QuotationStatus status={q.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </SectionCard>
      ) : null}
      {showInvoices ? (
        <SectionCard title={t("salInvoices")} flush>
          {invoices.isPending ? (
            <Loading />
          ) : (invoices.data?.results ?? []).length === 0 ? (
            <p className="muted sales-pad">{t("salRelatedNone")}</p>
          ) : (
            <TableWrap label={t("salInvoices")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salNumber")}</th>
                    <th scope="col">{t("salDueDate")}</th>
                    <th scope="col" className="cell-num">
                      {t("salTotal")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("salBalance")}
                    </th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.data?.results.map((i) => (
                    <tr key={i.id}>
                      <th scope="row">
                        <Link to={`/sales/invoices/${i.id}`}>
                          {i.number || t("salDraftNumber")}
                        </Link>
                      </th>
                      <td>{dateText(i.due_date)}</td>
                      <td className="cell-num">{money(i.total, i.currency)}</td>
                      <td className="cell-num">
                        {i.balance === null ? "" : money(i.balance, i.currency)}
                      </td>
                      <td>
                        <InvoiceStatus status={i.status} daysOverdue={i.days_overdue} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </SectionCard>
      ) : null}
    </>
  );
}

export function PartyPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const allowed = mayParties(me);
  const party = useParty(id, allowed);
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState("overview");
  if (!allowed) return <NotFound />;
  if (party.isPending) return <Loading />;
  if (party.isError || !party.data) return <NotFound />;
  const p = party.data;
  const manage = can(me, "sales.party.manage");
  const canQuote =
    p.is_customer && p.is_active && can(me, "sales.quotation.manage") && mayQuotations(me);
  const canInvoice =
    p.is_customer && p.is_active && can(me, "sales.invoice.manage") && mayInvoices(me);
  const tabs = [
    {
      key: "overview",
      label: t("salTabOverview"),
      panel: (
        <div className="stack">
          <SectionCard title={t("salPartyDetails")}>
            <DetailList
              rows={[
                { label: t("salLegalName"), value: p.legal_name },
                { label: t("salTaxId"), value: p.tax_id },
                {
                  label: t("salEmail"),
                  value: p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : null,
                },
                {
                  label: t("salPhone"),
                  value: p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : null,
                },
                { label: t("salWebsite"), value: p.website },
                { label: t("salCountry"), value: p.country },
                { label: t("salDefaultCurrency"), value: p.default_currency },
                {
                  label: t("salPaymentTerms"),
                  value: t("salDays", { count: p.payment_terms_days }),
                },
                {
                  label: t("salBillingAddress"),
                  value: p.billing_address ? (
                    <span className="sales-text">{p.billing_address}</span>
                  ) : null,
                },
                {
                  label: t("salShippingAddress"),
                  value: p.shipping_address ? (
                    <span className="sales-text">{p.shipping_address}</span>
                  ) : null,
                },
                {
                  label: t("salNotes"),
                  value: p.notes ? <span className="sales-text">{p.notes}</span> : null,
                },
              ]}
            />
          </SectionCard>
          <ContactsPanel party={p} canManage={manage} />
        </div>
      ),
    },
    ...(p.is_customer && (mayQuotations(me) || mayInvoices(me))
      ? [{ key: "documents-sales", label: t("salTabSales"), panel: <RelatedPanel party={p} /> }]
      : []),
    {
      key: "notes",
      label: t("salTabNotes"),
      panel: <NotesPanel party={p} canManage={manage} />,
    },
    {
      key: "files",
      label: t("salDocuments"),
      panel: <PartyFiles party={p} canManage={manage} />,
    },
    { key: "activity", label: t("salActivity"), panel: <ActivityPanel party={p} /> },
  ];
  return (
    <Page
      title={p.name}
      description={`${p.code}`}
      back={{ to: "/sales/customers", label: t("salNavParties") }}
      actions={
        <>
          {canQuote ? (
            <Link className="button button-secondary" to={`/sales/quotations/new?party=${p.id}`}>
              {t("salNewQuotation")}
            </Link>
          ) : null}
          {canInvoice ? (
            <Link className="button button-secondary" to={`/sales/invoices/new?party=${p.id}`}>
              {t("salNewInvoice")}
            </Link>
          ) : null}
          {manage ? (
            <Button kind="primary" onClick={() => setEditing(true)}>
              {t("salEdit")}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="sales-party-head">
        <PartyRoles party={p} />
        <StatusPill tone={p.is_active ? "success" : "neutral"}>
          {p.is_active ? t("salStateActive") : t("salStateInactive")}
        </StatusPill>
      </div>
      <SectionCard flush>
        <Tabs label={t("salPartyTabs")} tabs={tabs} active={tab} onChange={setTab} />
      </SectionCard>
      {editing ? (
        <PartyForm
          open
          party={p}
          initialRole=""
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            toast(t("salSaved"));
          }}
        />
      ) : null}
    </Page>
  );
}
