/** Shapes of the Sales replies (the generated client types most of them as open records), the line
 * arithmetic and the small pure helpers the screens share. Amounts arrive as decimal strings.
 *
 * ``computeFigures`` is the server's ``orgflow/modules/sales/calc.py`` on BigInt cents, so the totals
 * shown while editing match what the server saves (half up per line; the whole-document discount
 * is shared over the lines by largest remainder, ties to the earlier line). */

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };
export type Ref = { id: string; name: string };
export type Person = { id: string; code: string; name: string };

export const QUOTATION_STATUSES = [
  "draft",
  "sent",
  "accepted",
  "declined",
  "expired",
  "cancelled",
  "converted",
] as const;
export const INVOICE_STATUSES = [
  "draft",
  "issued",
  "partly_paid",
  "paid",
  "overdue",
  "void",
] as const;
export const PAYMENT_METHODS = ["cash", "bank", "cheque", "mobile", "card", "other"] as const;

export type Contact = {
  id: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  is_primary: boolean;
};

export type Party = {
  id: string;
  code: string;
  name: string;
  legal_name: string;
  is_customer: boolean;
  is_vendor: boolean;
  tax_id: string;
  email: string;
  phone: string;
  website: string;
  country: string;
  default_currency: string;
  payment_terms_days: number;
  is_active: boolean;
  primary_contact: Contact | null;
  created_at: string;
  billing_address?: string;
  shipping_address?: string;
  notes?: string;
  contacts?: Contact[];
};

export type PartyNote = {
  id: string;
  body: string;
  author: { id: string; name: string };
  created_at: string;
};

export type Activity = {
  at: string;
  kind: string;
  title: string;
  actor: string;
  ref: { type: string; id: string; number: string };
};

export type DocumentFile = {
  id: string;
  name: string;
  size: number;
  content_type: string;
  uploaded_at: string;
};

export type TaxRate = {
  id: string;
  name: string;
  percent: string;
  is_active: boolean;
  in_use: boolean;
};

export type CatalogItem = {
  id: string;
  code: string;
  name: string;
  description: string;
  kind: "product" | "service";
  unit: string;
  unit_price: string;
  default_tax: { id: string; name: string; percent: string } | null;
  is_active: boolean;
  in_use: boolean;
};

export type SalesSettings = {
  quotation_prefix: string;
  invoice_prefix: string;
  number_width: number;
  default_valid_days: number;
  default_payment_terms_days: number;
  quotation_terms: string;
  invoice_terms: string;
  company_name: string;
  company_address: string;
  company_tax_id: string;
  company_email: string;
  company_phone: string;
  footer: string;
  example_quotation_number?: string;
  example_invoice_number?: string;
};

export type DocLine = {
  id: string;
  position: number;
  item: { id: string; code: string; name: string } | null;
  description: string;
  quantity: string;
  unit: string;
  unit_price: string;
  discount_type: "percent" | "amount";
  discount_value: string;
  discount_amount: string;
  tax_rate_id: string | null;
  tax_name: string;
  tax_percent: string;
  gross: string;
  net: string;
  document_discount_share: string;
  tax_amount: string;
  total: string;
};

export type HistoryRow = {
  from_status: string;
  to_status: string;
  by: { id: string; name: string } | null;
  note: string;
  at: string;
};

type DocBase = {
  id: string;
  number: string;
  status: string;
  party: { id: string; code: string; name: string };
  contact: { id: string; name: string } | null;
  owner: Person | null;
  department: Ref | null;
  branch: Ref | null;
  currency: string;
  subtotal: string;
  discount_total: string;
  document_discount: string;
  discount_type: "percent" | "amount";
  discount_value: string;
  tax_total: string;
  total: string;
  created_at: string;
  notes?: string;
  terms?: string;
  lines?: DocLine[];
  history?: HistoryRow[];
  documents?: DocumentFile[];
};

export type Quotation = DocBase & {
  issue_date: string;
  valid_until: string;
  revision_of: { id: string; number: string } | null;
  invoice?: { id: string; number: string; status: string } | null;
  can_edit: boolean;
  can_send: boolean;
  can_accept: boolean;
  can_decline: boolean;
  can_cancel: boolean;
  can_revise: boolean;
  can_convert: boolean;
};

export type Payment = {
  id: string;
  paid_on: string;
  amount: string;
  method: string;
  reference: string;
  note: string;
  reverses: string | null;
  is_reversal: boolean;
  is_reversed: boolean;
  recorded_by: { id: string; name: string };
  recorded_at: string;
};

export type Invoice = DocBase & {
  stored_status: string;
  payment_terms_days: number;
  issue_date: string | null;
  due_date: string | null;
  source_quotation: { id: string; number: string } | null;
  paid_total: string;
  balance: string | null;
  days_overdue: number;
  void_reason?: string;
  payments?: Payment[];
  can_edit: boolean;
  can_delete: boolean;
  can_copy: boolean;
  can_issue: boolean;
  can_void: boolean;
  can_record_payment: boolean;
  can_reverse_payment: boolean;
};

