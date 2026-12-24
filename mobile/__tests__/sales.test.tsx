/** Sales on Android (Phase 6): the Me tab entries, customers and vendors, quotations, invoices,
 * reports and settings. The server is the fake in test-support; assertions read the requests it
 * received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Linking, Share } from "react-native";

import { SessionManager } from "../src/session";
import { failure, installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import {
  DRAFT_INVOICE_ID,
  INVOICE_ID,
  QUOTATION_ID,
  SALES_MODULES,
  installSales,
  invoice,
  item,
  party,
  payment,
  quotation,
  settings,
  taxRate,
  type SalesFake,
} from "../test-support/salesServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-file-system", () => {
  const join = (parts: unknown[]) =>
    parts.map((x) => (typeof x === "string" ? x : (x as { uri: string }).uri)).join("/");
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    exists = true;
    create() {}
    delete() {}
  }
  class File {
    uri: string;
    exists = false;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    delete() {}
    create() {}
    write() {}
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: SalesFake;
let store: ReturnType<typeof memoryStorage>;
const pick = DocumentPicker.getDocumentAsync as unknown as jest.Mock<() => Promise<unknown>>;

const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const ORG = {
  name: "Example",
  timezone: "UTC",
  language: "en",
  base_currency: "BDT",
  weekly_off_days: [],
};
const ORGWIDE = ["organization"];

function asUser(permissions: Record<string, string[]>, modules = SALES_MODULES) {
  server.me = meBody({ modules, permissions, employee: EMPLOYEE, organization: ORG });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async (url, headers, form) => {
      const full = url.startsWith("/") ? `${BASE}${url}` : url;
      const response = await server.fetch(
        new Request(full, { method: "POST", headers, body: form }),
      );
      return { status: response.status, body: await response.text() };
    },
  });
  await renderRouter("./app", { initialUrl: "/" });
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
  await screen.findByTestId("home");
}

const go = async (path: string) => {
  await act(async () => {
    router.push(path as never);
  });
};

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installSales(server);
  store = memoryStorage();
  server.routes.employees = () => [];
  pick.mockReset();
  (Sharing.shareAsync as unknown as jest.Mock).mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// --- the Me tab and Home ------------------------------------------------------------------------

describe("the Me tab", () => {
  it("lists only what the person may open", async () => {
    asUser({ "sales.quotation.view": ["own"], "sales.party.view": ORGWIDE });
    await app();
    await go("/profile");
    await screen.findByTestId("section-sales");
    expect(screen.getByTestId("open-parties")).toBeTruthy();
    expect(screen.getByTestId("open-quotations")).toBeTruthy();
    expect(screen.queryByTestId("open-invoices")).toBeNull();
    expect(screen.queryByTestId("open-sales-reports")).toBeNull();
    expect(screen.queryByTestId("open-sales-settings")).toBeNull();
  });

  it("offers every entry to a sales manager", async () => {
    asUser({
      "people.employee.view": ["reports"],
      "sales.party.view": ORGWIDE,
      "sales.quotation.view": ORGWIDE,
      "sales.invoice.view": ORGWIDE,
      "sales.report.view": ORGWIDE,
      "sales.tax.manage": ORGWIDE,
    });
    await app();
    await go("/profile");
    await screen.findByTestId("section-sales");
    for (const id of [
      "open-parties",
      "open-quotations",
      "open-invoices",
      "open-sales-reports",
      "open-sales-settings",
    ])
      expect(screen.getByTestId(id)).toBeTruthy();
  });

  it("shows nothing to an Administrator with no sales right", async () => {
    asUser({ "accounts.user.manage": ORGWIDE });
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-sales")).toBeNull();
  });

  it("shows no Sales section while the module is off", async () => {
    asUser(
      { "sales.invoice.view": ORGWIDE },
      SALES_MODULES.filter((m) => m.key !== "sales"),
    );
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-sales")).toBeNull();
  });

  it("refuses a page the person has no right to", async () => {
    asUser({ "sales.quotation.view": ["own"] });
    await app();
    await go("/sales/invoices");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
    await go("/sales/settings");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

describe("Home", () => {
  it("lists overdue invoices only while there are some", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    fake.invoices = [invoice({ status: "overdue", days_overdue: 12, balance: "230.00" })];
    await app();
    expect(await screen.findByTestId(`home-overdue-${INVOICE_ID}`)).toBeTruthy();
    expect(screen.getByText("Overdue · 12 days late")).toBeTruthy();
    const asked = fake.calls("GET", /sales\/invoices\?/)[0]?.path ?? "";
    expect(asked).toContain("status=overdue");
  });

  it("shows no card when nothing is overdue", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    await app();
    await waitFor(() => expect(fake.calls("GET", /sales\/invoices/)).not.toHaveLength(0));
    expect(screen.queryByTestId("home-overdue")).toBeNull();
  });

  it("does not ask for invoices without the right", async () => {
    asUser({});
    await app();
    expect(fake.calls("GET", /sales\/invoices/)).toHaveLength(0);
  });
});

// --- customers and vendors ----------------------------------------------------------------------

describe("customers and vendors", () => {
  it("lists them, searches and filters by kind", async () => {
    asUser({ "sales.party.view": ORGWIDE });
    fake.parties = [
      party(),
      party({
        id: "p2",
        code: "V-0001",
        name: "Zed Supplies",
        is_customer: false,
        is_vendor: true,
      }),
    ];
    await app();
    await go("/sales/customers");
    expect(await screen.findByTestId("party-p1")).toBeTruthy();
    expect(screen.getByText("C-0001 · Customer · Rina Ahmed")).toBeTruthy();
    expect(screen.getByText("V-0001 · Vendor · Rina Ahmed")).toBeTruthy();
    expect(screen.queryByTestId("party-new")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("parties-search"), "acme");
    await waitFor(() =>
      expect(fake.calls("GET", /sales\/parties\?.*q=acme/).length).toBeGreaterThan(0),
    );
    await fireEvent.press(screen.getByTestId("filter-kind"));
    await fireEvent.press(await screen.findByTestId("filter-kind-picker-option-vendor"));
    await waitFor(() =>
      expect(fake.calls("GET", /sales\/parties\?.*role=vendor/).length).toBeGreaterThan(0),
    );
    // Inactive ones are left out unless asked for.
    expect(fake.calls("GET", /sales\/parties\?.*active=true/).length).toBeGreaterThan(0);
  });

  it("adds a customer and opens it", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    await app();
    await go("/sales/customers");
    await fireEvent.press(await screen.findByTestId("party-new"));
    await fireEvent.changeText(await screen.findByTestId("party-name"), "  New Buyer ");
    await fireEvent.changeText(screen.getByTestId("party-email"), "buy@new.example");
    await fireEvent.changeText(screen.getByTestId("party-terms"), "15");
    await fireEvent.press(screen.getByTestId("party-save"));
    await waitFor(() => expect(fake.calls("POST", /sales\/parties$/)).toHaveLength(1));
    const body = fake.calls("POST", /sales\/parties$/)[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "New Buyer",
      is_customer: true,
      is_vendor: false,
      email: "buy@new.example",
      payment_terms_days: 15,
    });
    expect(await screen.findByTestId("party")).toBeTruthy();
  });

  it("asks for a name and a kind before sending", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    await app();
    await go("/sales/customers/new");
    await fireEvent(await screen.findByTestId("party-is-customer"), "valueChange", false);
    await fireEvent.press(screen.getByTestId("party-save"));
    expect(await screen.findByText("Choose customer, vendor or both.")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(fake.calls("POST", /sales\/parties$/)).toHaveLength(0);
  });

  it("shows the server's message under a field", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    fake.fail.set(
      "POST /api/v1/sales/parties",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "email", code: "INVALID", message: "Enter a valid email address." },
      ]),
    );
    await app();
    await go("/sales/customers/new");
    await fireEvent.changeText(await screen.findByTestId("party-name"), "X");
    await fireEvent.press(screen.getByTestId("party-save"));
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
  });

  it("edits a customer", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    await app();
    await go("/sales/customers/edit?id=p1");
    const name = await screen.findByTestId("party-name");
    expect(name.props.value).toBe("Acme Ltd");
    await fireEvent.changeText(name, "Acme Group");
    await fireEvent.press(screen.getByTestId("party-save"));
    await waitFor(() => expect(fake.calls("PATCH", /sales\/parties\/p1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /sales\/parties\/p1$/)[0]?.body).toMatchObject({
      name: "Acme Group",
    });
  });

  it("shows the profile with call and email links", async () => {
    asUser({ "sales.party.view": ORGWIDE });
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    await app();
    await go("/sales/customer/p1");
    await screen.findByTestId("party");
    expect(screen.getByText("Acme Limited")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("party-phone-link"));
    expect(open).toHaveBeenCalledWith("tel:+8801700000000");
    await fireEvent.press(screen.getByTestId("contact-email-k1"));
    expect(open).toHaveBeenCalledWith("mailto:rina@acme.example");
    await fireEvent.press(screen.getByTestId("contact-phone-k1"));
    expect(open).toHaveBeenCalledWith("tel:+8801712345678");
    // No management right: no edit and no add contact.
    expect(screen.queryByTestId("party-edit")).toBeNull();
    expect(screen.queryByTestId("contact-add")).toBeNull();
  });

  it("adds, changes and removes a contact", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("contact-add"));
    await fireEvent.changeText(await screen.findByTestId("contact-name"), "Sami");
    await fireEvent.press(screen.getByTestId("contact-save"));
    await waitFor(() => expect(fake.calls("POST", /parties\/p1\/contacts$/)).toHaveLength(1));
    expect(fake.calls("POST", /parties\/p1\/contacts$/)[0]?.body).toMatchObject({ name: "Sami" });

    await fireEvent.press(await screen.findByTestId("contact-k1"));
    const name = await screen.findByTestId("contact-name");
    expect(name.props.value).toBe("Rina Ahmed");
    await fireEvent.changeText(name, "Rina A.");
    await fireEvent.press(screen.getByTestId("contact-save"));
    await waitFor(() => expect(fake.calls("PATCH", /contacts\/k1$/)).toHaveLength(1));

    await fireEvent.press(await screen.findByTestId("contact-k1"));
    await fireEvent.press(await screen.findByTestId("contact-remove"));
    expect(fake.calls("DELETE", /contacts\/k1$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("contact-remove-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /contacts\/k1$/)).toHaveLength(1));
  });

  it("asks for a contact name", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("contact-add"));
    await fireEvent.press(await screen.findByTestId("contact-save"));
    expect(await screen.findByText("Required")).toBeTruthy();
    expect(fake.calls("POST", /contacts$/)).toHaveLength(0);
  });

  it("keeps notes as an append-only log", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    fake.notes = [
      {
        id: "n1",
        body: "Called on Monday",
        author: { id: "u9", name: "Pat" },
        created_at: "2026-12-10T08:00:00Z",
      },
    ];
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-notes"));
    expect(await screen.findByTestId("note-n1")).toBeTruthy();
    expect(screen.queryByTestId("note-n1-edit")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("note-body"), "Wants a discount");
    await fireEvent.press(screen.getByTestId("note-save"));
    await waitFor(() => expect(fake.calls("POST", /parties\/p1\/notes$/)).toHaveLength(1));
    expect(fake.calls("POST", /parties\/p1\/notes$/)[0]?.body).toEqual({
      body: "Wants a discount",
    });
  });

  it("shows no note form without the management right", async () => {
    asUser({ "sales.party.view": ORGWIDE });
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-notes"));
    await screen.findByTestId("notes-empty");
    expect(screen.queryByTestId("note-form")).toBeNull();
  });

  it("lists the activity", async () => {
    asUser({ "sales.party.view": ORGWIDE });
    fake.activity = [
      {
        at: "2026-12-10T08:00:00Z",
        kind: "invoice",
        title: "Invoice INV-2026-00001 issued",
        actor: "Pat",
        ref: { type: "invoice", id: INVOICE_ID, number: "INV-2026-00001" },
      },
    ];
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-activity"));
    expect(await screen.findByText("Invoice INV-2026-00001 issued")).toBeTruthy();
  });

  it("attaches a document", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "contract.pdf",
          uri: "file:///cache/c.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-documents"));
    await fireEvent.press(await screen.findByTestId("party-document-input-choose"));
    await waitFor(() => expect(fake.calls("POST", /parties\/p1\/documents$/)).toHaveLength(1));
    expect(fake.calls("POST", /\/api\/v1\/files$/)).toHaveLength(1);
    expect(fake.calls("POST", /parties\/p1\/documents$/)[0]?.body).toEqual({
      file_id: "00000000-0000-4000-8000-0000000000f1",
    });
  });

  it("removes a document after a confirmation", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.party.manage": ORGWIDE });
    fake.partyFiles = [
      {
        id: "00000000-0000-4000-8000-0000000000f2",
        name: "nda.pdf",
        size: 100,
        content_type: "application/pdf",
        uploaded_at: "2026-12-10T08:00:00Z",
      },
    ];
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-documents"));
    await fireEvent.press(
      await screen.findByTestId("document-remove-00000000-0000-4000-8000-0000000000f2"),
    );
    expect(fake.calls("DELETE", /documents\//)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("document-remove-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /parties\/p1\/documents\//)).toHaveLength(1));
  });

  it("keeps what a customer owes apart by currency", async () => {
    asUser({
      "sales.party.view": ORGWIDE,
      "sales.invoice.view": ORGWIDE,
      "sales.quotation.view": ORGWIDE,
    });
    fake.invoices = [
      invoice({ id: "v1", status: "issued", balance: "100.00", currency: "BDT" }),
      invoice({ id: "v2", status: "overdue", balance: "50.00", currency: "BDT", days_overdue: 4 }),
      invoice({ id: "v3", status: "partly_paid", balance: "20.00", currency: "USD" }),
      invoice({ id: "v4", status: "paid", balance: "0.00", currency: "BDT" }),
    ];
    fake.quotations = [quotation({ status: "sent" })];
    await app();
    await go("/sales/customer/p1");
    await fireEvent.press(await screen.findByTestId("party-tab-sales"));
    expect(await screen.findByTestId("owed-BDT")).toBeTruthy();
    expect(screen.getByLabelText("Owed in BDT: BDT 150.00")).toBeTruthy();
    expect(screen.getByLabelText("Owed in USD: USD 20.00")).toBeTruthy();
    expect(screen.getByLabelText("Overdue: 1")).toBeTruthy();
    expect(screen.getByTestId(`related-quotation-${QUOTATION_ID}`)).toBeTruthy();
    expect(fake.calls("GET", /sales\/invoices\?.*party=p1/).length).toBeGreaterThan(0);
  });

  it("starts documents for a customer only when allowed and active", async () => {
    asUser({
      "sales.party.view": ORGWIDE,
      "sales.quotation.manage": ORGWIDE,
      "sales.invoice.manage": ORGWIDE,
    });
    fake.partyDetail = party({ is_active: false });
    await app();
    await go("/sales/customer/p1");
    await screen.findByTestId("party");
    expect(screen.queryByTestId("party-new-quotation")).toBeNull();
    expect(screen.queryByTestId("party-new-invoice")).toBeNull();
  });

  it("does not offer a vendor-only record for documents", async () => {
    asUser({ "sales.party.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.partyDetail = party({ is_customer: false, is_vendor: true });
    await app();
    await go("/sales/customer/p1");
    await screen.findByTestId("party");
    expect(screen.queryByTestId("party-new-quotation")).toBeNull();
  });
});

// --- quotations ---------------------------------------------------------------------------------

describe("quotations", () => {
  it("lists them with their status and filters by status", async () => {
    asUser({ "sales.quotation.view": ORGWIDE });
    fake.quotations = [quotation({ status: "sent" })];
    await app();
    await go("/sales/quotations");
    expect(await screen.findByTestId(`quotation-${QUOTATION_ID}`)).toBeTruthy();
    expect(screen.getByText("QUO-2026-00001 · Acme Ltd")).toBeTruthy();
    expect(screen.queryByTestId("quotation-new")).toBeNull();
    await fireEvent.press(screen.getByTestId("filter-quotation-status"));
    await fireEvent.press(
      await screen.findByTestId("filter-quotation-status-picker-option-accepted"),
    );
    await waitFor(() =>
      expect(fake.calls("GET", /sales\/quotations\?.*status=accepted/).length).toBeGreaterThan(0),
    );
  });

  it("shows only the buttons the server allows", async () => {
    asUser({ "sales.quotation.view": ORGWIDE });
    fake.quotationDetail = quotation({
      status: "sent",
      can_accept: true,
      can_decline: true,
      can_cancel: true,
    });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await screen.findByTestId("quotation");
    expect(screen.getByTestId("quotation-accept")).toBeTruthy();
    expect(screen.getByTestId("quotation-decline")).toBeTruthy();
    expect(screen.getByTestId("quotation-cancel")).toBeTruthy();
    for (const id of ["quotation-send", "quotation-edit", "quotation-convert", "quotation-revise"])
      expect(screen.queryByTestId(id)).toBeNull();
  });

  it("sends a draft", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({ can_edit: true, can_send: true, can_cancel: true });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-send"));
    await waitFor(() => expect(fake.calls("POST", /quotations\/[^/]+\/send$/)).toHaveLength(1));
    expect(await screen.findByText("Quotation sent.")).toBeTruthy();
  });

  it("records the customer's answer after a confirmation, with a note", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({ status: "sent", can_accept: true, can_decline: true });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-accept"));
    expect(fake.calls("POST", /accept$/)).toHaveLength(0);
    await fireEvent.changeText(
      await screen.findByTestId("quotation-ask-accept-text"),
      "Said yes by phone",
    );
    await fireEvent.press(screen.getByTestId("quotation-ask-accept-confirm"));
    await waitFor(() => expect(fake.calls("POST", /accept$/)).toHaveLength(1));
    expect(fake.calls("POST", /accept$/)[0]?.body).toEqual({ note: "Said yes by phone" });

    await fireEvent.press(await screen.findByTestId("quotation-decline"));
    await fireEvent.press(await screen.findByTestId("quotation-ask-decline-confirm"));
    await waitFor(() => expect(fake.calls("POST", /decline$/)).toHaveLength(1));
  });

  it("cancels after a confirmation", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({ status: "sent", can_cancel: true });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-cancel"));
    await fireEvent.press(await screen.findByTestId("quotation-ask-cancel-confirm"));
    await waitFor(() => expect(fake.calls("POST", /cancel$/)).toHaveLength(1));
  });

  it("converts an accepted quotation and opens the draft invoice", async () => {
    asUser({
      "sales.quotation.view": ORGWIDE,
      "sales.quotation.manage": ORGWIDE,
      "sales.invoice.view": ORGWIDE,
      "sales.invoice.manage": ORGWIDE,
    });
    fake.quotationDetail = quotation({ status: "accepted", can_convert: true });
    fake.invoiceDetail = invoice({
      id: DRAFT_INVOICE_ID,
      status: "draft",
      number: "",
      can_edit: true,
      can_issue: true,
      can_delete: true,
      can_copy: true,
    });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-convert"));
    await waitFor(() => expect(fake.calls("POST", /convert$/)).toHaveLength(1));
    expect(await screen.findByTestId("invoice")).toBeTruthy();
    expect(screen.getByText("Draft invoice")).toBeTruthy();
    expect(screen.getByTestId("invoice-issue")).toBeTruthy();
  });

  it("revises a declined quotation", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({ status: "declined", can_revise: true });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-revise"));
    await waitFor(() => expect(fake.calls("POST", /revise$/)).toHaveLength(1));
  });

  it("shares the PDF through the share sheet", async () => {
    asUser({ "sales.quotation.view": ORGWIDE });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-pdf"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]?.[0]).toContain(
      `attachments/${QUOTATION_ID}/QUO-2026-00001.pdf`,
    );
  });

  it("says so when the PDF cannot be made", async () => {
    asUser({ "sales.quotation.view": ORGWIDE });
    fake.fail.set(
      `GET /api/v1/sales/quotations/${QUOTATION_ID}/pdf`,
      failure(404, "NOT_FOUND", "Not found", []),
    );
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await fireEvent.press(await screen.findByTestId("quotation-pdf"));
    expect(await screen.findByTestId("quotation-pdf-error")).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("shows the lines, the saved totals and the invoice it became", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.invoice.view": ORGWIDE });
    fake.quotationDetail = quotation({
      status: "converted",
      invoice: { id: INVOICE_ID, number: "INV-2026-00001", status: "issued" },
    });
    await app();
    await go(`/sales/quotation/${QUOTATION_ID}`);
    await screen.findByTestId("quotation");
    expect(screen.getByTestId("doc-line-0")).toBeTruthy();
    expect(screen.getByText("2 hour × BDT 100.00 · VAT 15%")).toBeTruthy();
    expect(screen.getByLabelText("Total: BDT 230.00")).toBeTruthy();
    expect(screen.getByLabelText("Invoice: INV-2026-00001 · Issued")).toBeTruthy();
  });

  it("starts from the customer in the link and shows live totals that match the server", async () => {
    asUser({
      "sales.quotation.view": ORGWIDE,
      "sales.quotation.manage": ORGWIDE,
      "sales.party.view": ORGWIDE,
    });
    fake.partyDetail = party();
    await app();
    await go("/sales/quotations/new?party=p1");
    expect(await screen.findByTestId("quotation-form")).toBeTruthy();
    expect(screen.getByText("Acme Ltd")).toBeTruthy();
    // First line from the catalogue: price and tax come with it.
    await fireEvent.press(screen.getByTestId("doc-add-line"));
    await fireEvent.press(await screen.findByTestId("line-item"));
    await fireEvent.press(await screen.findByTestId("line-item-picker-option-i1"));
    expect(screen.getByTestId("line-price").props.value).toBe("100.00");
    await fireEvent.changeText(screen.getByTestId("line-quantity"), "2");
    expect(screen.getByTestId("line-figure").props.children).toContain("BDT 230.00");
    await fireEvent.press(screen.getByTestId("line-done"));
    // A second line typed by hand.
    await fireEvent.press(await screen.findByTestId("doc-add-line"));
    await fireEvent.changeText(await screen.findByTestId("line-description"), "Survey");
    await fireEvent.changeText(screen.getByTestId("line-price"), "500");
    await fireEvent.press(screen.getByTestId("line-done"));
    await fireEvent.press(screen.getByTestId("doc-discount-amount"));
    await fireEvent.changeText(screen.getByTestId("doc-discount"), "70");
    // 200 + 500 = 700 gross; 70 shared by net (20.00 and 50.00); tax is 15% of 180.00 = 27.00.
    expect(screen.getByLabelText("Subtotal: BDT 700.00")).toBeTruthy();
    expect(screen.getByLabelText("Discount: BDT 70.00")).toBeTruthy();
    expect(screen.getByLabelText("Tax: BDT 27.00")).toBeTruthy();
    expect(screen.getByLabelText("Total: BDT 657.00")).toBeTruthy();
    expect(screen.getByTestId("doc-line-total-0").props.children).toBe("BDT 207.00");
    expect(screen.getByTestId("doc-line-total-1").props.children).toBe("BDT 450.00");

    await fireEvent.press(screen.getByTestId("doc-save"));
    await waitFor(() => expect(fake.calls("POST", /sales\/quotations$/)).toHaveLength(1));
    const body = fake.calls("POST", /sales\/quotations$/)[0]?.body as {
      party_id: string;
      lines: Record<string, unknown>[];
      discount_type: string;
      discount_value: string;
      owner_id?: string;
    };
    expect(body.party_id).toBe("p1");
    expect(body.owner_id).toBeUndefined();
    expect(body.discount_type).toBe("amount");
    expect(body.discount_value).toBe("70");
    expect(body.lines).toHaveLength(2);
    expect(body.lines[0]).toEqual({
      item_id: "i1",
      description: "Consulting",
      quantity: "2",
      unit: "hour",
      unit_price: "100.00",
      discount_type: "percent",
      discount_value: "0",
      tax_rate_id: "t1",
    });
    expect(body.lines[1]).toMatchObject({
      item_id: null,
      description: "Survey",
      unit_price: "500",
    });
    // The saved document opens and shows the server's figures.
    expect(await screen.findByTestId("quotation")).toBeTruthy();
  });

  it("asks for a customer and a line before sending", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    await app();
    await go("/sales/quotations/new");
    await fireEvent.press(await screen.findByTestId("doc-save"));
    expect(await screen.findByTestId("doc-lines-error")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(fake.calls("POST", /sales\/quotations$/)).toHaveLength(0);
  });

  it("checks a line before it is added", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    await app();
    await go("/sales/quotations/new");
    await fireEvent.press(await screen.findByTestId("doc-add-line"));
    await fireEvent.press(await screen.findByTestId("line-done"));
    expect(await screen.findByText("Choose an item or type a description.")).toBeTruthy();
    expect(screen.getByText("Enter an amount with up to two decimals.")).toBeTruthy();
    expect(screen.queryByTestId("doc-line-0")).toBeNull();
  });

  it("waits with the totals until every line is complete", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    await app();
    await go("/sales/quotations/new");
    expect(await screen.findByTestId("live-waiting")).toBeTruthy();
    expect(screen.queryByTestId("live-totals")).toBeNull();
  });

  it("finds a customer by searching the server", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.parties = [party(), party({ id: "p2", code: "C-0002", name: "Beta Traders" })];
    await app();
    await go("/sales/quotations/new");
    await fireEvent.press(await screen.findByTestId("doc-customer"));
    expect(await screen.findByTestId("doc-customer-picker-option-p2")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("doc-customer-picker-search"), "beta");
    await waitFor(
      () => expect(fake.calls("GET", /sales\/parties\?.*q=beta/).length).toBeGreaterThan(0),
      { timeout: 3000 },
    );
    await fireEvent.press(await screen.findByTestId("doc-customer-picker-option-p2"));
    expect(screen.getByText("Beta Traders")).toBeTruthy();
  });

  it("shows the server's message under the line it is about", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.partyDetail = party();
    fake.fail.set(
      "POST /api/v1/sales/quotations",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "lines[0].quantity", code: "INVALID", message: "Use a quantity above zero." },
      ]),
    );
    await app();
    await go("/sales/quotations/new?party=p1");
    await fireEvent.press(await screen.findByTestId("doc-add-line"));
    await fireEvent.changeText(await screen.findByTestId("line-description"), "Thing");
    await fireEvent.changeText(screen.getByTestId("line-price"), "10");
    await fireEvent.press(screen.getByTestId("line-done"));
    await fireEvent.press(screen.getByTestId("doc-save"));
    expect(await screen.findByTestId("doc-line-error-0")).toBeTruthy();
    expect(screen.getByText("Use a quantity above zero.")).toBeTruthy();
  });

  it("edits a draft: lines come from the saved document and the saved total is shown", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({
      can_edit: true,
      contact: { id: "k1", name: "Rina Ahmed" },
    });
    await app();
    await go(`/sales/quotations/edit?id=${QUOTATION_ID}`);
    expect(await screen.findByTestId("doc-line-0")).toBeTruthy();
    expect(screen.getByLabelText("Total: BDT 230.00")).toBeTruthy();
    expect(screen.getByTestId("saved-total").props.children).toContain("BDT 230.00");
    await fireEvent.press(screen.getByTestId("doc-line-0"));
    await fireEvent.changeText(await screen.findByTestId("line-quantity"), "3");
    await fireEvent.press(screen.getByTestId("line-done"));
    expect(screen.getByLabelText("Total: BDT 345.00")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("doc-save"));
    await waitFor(() => expect(fake.calls("PATCH", /quotations\/[^/]+$/)).toHaveLength(1));
    const body = fake.calls("PATCH", /quotations\/[^/]+$/)[0]?.body as {
      lines: Record<string, unknown>[];
      contact_id: string;
    };
    expect(body.lines[0]).toMatchObject({ quantity: "3", tax_rate_id: "t1" });
    expect(body.contact_id).toBe("k1");
  });

  it("does not open the editor for a quotation that is no longer a draft", async () => {
    asUser({ "sales.quotation.view": ORGWIDE, "sales.quotation.manage": ORGWIDE });
    fake.quotationDetail = quotation({ status: "sent", can_edit: false });
    await app();
    await go(`/sales/quotations/edit?id=${QUOTATION_ID}`);
    expect(
      await screen.findByText("Could not load this. Check your connection and try again."),
    ).toBeTruthy();
    expect(screen.queryByTestId("doc-save")).toBeNull();
  });
});

// --- invoices -----------------------------------------------------------------------------------

describe("invoices", () => {
  it("lists them with the balance, and shows how late an overdue one is", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    fake.invoices = [
      invoice({ status: "overdue", days_overdue: 9, balance: "230.00" }),
      invoice({ id: "v2", number: "INV-2026-00002", status: "paid", balance: "0.00" }),
    ];
    await app();
    await go("/sales/invoices");
    expect(await screen.findByTestId(`invoice-${INVOICE_ID}`)).toBeTruthy();
    expect(screen.getByText("Overdue · 9 days late")).toBeTruthy();
    expect(screen.getByText(/BDT 230.00 · balance BDT 230.00/)).toBeTruthy();
    expect(screen.queryByTestId("invoice-new")).toBeNull();
    await fireEvent.press(screen.getByTestId("filter-invoice-status"));
    await fireEvent.press(await screen.findByTestId("filter-invoice-status-picker-option-overdue"));
    await waitFor(() =>
      expect(fake.calls("GET", /sales\/invoices\?.*status=overdue/).length).toBeGreaterThan(0),
    );
  });

  it("offers a new invoice only with the manage right", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.manage": ORGWIDE });
    await app();
    await go("/sales/invoices");
    expect(await screen.findByTestId("invoice-new")).toBeTruthy();
  });

  it("issues a draft after a confirmation", async () => {
    asUser({
      "sales.invoice.view": ORGWIDE,
      "sales.invoice.manage": ORGWIDE,
      "sales.invoice.issue": ORGWIDE,
    });
    fake.invoiceDetail = invoice({
      id: DRAFT_INVOICE_ID,
      status: "draft",
      number: "",
      balance: null,
      can_edit: true,
      can_issue: true,
      can_delete: true,
      can_copy: true,
    });
    await app();
    await go(`/sales/invoice/${DRAFT_INVOICE_ID}`);
    expect(await screen.findByText("Draft invoice")).toBeTruthy();
    // A draft has no PDF and no payments section.
    expect(screen.queryByTestId("invoice-pdf")).toBeNull();
    expect(screen.queryByTestId("invoice-payments")).toBeNull();
    await fireEvent.press(screen.getByTestId("invoice-issue"));
    expect(fake.calls("POST", /issue$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("invoice-confirm-issue-confirm"));
    await waitFor(() => expect(fake.calls("POST", /issue$/)).toHaveLength(1));
    expect(await screen.findByText("Invoice issued.")).toBeTruthy();
  });

  it("gives an issued invoice no edit button", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.manage": ORGWIDE });
    fake.invoiceDetail = invoice({ can_copy: true });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await screen.findByTestId("invoice");
    expect(screen.queryByTestId("invoice-edit")).toBeNull();
    expect(screen.queryByTestId("invoice-issue")).toBeNull();
    expect(screen.getByTestId("invoice-copy")).toBeTruthy();
    expect(screen.getByTestId("invoice-pdf")).toBeTruthy();
  });

  it("deletes a draft after a confirmation", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.manage": ORGWIDE });
    fake.invoiceDetail = invoice({
      status: "draft",
      number: "",
      can_edit: true,
      can_delete: true,
    });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-delete"));
    expect(fake.calls("DELETE", /sales\/invoices\//)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("invoice-confirm-delete-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /sales\/invoices\//)).toHaveLength(1));
  });

  it("copies an invoice as a new draft", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.manage": ORGWIDE });
    fake.invoiceDetail = invoice({ can_copy: true });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-copy"));
    await waitFor(() => expect(fake.calls("POST", /copy$/)).toHaveLength(1));
  });

  it("records a payment, prefilled with the balance", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.payment.record": ORGWIDE });
    fake.invoiceDetail = invoice({ can_record_payment: true });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-pay"));
    const amount = await screen.findByTestId("payment-amount");
    expect(amount.props.value).toBe("230.00");
    expect(screen.getByTestId("payment-balance").props.children).toContain("BDT 230.00");
    await fireEvent.changeText(amount, "100.00");
    await fireEvent.press(screen.getByTestId("payment-method-cash"));
    await fireEvent.changeText(screen.getByTestId("payment-reference"), "RCPT-9");
    await fireEvent.press(screen.getByTestId("payment-confirm"));
    await waitFor(() => expect(fake.calls("POST", /invoices\/[^/]+\/payments$/)).toHaveLength(1));
    expect(fake.calls("POST", /payments$/)[0]?.body).toMatchObject({
      amount: "100.00",
      method: "cash",
      reference: "RCPT-9",
    });
    expect(await screen.findByText("Payment recorded.")).toBeTruthy();
  });

  it("refuses an amount that is not money, and shows the server's overpayment message", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.payment.record": ORGWIDE });
    fake.invoiceDetail = invoice({ can_record_payment: true });
    fake.fail.set(
      `POST /api/v1/sales/invoices/${INVOICE_ID}/payments`,
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "amount", code: "TOO_MUCH", message: "That is more than the balance due." },
      ]),
    );
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-pay"));
    const amount = await screen.findByTestId("payment-amount");
    await fireEvent.changeText(amount, "abc");
    await fireEvent.press(screen.getByTestId("payment-confirm"));
    expect(await screen.findByText("Enter an amount with up to two decimals.")).toBeTruthy();
    expect(fake.calls("POST", /payments$/)).toHaveLength(0);
    await fireEvent.changeText(amount, "999.00");
    await fireEvent.press(screen.getByTestId("payment-confirm"));
    expect(await screen.findByText("That is more than the balance due.")).toBeTruthy();
  });

  it("shows the payments and reverses one with a reason", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.payment.record": ORGWIDE });
    fake.invoiceDetail = invoice({
      status: "partly_paid",
      paid_total: "100.00",
      balance: "130.00",
      can_record_payment: true,
      can_reverse_payment: true,
      payments: [
        payment(),
        payment({ id: "m2", amount: "-50.00", is_reversal: true, reverses: "m0" }),
        payment({ id: "m3", amount: "50.00", is_reversed: true }),
      ],
    });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await screen.findByTestId("invoice-payments");
    expect(screen.getByTestId("payment-m1")).toBeTruthy();
    // Only an ordinary, not yet reversed payment can be reversed.
    expect(screen.getByTestId("payment-reverse-m1")).toBeTruthy();
    expect(screen.queryByTestId("payment-reverse-m2")).toBeNull();
    expect(screen.queryByTestId("payment-reverse-m3")).toBeNull();
    expect(screen.getByLabelText("Paid: BDT 100.00")).toBeTruthy();
    expect(screen.getByLabelText("Balance due: BDT 130.00")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("payment-reverse-m1"));
    const confirm = await screen.findByTestId("invoice-confirm-reverse-confirm");
    expect(confirm.props.accessibilityState?.disabled).toBeTruthy();
    await fireEvent.changeText(
      screen.getByTestId("invoice-confirm-reverse-text"),
      "Bounced cheque",
    );
    await fireEvent.press(screen.getByTestId("invoice-confirm-reverse-confirm"));
    await waitFor(() => expect(fake.calls("POST", /payments\/m1\/reverse$/)).toHaveLength(1));
    expect(fake.calls("POST", /reverse$/)[0]?.body).toEqual({ reason: "Bounced cheque" });
  });

  it("voids an invoice only with a reason", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.void": ORGWIDE });
    fake.invoiceDetail = invoice({ can_void: true });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-void"));
    const confirm = await screen.findByTestId("invoice-confirm-void-confirm");
    expect(confirm.props.accessibilityState?.disabled).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("invoice-confirm-void-text"), "Wrong customer");
    await fireEvent.press(screen.getByTestId("invoice-confirm-void-confirm"));
    await waitFor(() => expect(fake.calls("POST", /void$/)).toHaveLength(1));
    expect(fake.calls("POST", /void$/)[0]?.body).toEqual({ reason: "Wrong customer" });
  });

  it("offers no void button once a payment exists", async () => {
    asUser({ "sales.invoice.view": ORGWIDE, "sales.invoice.void": ORGWIDE });
    fake.invoiceDetail = invoice({ status: "partly_paid", paid_total: "10.00", can_void: false });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await screen.findByTestId("invoice");
    expect(screen.queryByTestId("invoice-void")).toBeNull();
  });

  it("marks a void invoice and keeps its number", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    fake.invoiceDetail = invoice({
      status: "void",
      void_reason: "Wrong customer",
      balance: null,
    });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    expect(await screen.findByTestId("invoice-void-banner")).toBeTruthy();
    expect(screen.getByText("This invoice is void. Wrong customer")).toBeTruthy();
    expect(screen.getByText("INV-2026-00001")).toBeTruthy();
  });

  it("shares the PDF of an issued invoice", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await fireEvent.press(await screen.findByTestId("invoice-pdf"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]?.[0]).toContain(
      `attachments/${INVOICE_ID}/INV-2026-00001.pdf`,
    );
  });

  it("shows the customer and the quotation as plain text without the right to open them", async () => {
    asUser({ "sales.invoice.view": ORGWIDE });
    fake.invoiceDetail = invoice({
      source_quotation: { id: QUOTATION_ID, number: "QUO-2026-00001" },
    });
    await app();
    await go(`/sales/invoice/${INVOICE_ID}`);
    await screen.findByTestId("invoice");
    expect(screen.getByLabelText("Customer: Acme Ltd")).toBeTruthy();
    expect(screen.getByLabelText("From quotation: QUO-2026-00001")).toBeTruthy();
  });

  it("creates an invoice from the editor with the customer's payment terms", async () => {
    asUser({
      "sales.invoice.view": ORGWIDE,
      "sales.invoice.manage": ORGWIDE,
      "sales.party.view": ORGWIDE,
    });
    fake.partyDetail = party({ payment_terms_days: 45 });
    await app();
    await go("/sales/invoices/new?party=p1");
    expect((await screen.findByTestId("doc-terms-days")).props.value).toBe("45");
    await fireEvent.press(screen.getByTestId("doc-add-line"));
    await fireEvent.changeText(await screen.findByTestId("line-description"), "Setup");
    await fireEvent.changeText(screen.getByTestId("line-price"), "80");
    await fireEvent.press(screen.getByTestId("line-done"));
    expect(screen.getByLabelText("Total: BDT 80.00")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("doc-save"));
    await waitFor(() => expect(fake.calls("POST", /sales\/invoices$/)).toHaveLength(1));
    expect(fake.calls("POST", /sales\/invoices$/)[0]?.body).toMatchObject({
      party_id: "p1",
      payment_terms_days: 45,
    });
  });
});

// --- reports ------------------------------------------------------------------------------------

describe("reports", () => {
  const ALL = {
    "sales.report.view": ORGWIDE,
    "sales.invoice.view": ORGWIDE,
    "sales.quotation.view": ORGWIDE,
  };

  beforeEach(() => {
    fake.reports = {
      quotations: {
        group: "status",
        rows: [{ key: "sent", label: "Sent", currency: "BDT", count: 3, total: "900.00" }],
        totals: [{ currency: "BDT", count: 3, total: "900.00" }],
        summary: {
          count: 5,
          sent: 4,
          accepted: 2,
          converted: 1,
          acceptance_rate: "50.0",
          conversion_rate: "25.0",
        },
      },
      invoices: {
        group: "status",
        rows: [
          {
            key: "issued",
            label: "Issued",
            currency: "BDT",
            count: 2,
            total: "500.00",
            paid: "100.00",
            balance: "400.00",
          },
          {
            key: "issued",
            label: "Issued",
            currency: "USD",
            count: 1,
            total: "50.00",
            paid: "0.00",
            balance: "50.00",
          },
        ],
        totals: [
          {
            currency: "BDT",
            count: 2,
            total: "500.00",
            paid: "100.00",
            balance: "400.00",
            overdue: "200.00",
          },
          {
            currency: "USD",
            count: 1,
            total: "50.00",
            paid: "0.00",
            balance: "50.00",
            overdue: "0.00",
          },
        ],
      },
      aging: {
        as_of: "2026-12-17",
        buckets: [],
        customers: [
          {
            party: { id: "p1", name: "Acme Ltd", code: "C-0001" },
            currency: "BDT",
            invoices: 2,
            total: "400.00",
            current: "100.00",
            d1_30: "300.00",
            d31_60: "0.00",
            d61_90: "0.00",
            d90_plus: "0.00",
          },
        ],
        totals: [
          {
            currency: "BDT",
            invoices: 2,
            total: "400.00",
            current: "100.00",
            d1_30: "300.00",
            d31_60: "0.00",
            d61_90: "0.00",
            d90_plus: "0.00",
          },
        ],
      },
      sales: {
        group: "month",
        rows: [
          { key: "2026-12", label: "December 2026", currency: "BDT", invoices: 2, total: "500.00" },
        ],
      },
    };
  });

  it("shows the quotation report with its rates, and shares it as CSV", async () => {
    asUser(ALL);
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/sales/reports");
    expect(await screen.findByTestId("report-quotations")).toBeTruthy();
    expect(screen.getByLabelText("Acceptance rate: 50.0%")).toBeTruthy();
    expect(screen.getByLabelText("Conversion rate: 25.0%")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]?.[0]).toMatchObject({ message: "Status,Count\n" });
    const asked = fake.calls("GET", /sales\/reports\/export/)[0]?.path ?? "";
    expect(asked).toContain("report=quotations");
    expect(asked).toContain("group=status");
  });

  it("keeps currencies apart in the invoice report", async () => {
    asUser(ALL);
    await app();
    await go("/sales/reports");
    await fireEvent.press(await screen.findByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-invoices"));
    expect(await screen.findByTestId("report-invoices")).toBeTruthy();
    expect(screen.getByTestId("report-total-BDT")).toBeTruthy();
    expect(screen.getByTestId("report-total-USD")).toBeTruthy();
    expect(within(screen.getByTestId("report-total-BDT")).getByText("BDT 500.00")).toBeTruthy();
    expect(within(screen.getByTestId("report-total-USD")).getByText("USD 50.00")).toBeTruthy();
  });

  it("shows receivables by age and shares the aging CSV", async () => {
    asUser(ALL);
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/sales/reports");
    await fireEvent.press(await screen.findByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-aging"));
    expect(await screen.findByTestId("report-aging")).toBeTruthy();
    expect(screen.getAllByText(/1-30 days BDT 300.00/).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(fake.calls("GET", /sales\/reports\/export/)[0]?.path).toContain("report=aging");
  });

  it("changes the grouping of the sales report", async () => {
    asUser(ALL);
    await app();
    await go("/sales/reports");
    await fireEvent.press(await screen.findByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-sales"));
    expect(await screen.findByTestId("report-sales")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-group"));
    await fireEvent.press(await screen.findByTestId("report-group-picker-option-item"));
    await waitFor(() =>
      expect(fake.calls("GET", /sales\/reports\/sales\?.*group=item/).length).toBeGreaterThan(0),
    );
  });

  it("offers only the reports of the features that are on", async () => {
    asUser(
      { "sales.report.view": ORGWIDE, "sales.quotation.view": ORGWIDE },
      SALES_MODULES.map((m) =>
        m.key === "sales"
          ? { ...m, features: ["sales.parties", "sales.quotations", "sales.reports"] }
          : m,
      ),
    );
    await app();
    await go("/sales/reports");
    await fireEvent.press(await screen.findByTestId("report-kind"));
    expect(await screen.findByTestId("report-kind-picker-option-quotations")).toBeTruthy();
    expect(screen.queryByTestId("report-kind-picker-option-invoices")).toBeNull();
    expect(screen.queryByTestId("report-kind-picker-option-aging")).toBeNull();
  });

  it("offers every report to a user who holds only the report right", async () => {
    asUser({ "sales.report.view": ORGWIDE });
    await app();
    await go("/sales/reports");
    await fireEvent.press(await screen.findByTestId("report-kind"));
    for (const kind of ["quotations", "invoices", "aging", "sales"])
      expect(await screen.findByTestId(`report-kind-picker-option-${kind}`)).toBeTruthy();
  });

  it("says when there is nothing to report", async () => {
    asUser(ALL);
    fake.reports = {
      quotations: {
        group: "status",
        rows: [],
        totals: [],
        summary: {
          count: 0,
          sent: 0,
          accepted: 0,
          converted: 0,
          acceptance_rate: "0",
          conversion_rate: "0",
        },
      },
    };
    await app();
    await go("/sales/reports");
    expect(await screen.findByTestId("report-empty")).toBeTruthy();
  });
});

// --- settings -----------------------------------------------------------------------------------

describe("settings", () => {
  it("shows only the tabs the person may use", async () => {
    asUser({ "sales.tax.manage": ORGWIDE });
    await app();
    await go("/sales/settings");
    expect(await screen.findByTestId("tax-add")).toBeTruthy();
    expect(screen.queryByTestId("settings-tab-documents")).toBeNull();
    expect(screen.queryByTestId("item-add")).toBeNull();
  });

  it("saves the numbering and the company details", async () => {
    asUser({ "sales.settings.manage": ORGWIDE });
    fake.settings = settings();
    await app();
    await go("/sales/settings");
    const prefix = await screen.findByTestId("settings-invoice_prefix");
    expect(prefix.props.value).toBe("INV");
    await fireEvent.changeText(prefix, "BILL");
    await fireEvent.changeText(screen.getByTestId("settings-company_name"), "Example Trading");
    await fireEvent.press(screen.getByTestId("settings-save"));
    await waitFor(() => expect(fake.calls("PATCH", /sales\/settings$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /sales\/settings$/)[0]?.body).toMatchObject({
      invoice_prefix: "BILL",
      company_name: "Example Trading",
      number_width: 5,
      default_valid_days: 30,
    });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(screen.getByText(/BILL-2026-00001/)).toBeTruthy();
  });

  it("shows the server's message under a setting", async () => {
    asUser({ "sales.settings.manage": ORGWIDE });
    fake.fail.set(
      "PATCH /api/v1/sales/settings",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "number_width", code: "INVALID", message: "Use 3 to 8 digits." },
      ]),
    );
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("settings-save"));
    expect(await screen.findByText("Use 3 to 8 digits.")).toBeTruthy();
  });

  it("adds an item with a default tax and lets the server number it", async () => {
    asUser({ "sales.item.manage": ORGWIDE });
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("item-add"));
    await fireEvent.changeText(await screen.findByTestId("item-name"), "Router");
    await fireEvent.press(screen.getByTestId("item-kind-product"));
    await fireEvent.changeText(screen.getByTestId("item-unit"), "pcs");
    await fireEvent.changeText(screen.getByTestId("item-price"), "4500");
    await fireEvent.press(screen.getByTestId("item-tax"));
    await fireEvent.press(await screen.findByTestId("item-tax-picker-option-t1"));
    await fireEvent.press(screen.getByTestId("item-save"));
    await waitFor(() => expect(fake.calls("POST", /sales\/items$/)).toHaveLength(1));
    const body = fake.calls("POST", /sales\/items$/)[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "Router",
      kind: "product",
      unit: "pcs",
      unit_price: "4500",
      default_tax_id: "t1",
      is_active: true,
    });
    expect(body.code).toBeUndefined();
  });

  it("checks an item before sending it", async () => {
    asUser({ "sales.item.manage": ORGWIDE });
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("item-add"));
    await fireEvent.press(await screen.findByTestId("item-save"));
    expect(await screen.findByText("Required")).toBeTruthy();
    expect(screen.getByText("Enter an amount with up to two decimals.")).toBeTruthy();
    expect(fake.calls("POST", /sales\/items$/)).toHaveLength(0);
  });

  it("keeps a used item: it can be switched off but not removed", async () => {
    asUser({ "sales.item.manage": ORGWIDE });
    fake.items = [item({ id: "i1", in_use: true })];
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("item-i1"));
    expect(await screen.findByTestId("item-in-use")).toBeTruthy();
    expect(screen.queryByTestId("item-remove")).toBeNull();
  });

  it("removes an unused item after a confirmation", async () => {
    asUser({ "sales.item.manage": ORGWIDE });
    fake.items = [item({ id: "i2", name: "Spare", in_use: false })];
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("item-i2"));
    await fireEvent.press(await screen.findByTestId("item-remove"));
    expect(fake.calls("DELETE", /sales\/items\/i2$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("item-remove-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /sales\/items\/i2$/)).toHaveLength(1));
  });

  it("adds and changes a tax rate, and keeps a used one", async () => {
    asUser({ "sales.tax.manage": ORGWIDE });
    fake.taxes = [taxRate({ in_use: true })];
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("tax-add"));
    await fireEvent.changeText(await screen.findByTestId("tax-name"), "Reduced");
    await fireEvent.changeText(screen.getByTestId("tax-percent"), "5");
    await fireEvent.press(screen.getByTestId("tax-save"));
    await waitFor(() => expect(fake.calls("POST", /sales\/tax-rates$/)).toHaveLength(1));
    expect(fake.calls("POST", /sales\/tax-rates$/)[0]?.body).toEqual({
      name: "Reduced",
      percent: "5",
      is_active: true,
    });
    await fireEvent.press(await screen.findByTestId("tax-t1"));
    expect(await screen.findByTestId("tax-in-use")).toBeTruthy();
    expect(screen.queryByTestId("tax-remove")).toBeNull();
    await fireEvent(screen.getByTestId("tax-active"), "valueChange", false);
    await fireEvent.press(screen.getByTestId("tax-save"));
    await waitFor(() => expect(fake.calls("PATCH", /tax-rates\/t1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /tax-rates\/t1$/)[0]?.body).toMatchObject({ is_active: false });
  });

  it("refuses a tax percent over one hundred", async () => {
    asUser({ "sales.tax.manage": ORGWIDE });
    await app();
    await go("/sales/settings");
    await fireEvent.press(await screen.findByTestId("tax-add"));
    await fireEvent.changeText(await screen.findByTestId("tax-name"), "Odd");
    await fireEvent.changeText(screen.getByTestId("tax-percent"), "101");
    await fireEvent.press(screen.getByTestId("tax-save"));
    expect(await screen.findByText("Enter an amount with up to two decimals.")).toBeTruthy();
    expect(fake.calls("POST", /tax-rates$/)).toHaveLength(0);
  });
});
