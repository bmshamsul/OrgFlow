/** The Sales calls, each reply given the shape the server really sends. */
import {
  salesInvoicesGet,
  salesInvoicesList,
  salesItemsList,
  salesPartiesGet,
  salesPartiesList,
  salesPartyActivity,
  salesPartyDocumentsList,
  salesPartyNotesList,
  salesQuotationsGet,
  salesQuotationsList,
  salesReportAging,
  salesReportInvoices,
  salesReportQuotations,
  salesReportSales,
  salesSettingsGet,
  salesTaxRatesList,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  Activity,
  AgingReport,
  CatalogItem,
  DocumentFile,
  Invoice,
  InvoiceReport,
  Page,
  Party,
  PartyNote,
  Quotation,
  QuotationReport,
  SalesReport,
  SalesSettings,
  TaxRate,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function scall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export const PAGE_SIZE = 25;

const filled = <T extends Record<string, unknown>>(query: T): T =>
  Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== "" && v !== undefined && v !== null),
  ) as T;

export const loadParties = (page: number, q: string, role: string, state: string) =>
  scall<Page<Party>>(
    salesPartiesList({
      query: filled({
        page,
        page_size: PAGE_SIZE,
        q,
        role,
        active: state === "all" ? undefined : state === "active",
      }) as never,
    }),
  );

/** Customers (or vendors) by name for a picker: the server searches. */
export const searchParties = (q: string, role: "customer" | "vendor") =>
  scall<Page<Party>>(
    salesPartiesList({ query: filled({ q, role, active: true, page_size: 20 }) as never }),
  );

export const loadParty = (id: string) => scall<Party>(salesPartiesGet({ path: { party_id: id } }));

export const loadNotes = (id: string, page: number) =>
  scall<Page<PartyNote>>(
    salesPartyNotesList({ path: { party_id: id }, query: { page, page_size: PAGE_SIZE } }),
  );

export const loadActivity = (id: string) =>
  scall<Activity[]>(salesPartyActivity({ path: { party_id: id } }));

export const loadPartyFiles = (id: string) =>
  scall<DocumentFile[]>(salesPartyDocumentsList({ path: { party_id: id } }));

export const loadQuotations = (
  page: number,
  status: string,
  q: string,
  party = "",
  size = PAGE_SIZE,
) =>
  scall<Page<Quotation>>(
    salesQuotationsList({
      query: filled({ page, page_size: size, status, q, party }) as never,
    }),
  );

export const loadQuotation = (id: string) =>
  scall<Quotation>(salesQuotationsGet({ path: { quotation_id: id } }));

export const loadInvoices = (
  page: number,
  status: string,
  q: string,
  party = "",
  size = PAGE_SIZE,
) =>
  scall<Page<Invoice>>(
    salesInvoicesList({
      query: filled({ page, page_size: size, status, q, party }) as never,
    }),
  );

export const loadInvoice = (id: string) =>
  scall<Invoice>(salesInvoicesGet({ path: { invoice_id: id } }));

export const loadTaxRates = (includeInactive = false) =>
  scall<TaxRate[]>(salesTaxRatesList({ query: includeInactive ? { include_inactive: true } : {} }));

export const loadCatalog = (includeInactive = false) =>
  scall<Page<CatalogItem>>(
    salesItemsList({
      query: { page: 1, page_size: 100, ...(includeInactive ? { include_inactive: true } : {}) },
    }),
  );

export const loadItems = (page: number) =>
  scall<Page<CatalogItem>>(
    salesItemsList({ query: { page, page_size: PAGE_SIZE, include_inactive: true } }),
  );

export const loadSettings = () => scall<SalesSettings>(salesSettingsGet());

export const loadQuotationReport = (from: string, to: string, group: string) =>
  scall<QuotationReport>(salesReportQuotations({ query: { from, to, group } }));

export const loadInvoiceReport = (from: string, to: string, group: string) =>
  scall<InvoiceReport>(salesReportInvoices({ query: { from, to, group } }));

export const loadAgingReport = () => scall<AgingReport>(salesReportAging({ query: {} }));

export const loadSalesReport = (from: string, to: string, group: string) =>
  scall<SalesReport>(salesReportSales({ query: { from, to, group } }));