// --- reports ---------------------------------------------------------------------------------

export type QuotationReport = {
  group: string;
  rows: { key: string; label: string; currency: string; count: number; total: string }[];
  totals: { currency: string; count: number; total: string }[];
  summary: {
    count: number;
    sent: number;
    accepted: number;
    converted: number;
    acceptance_rate: string;
    conversion_rate: string;
  };
};
export type InvoiceReport = {
  group: string;
  rows: {
    key: string;
    label: string;
    currency: string;
    count: number;
    total: string;
    paid: string;
    balance: string;
  }[];
  totals: {
    currency: string;
    count: number;
    total: string;
    paid: string;
    balance: string;
    overdue: string;
  }[];
};
export const AGING_BUCKETS = ["current", "d1_30", "d31_60", "d61_90", "d90_plus"] as const;
export type AgingBucket = Record<(typeof AGING_BUCKETS)[number], string>;
export type AgingReport = {
  as_of: string;
  buckets: { key: string; label: string }[];
  customers: (AgingBucket & {
    party: { id: string; name: string; code: string };
    currency: string;
    invoices: number;
    total: string;
  })[];
  totals: (AgingBucket & { currency: string; invoices: number; total: string })[];
};
export type SalesReport = {
  group: string;
  rows: {
    key: string;
    label: string;
    code?: string;
    currency: string;
    invoices: number;
    quantity?: string;
    amount?: string;
    total: string;
  }[];
};

// --- small helpers ---------------------------------------------------------------------------

/** "BDT 1,234.50"; the currency may be empty. */
export const money = (amount: string | null | undefined, currency: string): string =>
  amount === null || amount === undefined || amount === ""
    ? ""
    : `${currency ? `${currency} ` : ""}${Number(amount).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const num = (value: string | null | undefined): number => {
  const n = Number(value ?? "");
  return Number.isFinite(n) ? n : 0;
};

/** Valid money text: digits with at most two decimals (what the server accepts). */
export const isAmount = (value: string): boolean => /^\d{1,12}(\.\d{1,2})?$/.test(value.trim());

/** "12.50" without trailing zeros in the quantity ("2.000" shows as "2"). */
export const quantityText = (value: string): string => String(Number(value));

export const percentText = (value: string): string => `${Number(value)}%`;

// --- arithmetic (the server's rules, in whole cents) -----------------------------------------

/** "12.5" as units of ``10^-scale`` (a BigInt); null when it is not a plain decimal number. */
export function parseScaled(text: string, scale: number): bigint | null {
  const match = /^\s*(-?)(\d+)?(?:\.(\d*))?\s*$/.exec(text);
  if (!match || (match[2] === undefined && !match[3])) return null;
  const fraction = (match[3] ?? "").padEnd(scale + 1, "0");
  const keep = fraction.slice(0, scale);
  const round = fraction.charCodeAt(scale) >= 53 ? 1n : 0n; // a next digit of 5 or more rounds up
  const value = BigInt(`${match[2] ?? "0"}${keep}`) + round;
  return match[1] ? -value : value;
}

/** Cents as "1234.56". */
export function centsText(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const rest = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${abs / 100n}.${rest}`;
}

/** Integer division rounding half up (non-negative numerators). */
function divHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

export type LineInput = {
  quantity: string;
  unit_price: string;
  discount_type: "percent" | "amount";
  discount_value: string;
  tax_percent: string;
};
export type LineFigures = {
  gross: bigint;
  discount: bigint;
  net: bigint;
  share: bigint;
  tax: bigint;
  total: bigint;
};
export type Figures = {
  lines: LineFigures[];
  subtotal: bigint;
  discountTotal: bigint;
  documentDiscount: bigint;
  taxTotal: bigint;
  total: bigint;
};
export type FigureProblem = { field: string; index: number | null };

function discountOf(base: bigint, kind: "percent" | "amount", valueText: string): bigint | null {
  const value = parseScaled(valueText.trim() === "" ? "0" : valueText, 2);
  if (value === null || value < 0n) return null;
  if (kind === "percent") return value > 10000n ? null : divHalfUp(base * value, 10000n);
  return value > base ? null : value;
}

/** ``discount`` shared over ``nets`` in cents, by largest remainder (ties to the earlier line). */
function shares(nets: bigint[], discount: bigint): bigint[] {
  const sum = nets.reduce((a, b) => a + b, 0n);
  if (discount === 0n || sum === 0n) return nets.map(() => 0n);
  const floors = nets.map((n) => (discount * n) / sum);
  const remainders = nets.map((n) => (discount * n) % sum);
  let left = discount - floors.reduce((a, b) => a + b, 0n);
  const order = nets
    .map((_, i) => i)
    .sort((a, b) => {
      const ra = remainders[a] ?? 0n;
      const rb = remainders[b] ?? 0n;
      if (ra !== rb) return ra > rb ? -1 : 1;
      return a - b;
    });
  for (const i of order) {
    if (left <= 0n) break;
    floors[i] = (floors[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return floors;
}

/** The totals of a document, or the first problem that stops them. While someone types, the
 * totals simply wait for a valid line; the server's message appears when the form is saved. */
export function computeFigures(
  lines: LineInput[],
  documentType: "percent" | "amount",
  documentValue: string,
): Figures | FigureProblem {
  if (lines.length === 0) return { field: "lines", index: null };
  const gross: bigint[] = [];
  const discounts: bigint[] = [];
  const percents: bigint[] = [];
  for (const [index, line] of lines.entries()) {
    const quantity = parseScaled(line.quantity, 3);
    const price = parseScaled(line.unit_price, 2);
    const percent = parseScaled(line.tax_percent || "0", 2);
    if (quantity === null || quantity <= 0n) return { field: "quantity", index };
    if (price === null || price < 0n) return { field: "unit_price", index };
    if (percent === null || percent < 0n || percent > 10000n)
      return { field: "tax_rate_id", index };
    const amount = divHalfUp(quantity * price, 1000n);
    const discount = discountOf(amount, line.discount_type, line.discount_value);
    if (discount === null) return { field: "discount_value", index };
    gross.push(amount);
    discounts.push(discount);
    percents.push(percent);
  }
  const nets = gross.map((g, i) => g - (discounts[i] ?? 0n));
  const documentDiscount = discountOf(
    nets.reduce((a, b) => a + b, 0n),
    documentType,
    documentValue,
  );
  if (documentDiscount === null) return { field: "discount_value", index: null };
  const parts = shares(nets, documentDiscount);
  const out: LineFigures[] = nets.map((net, i) => {
    const share = parts[i] ?? 0n;
    const taxable = net - share;
    const lineTax = divHalfUp(taxable * (percents[i] ?? 0n), 10000n);
    return {
      gross: gross[i] ?? 0n,
      discount: discounts[i] ?? 0n,
      net,
      share,
      tax: lineTax,
      total: taxable + lineTax,
    };
  });
  const sum = (pick: (l: LineFigures) => bigint) => out.reduce((a, l) => a + pick(l), 0n);
  return {
    lines: out,
    subtotal: sum((l) => l.gross),
    discountTotal: sum((l) => l.discount) + documentDiscount,
    documentDiscount,
    taxTotal: sum((l) => l.tax),
    total: sum((l) => l.total),
  };
}

export const isFigures = (value: Figures | FigureProblem): value is Figures => "lines" in value;

// --- the editor's line while it is edited -----------------------------------------------------

export type LineDraft = {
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

export const blankLine = (key: string): LineDraft => ({
  key,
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

export const lineFrom = (line: DocLine, key: string): LineDraft => ({
  key,
  itemId: line.item?.id ?? "",
  description: line.description,
  quantity: quantityText(line.quantity),
  unit: line.unit,
  unitPrice: line.unit_price,
  discountType: line.discount_type,
  discountValue: Number(line.discount_value) ? line.discount_value : "",
  taxRateId: line.tax_rate_id ?? "",
  taxName: line.tax_name,
  taxPercent: line.tax_percent,
});

/** The figures input of a line. A listed tax rate counts with its percent as it is now, because
 * that is what the server applies when the document is saved. */
export const lineInput = (
  line: LineDraft,
  rates: ReadonlyArray<{ id: string; percent: string }> = [],
): LineInput => ({
  quantity: line.quantity,
  unit_price: line.unitPrice,
  discount_type: line.discountType,
  discount_value: line.discountValue,
  tax_percent: line.taxRateId
    ? (rates.find((r) => r.id === line.taxRateId)?.percent ?? line.taxPercent)
    : "0",
});

/** Today's date (YYYY-MM-DD) in the organization's time zone; the phone's own clock when the zone
 * is unknown. A phone ahead of the organization must not offer tomorrow as a payment date. */
export function todayInZone(zone?: string, now: Date = new Date()): string {
  const local = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (!zone) return local(now);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const pick = (type: string) => parts.find((p) => p.type === type)?.value;
    const [y, m, d] = [pick("year"), pick("month"), pick("day")];
    return y && m && d ? `${y}-${m}-${d}` : local(now);
  } catch {
    return local(now);
  }
}

/** The body sent for one line. */
export const linePayload = (line: LineDraft) => ({
  item_id: line.itemId || null,
  description: line.description,
  quantity: line.quantity,
  unit: line.unit,
  unit_price: line.unitPrice.trim(),
  discount_type: line.discountType,
  discount_value: line.discountValue.trim() || "0",
  tax_rate_id: line.taxRateId || null,
});

/** What the sales rows on a customer and the Home card say about an invoice. */
export const OPEN_INVOICE = new Set(["issued", "partly_paid", "overdue"]);
