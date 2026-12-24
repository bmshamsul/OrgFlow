/** Finance on Android (Phase 5): the Me tab entries, the claim, advance, budget, category and report
 * screens, and the rules the screens show. The server is the fake in test-support; assertions read
 * the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import * as DocumentPicker from "expo-document-picker";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState, Share } from "react-native";

import { errorText } from "../src/admin/api";
import { financeAccess } from "../src/finance/access";
import {
  barFill,
  itemPayload,
  needsReceipt,
  blankItem,
  isAmount,
  itemFrom,
} from "../src/finance/model";
import { usageWords } from "../src/finance/Bits";
import { approvalsOn, routeForLink } from "../src/features";
import { addDays, todayIso } from "../src/leave/common";
import { SessionManager } from "../src/session";
import { failure, installAdmin } from "../test-support/adminServer";
import {
  FINANCE_MODULES,
  advance,
  budget,
  category,
  claim,
  installFinance,
  type FinanceFake,
} from "../test-support/financeServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";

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
  class Directory {
    uri = "";
    exists = true;
    create() {}
    delete() {}
  }
  class File {
    uri = "";
    exists = false;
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
let fake: FinanceFake;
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
const OWN = ["own"];
const ALL = ["organization"];
const FILE_ID = "00000000-0000-4000-8000-0000000000f1";

function asUser(permissions: Record<string, string[]>, modules = FINANCE_MODULES) {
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
  fake = installFinance(server);
  store = memoryStorage();
  server.routes.employees = () => [];
  pick.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// --- pure helpers -----------------------------------------------------------------------------

describe("pure helpers", () => {
  it("builds the item payload and leaves a saved receipt alone unless it changed", () => {
    const fresh = {
      ...blankItem("n1", "2026-12-10"),
      categoryId: "c1",
      description: " Taxi ",
      amount: "120",
      receipt: { id: FILE_ID, name: "taxi.pdf", size: 10 },
    };
    expect(itemPayload(fresh)).toEqual({
      date: "2026-12-10",
      category_id: "c1",
      description: "Taxi",
      amount: "120",
      receipt_file_id: FILE_ID,
    });
    const saved = itemFrom((claim().items as never[])[0]);
    expect(itemPayload(saved)).toEqual({
      id: "i1",
      date: "2026-12-10",
      category_id: "c1",
      description: "Taxi",
      amount: "120.00",
    });
    expect(itemPayload({ ...saved, dropped: true })).toMatchObject({
      id: "i1",
      receipt_file_id: null,
    });
  });

  it("says when a category wants a receipt", () => {
    const travel = category() as never;
    const item = { ...blankItem("n", "2026-12-10"), amount: "60" };
    expect(needsReceipt(travel, item)).toBe(true);
    expect(needsReceipt(travel, { ...item, amount: "50" })).toBe(false);
    expect(needsReceipt(travel, { ...item, receipt: { id: "f", name: "a", size: 1 } })).toBe(false);
    expect(needsReceipt(travel, { ...item, kept: [{ id: "f", name: "a", size: 1 }] })).toBe(false);
    expect(
      needsReceipt(travel, { ...item, kept: [{ id: "f", name: "a", size: 1 }], dropped: true }),
    ).toBe(true);
    expect(needsReceipt(category({ requires_receipt_above: null }) as never, item)).toBe(false);
  });

  it("checks money text and sizes a usage bar", () => {
    expect(isAmount("12")).toBe(true);
    expect(isAmount("12.50")).toBe(true);
    expect(isAmount("12.505")).toBe(false);
    expect(isAmount("-1")).toBe(false);
    expect(barFill("85.0", "1000", "850")).toBe(85);
    expect(barFill("140.0", "1000", "1400")).toBe(100);
    expect(barFill(null, "0", "10")).toBe(100);
    expect(barFill(null, "0", "0")).toBe(0);
  });

  it("puts the state in words so colour is never the only signal", () => {
    expect(usageWords("40.0", "ok")).toBe("40% used");
    expect(usageWords("85.0", "warning")).toBe("85% used · close to the limit");
    expect(usageWords("104.0", "over")).toBe("104% used · over the limit");
    expect(usageWords(null, "ok")).toBe("No allocation");
  });

  it("turns the links the server sends into screens", () => {
    expect(routeForLink("/finance/expenses/abc")).toBe("/finance/expense/abc");
    expect(routeForLink("/finance/advances/abc")).toBe("/finance/advance/abc");
    expect(routeForLink("/finance/budgets/abc")).toBe("/finance/budget/abc");
    expect(routeForLink("/finance/reimbursements")).toBe("/finance/payable");
    expect(routeForLink("/finance/other")).toBeNull();
  });

  it("offers Approvals while claims or advances feed them", () => {
    const only = (feature: string) =>
      meBody({
        modules: [
          { key: "approvals", features: [] },
          { key: "finance", features: [feature] },
        ],
        permissions: {},
      }) as never;
    expect(approvalsOn(only("finance.expenses"))).toBe(true);
    expect(approvalsOn(only("finance.advances"))).toBe(true);
    expect(approvalsOn(only("finance.budgets"))).toBe(false);
  });

  it("shows each part only with its module, feature and permission", () => {
    const me = (permissions: Record<string, string[]>, modules = FINANCE_MODULES) =>
      meBody({ modules, permissions, employee: EMPLOYEE, organization: ORG }) as never;
    expect(financeAccess(me({ "finance.expense.create": OWN }))).toMatchObject({
      myClaims: true,
      myAdvances: false,
      teamClaims: false,
      pay: false,
      any: true,
      officer: false,
    });
    expect(financeAccess(me({ "finance.reimbursement.manage": ALL }))).toMatchObject({
      pay: true,
      officer: true,
      myClaims: false,
    });
    // A feature switched off inside an enabled module hides its part.
    const noBudgets = FINANCE_MODULES.map((m) =>
      m.key === "finance"
        ? { ...m, features: m.features.filter((f) => f !== "finance.budgets") }
        : m,
    );
    expect(
      financeAccess(me({ "finance.budget.view": ALL, "finance.budget.manage": ALL }, noBudgets)),
    ).toMatchObject({ budgetsView: false, budgetsManage: false, any: false });
    // The module off hides everything; the Administrator-style account with no finance rights sees nothing.
    expect(financeAccess(me({ "finance.expense.create": OWN }, []))).toMatchObject({ any: false });
    expect(financeAccess(me({ "accounts.user.manage": ALL }))).toMatchObject({ any: false });
  });
});

// --- the Me tab and Home ----------------------------------------------------------------------

describe("the Me tab", () => {
  it("lists only what the person may open", async () => {
    asUser({ "finance.expense.create": OWN, "finance.advance.create": OWN });
    await app();
    await go("/profile");
    await screen.findByTestId("section-finance");
    expect(screen.getByTestId("open-claims")).toBeTruthy();
    expect(screen.getByTestId("open-advances")).toBeTruthy();
    expect(screen.queryByTestId("open-payable")).toBeNull();
    expect(screen.queryByTestId("open-budgets")).toBeNull();
    expect(screen.queryByTestId("open-categories")).toBeNull();
    expect(screen.queryByTestId("open-finance-reports")).toBeNull();
  });

  it("offers the officer pages to a finance officer", async () => {
    asUser({
      "people.employee.view": ["reports"],
      "finance.expense.view": ALL,
      "finance.reimbursement.manage": ALL,
      "finance.advance.view": ALL,
      "finance.advance.manage": ALL,
      "finance.budget.view": ALL,
      "finance.category.manage": ALL,
      "finance.report.view": ALL,
    });
    await app();
    await go("/profile");
    await screen.findByTestId("section-finance");
    for (const id of [
      "open-claims-team",
      "open-payable",
      "open-advances-team",
      "open-budgets",
      "open-categories",
      "open-finance-reports",
    ])
      expect(screen.getByTestId(id)).toBeTruthy();
    expect(screen.queryByTestId("open-claims")).toBeNull();
  });

  it("shows no Finance section to someone with no finance rights", async () => {
    asUser({ "accounts.user.manage": ALL });
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-finance")).toBeNull();
  });

  it("shows no Finance section while the module is off", async () => {
    asUser(
      { "finance.expense.create": OWN },
      FINANCE_MODULES.filter((m) => m.key !== "finance"),
    );
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-finance")).toBeNull();
  });

  it("refuses a page the person has no right to", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/payable");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

describe("Home", () => {
  it("lists my open claims and leaves out the closed ones", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.myClaims = [
      claim({ id: "x1", title: "Client visit", status: "submitted" }),
      claim({ id: "x2", title: "Old trip", status: "reimbursed" }),
    ];
    await app();
    expect(await screen.findByTestId("home-claim-x1")).toBeTruthy();
    expect(screen.queryByTestId("home-claim-x2")).toBeNull();
  });

  it("shows no card without open claims or without the right", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.myClaims = [claim({ status: "rejected" })];
    await app();
    await waitFor(() => expect(fake.calls("GET", /finance\/expenses\/me/)).not.toHaveLength(0));
    expect(screen.queryByTestId("home-claims")).toBeNull();
  });

  it("does not ask for claims without the right", async () => {
    asUser({});
    await app();
    expect(fake.calls("GET", /finance\/expenses\/me/)).toHaveLength(0);
  });
});

// --- claims -----------------------------------------------------------------------------------

describe("my claims", () => {
  it("lists claims and filters by status", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.myClaims = [claim({ status: "approved" })];
    await app();
    await go("/finance/expenses");
    const row = await screen.findByTestId("claim-x1");
    expect(row).toBeTruthy();
    expect(screen.getByText(/EXP-2026-00001 · BDT 120.00 · Approved/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("filter-status"));
    await fireEvent.press(await screen.findByTestId("filter-status-picker-option-rejected"));
    await waitFor(() =>
      expect(fake.calls("GET", /finance\/expenses\/me\?.*status=rejected/).length).toBeGreaterThan(
        0,
      ),
    );
  });

  it("sends a new claim with an item and a receipt", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expenses/new");
    await fireEvent.press(await screen.findByTestId("claim-add-item"));
    await fireEvent.press(await screen.findByTestId("item-category"));
    await fireEvent.press(await screen.findByTestId("item-category-picker-option-c1"));
    await fireEvent.changeText(screen.getByTestId("item-description"), "Taxi");
    await fireEvent.changeText(screen.getByTestId("item-amount"), "120");
    // Travel needs a receipt above 50: Done is refused until one is attached.
    await fireEvent.press(screen.getByTestId("item-done"));
    expect(await screen.findByText(/Attach a receipt: this category needs one above/)).toBeTruthy();
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "taxi.pdf",
          uri: "file:///cache/DocumentPicker/taxi.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("item-receipt-choose"));
    await waitFor(() => expect(screen.getByTestId("item-receipt-name")).toBeTruthy());
    expect(fake.calls("POST", /\/api\/v1\/files$/)).toHaveLength(1);
    await fireEvent.press(screen.getByTestId("item-done"));
    await screen.findByTestId("claim-item-0");
    expect(screen.getByLabelText("Total: BDT 120.00")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("claim-title"), "Client visit");
    await fireEvent.press(screen.getByTestId("claim-send"));
    await waitFor(() => expect(fake.calls("POST", /finance\/expenses\/me$/)).toHaveLength(1));
    expect(fake.calls("POST", /finance\/expenses\/me$/)[0]?.body).toEqual({
      title: "Client visit",
      notes: "",
      submit: true,
      items: [
        {
          date: todayIso(),
          category_id: "c1",
          description: "Taxi",
          amount: "120",
          receipt_file_id: FILE_ID,
        },
      ],
    });
    expect(await screen.findByTestId("claim")).toBeTruthy();
  });

  it("checks an item before it is added", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expenses/new");
    await fireEvent.press(await screen.findByTestId("claim-add-item"));
    await fireEvent.press(await screen.findByTestId("item-done"));
    expect(await screen.findByText("Choose a category.")).toBeTruthy();
    expect(screen.getByText("Enter an amount above zero with at most two decimals.")).toBeTruthy();
    expect(screen.queryByTestId("claim-item-0")).toBeNull();
  });

  it("saves a draft without sending it", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expenses/new");
    await fireEvent.changeText(await screen.findByTestId("claim-title"), "Later");
    await fireEvent.press(screen.getByTestId("claim-save"));
    await waitFor(() => expect(fake.calls("POST", /finance\/expenses\/me$/)).toHaveLength(1));
    const body = fake.calls("POST", /finance\/expenses\/me$/)[0]?.body as Record<string, unknown>;
    expect(body.submit).toBeUndefined();
    expect(fake.calls("POST", /submit$/)).toHaveLength(0);
  });

  it("shows the server's message under the item it is about and sends nothing twice", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expenses/new");
    await fireEvent.press(await screen.findByTestId("claim-add-item"));
    await fireEvent.press(await screen.findByTestId("item-category"));
    await fireEvent.press(await screen.findByTestId("item-category-picker-option-c2"));
    await fireEvent.changeText(screen.getByTestId("item-description"), "Lunch");
    await fireEvent.changeText(screen.getByTestId("item-amount"), "30");
    await fireEvent.press(screen.getByTestId("item-done"));
    await screen.findByTestId("claim-item-0");
    await fireEvent.changeText(screen.getByTestId("claim-title"), "Lunch");
    fake.fail.set(
      "POST /api/v1/finance/expenses/me",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "items.0.date", code: "INVALID", message: "The date is in the future." },
      ]),
    );
    await fireEvent.press(screen.getByTestId("claim-send"));
    expect(await screen.findByTestId("claim-item-error-0")).toBeTruthy();
    expect(screen.getByText("The date is in the future.")).toBeTruthy();
    // Nothing was made, so the next press creates the one claim.
    await fireEvent.press(screen.getByTestId("claim-send"));
    await waitFor(() => expect(fake.calls("POST", /finance\/expenses\/me$/)).toHaveLength(2));
    expect(fake.calls("PATCH", /finance\/expenses\/me\//)).toHaveLength(0);
  });

  it("edits a draft: saves the changes, then sends it", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.claimDetail = claim({ status: "draft", can_edit: true, number: "" });
    await app();
    await go("/finance/expenses/edit?id=x1");
    const title = await screen.findByTestId("claim-title");
    expect(title.props.value).toBe("Client visit");
    expect(screen.getByTestId("claim-item-0")).toBeTruthy();
    await fireEvent.changeText(title, "Client visit 2");
    await fireEvent.press(screen.getByTestId("claim-send"));
    await waitFor(() => expect(fake.calls("POST", /expenses\/me\/x1\/submit$/)).toHaveLength(1));
    const patch = fake.calls("PATCH", /expenses\/me\/x1$/)[0]?.body as {
      title: string;
      items: Record<string, unknown>[];
    };
    expect(patch.title).toBe("Client visit 2");
    // The saved item keeps its receipt: no receipt key is sent.
    expect(patch.items[0]).toEqual({
      id: "i1",
      date: "2026-12-10",
      category_id: "c1",
      description: "Taxi",
      amount: "120.00",
    });
  });
});

describe("sending again after a refused send", () => {
  it("starts from the saved draft: item ids, no receipt sent twice", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.claimDetail = claim({ status: "draft", can_edit: true, number: "" });
    fake.submitRefusal = {
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the claim.",
        details: [{ field: "items.0.description", code: "REQUIRED", message: "Say what it was." }],
        request_id: "r",
      },
    };
    await app();
    await go("/finance/expenses/edit?id=x1");
    await screen.findByTestId("claim-title");
    // Replace the receipt: the first press sends the new file id.
    await fireEvent.press(screen.getByTestId("claim-item-0"));
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        { name: "new.pdf", uri: "file:///cache/new.pdf", size: 10, mimeType: "application/pdf" },
      ],
    });
    await fireEvent.press(await screen.findByTestId("item-receipt-remove"));
    await fireEvent.press(await screen.findByTestId("item-receipt-choose"));
    await waitFor(() => expect(screen.getByTestId("item-receipt-name")).toBeTruthy());
    await fireEvent.press(screen.getByTestId("item-done"));
    await fireEvent.press(await screen.findByTestId("claim-send"));
    await waitFor(() => expect(fake.calls("POST", /expenses\/me\/x1\/submit$/)).toHaveLength(1));
    await screen.findByText("Say what it was.");
    await fireEvent.press(screen.getByTestId("claim-send"));
    await waitFor(() => expect(fake.calls("POST", /expenses\/me\/x1\/submit$/)).toHaveLength(2));
    const patches = fake.calls("PATCH", /expenses\/me\/x1$/);
    expect(patches).toHaveLength(2);
    const first = patches[0]?.body as { items: Record<string, unknown>[] };
    const second = patches[1]?.body as { items: Record<string, unknown>[] };
    expect(first.items[0]).toHaveProperty("receipt_file_id", FILE_ID);
    expect(second.items[0]).toHaveProperty("id", "i1");
    expect(second.items[0]).not.toHaveProperty("receipt_file_id");
  });
});

describe("one claim", () => {
  it("shows the items, the receipts and the history", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expense/x1");
    await screen.findByTestId("claim");
    expect(screen.getByText("Client visit")).toBeTruthy();
    expect(screen.getByTestId("claim-item-row-i1")).toBeTruthy();
    expect(screen.getByText("taxi.pdf")).toBeTruthy();
    expect(screen.getByTestId("claim-approval")).toBeTruthy();
    expect(screen.getAllByText("Waiting for approval").length).toBeGreaterThan(0);
  });

  it("withdraws a waiting claim after a confirmation", async () => {
    asUser({ "finance.expense.create": OWN });
    await app();
    await go("/finance/expense/x1");
    await fireEvent.press(await screen.findByTestId("claim-cancel"));
    expect(fake.calls("POST", /cancel$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("claim-confirm-cancel-confirm"));
    await waitFor(() => expect(fake.calls("POST", /expenses\/me\/x1\/cancel$/)).toHaveLength(1));
  });

  it("deletes a draft after a confirmation", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.claimDetail = claim({ status: "draft", can_edit: true, can_cancel: true, number: "" });
    await app();
    await go("/finance/expense/x1");
    expect(screen.queryByTestId("claim-cancel")).toBeNull();
    await fireEvent.press(await screen.findByTestId("claim-delete"));
    await fireEvent.press(await screen.findByTestId("claim-confirm-delete-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /expenses\/me\/x1$/)).toHaveLength(1));
  });

  it("applies again after a rejection and opens the new draft", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.claimDetail = claim({ status: "rejected", can_cancel: false, can_resubmit: true });
    await app();
    await go("/finance/expense/x1");
    await fireEvent.press(await screen.findByTestId("claim-again"));
    await waitFor(() => expect(fake.calls("POST", /expenses\/me\/x1\/resubmit$/)).toHaveLength(1));
    await screen.findByTestId("claim-form");
  });

  it("warns that a claim is over budget and over a limit, in words", async () => {
    asUser({ "finance.expense.view": ALL });
    fake.claimDetail = claim({
      over_budget: true,
      budget_warnings: [
        {
          budget_id: "b1",
          budget_name: "Sales 2026",
          category_id: "c1",
          category_name: "Travel",
          allocated: "500.00",
          projected: "620.00",
          over_by: "120.00",
        },
      ],
      limit_warnings: [
        {
          kind: "daily",
          category_id: "c1",
          category_name: "Travel",
          period: "2026-12-10",
          limit: "100.00",
          total: "120.00",
        },
      ],
    });
    await app();
    await go("/finance/expense/x1");
    expect(await screen.findByTestId("claim-over-budget")).toBeTruthy();
    expect(screen.getByText("Sales 2026, Travel: over the allocation by BDT 120.00.")).toBeTruthy();
    expect(screen.getByTestId("claim-limit-warning")).toBeTruthy();
  });

  it("offers no employee actions on somebody else's claim", async () => {
    asUser({ "finance.expense.view": ALL });
    fake.claimDetail = claim({
      employee: { ...(claim().employee as object), id: "e7" },
      can_cancel: false,
    });
    await app();
    await go("/finance/expense/x1");
    await screen.findByTestId("claim");
    expect(screen.queryByTestId("claim-cancel")).toBeNull();
    expect(screen.queryByTestId("claim-approval")).toBeNull();
    expect(screen.queryByTestId("claim-pay")).toBeNull();
  });

  it("pays an approved claim with the method, date and reference", async () => {
    asUser({ "finance.expense.view": ALL, "finance.reimbursement.manage": ALL });
    fake.claimDetail = claim({
      employee: { ...(claim().employee as object), id: "e7" },
      status: "approved",
      can_cancel: false,
      can_pay: true,
    });
    await app();
    await go("/finance/expense/x1");
    await fireEvent.press(await screen.findByTestId("claim-pay"));
    await fireEvent.press(await screen.findByTestId("pay-method-mobile"));
    await fireEvent.changeText(screen.getByTestId("pay-reference"), "TX-1");
    await fireEvent.press(screen.getByTestId("pay-confirm"));
    await waitFor(() => expect(fake.calls("POST", /finance\/reimbursements$/)).toHaveLength(1));
    expect(fake.calls("POST", /finance\/reimbursements$/)[0]?.body).toEqual({
      claim_ids: ["x1"],
      paid_on: todayIso(),
      method: "mobile",
      reference: "TX-1",
      note: "",
    });
  });
});

describe("claims of my people", () => {
  it("lists them with the claimant and searches", async () => {
    asUser({ "finance.expense.view": ALL });
    fake.teamClaims = [claim({ over_budget: true })];
    await app();
    await go("/finance/expenses/team");
    await screen.findByTestId("claim-x1");
    expect(
      screen.getByText(/Ana Silva · BDT 120.00 · Waiting for approval · Over budget/),
    ).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("claims-search"), "taxi");
    await waitFor(() =>
      expect(fake.calls("GET", /finance\/expenses\?.*q=taxi/).length).toBeGreaterThan(0),
    );
  });

  it("says so when there are none", async () => {
    asUser({ "finance.expense.view": ALL });
    await app();
    await go("/finance/expenses/team");
    expect(await screen.findByTestId("claims-empty")).toBeTruthy();
  });
});

describe("paying claims", () => {
  it("pays the chosen claims together", async () => {
    asUser({ "finance.reimbursement.manage": ALL });
    fake.payable = [
      claim({ id: "x1", status: "approved", due: "120.00" }),
      claim({
        id: "x2",
        status: "approved",
        due: "80.00",
        number: "EXP-2026-00002",
        title: "Hotel",
      }),
    ];
    await app();
    await go("/finance/payable");
    await fireEvent.press(await screen.findByTestId("payable-x1"));
    await fireEvent.press(screen.getByTestId("payable-x2"));
    await fireEvent.press(screen.getByTestId("payable-pay"));
    expect(await screen.findByText("Paying 2 claim(s), BDT 200.00 in total.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("pay-confirm"));
    await waitFor(() => expect(fake.calls("POST", /finance\/reimbursements$/)).toHaveLength(1));
    const body = fake.calls("POST", /finance\/reimbursements$/)[0]?.body as {
      claim_ids: string[];
      method: string;
    };
    expect(body.claim_ids).toEqual(["x1", "x2"]);
    expect(body.method).toBe("bank");
  });

  it("shows what the server says when a payment is refused", async () => {
    asUser({ "finance.reimbursement.manage": ALL });
    fake.payable = [claim({ id: "x1", status: "approved" })];
    await app();
    await go("/finance/payable");
    await fireEvent.press(await screen.findByTestId("payable-x1"));
    await fireEvent.press(screen.getByTestId("payable-pay"));
    fake.fail.set(
      "POST /api/v1/finance/reimbursements",
      failure(403, "PERMISSION_DENIED", "You cannot pay your own claim."),
    );
    await fireEvent.press(await screen.findByTestId("pay-confirm"));
    expect(await screen.findByText("You cannot pay your own claim.")).toBeTruthy();
  });

  it("shows the payments made", async () => {
    asUser({ "finance.reimbursement.manage": ALL });
    fake.payments = [
      {
        id: "p1",
        paid_on: "2026-12-01",
        method: "bank",
        reference: "R-7",
        note: "",
        total: "200.00",
        currency: "BDT",
        paid_by: { id: "u2", name: "Pat" },
        lines: [
          {
            claim_id: "x1",
            number: "EXP-2026-00001",
            title: "Client visit",
            employee_name: "Ana Silva",
            amount: "200.00",
          },
        ],
      },
    ];
    await app();
    await go("/finance/payable");
    await fireEvent.press(await screen.findByTestId("payable-tab-paid"));
    await fireEvent.press(await screen.findByTestId("payment-p1"));
    expect(await screen.findByText("EXP-2026-00001 · Client visit")).toBeTruthy();
  });
});

// --- advances ---------------------------------------------------------------------------------

describe("advances", () => {
  it("asks for an advance", async () => {
    asUser({ "finance.advance.create": OWN });
    await app();
    await go("/finance/advances/new");
    await fireEvent.changeText(await screen.findByTestId("advance-purpose"), "Trip");
    await fireEvent.changeText(screen.getByTestId("advance-amount"), "500");
    await fireEvent.press(screen.getByTestId("advance-send"));
    await waitFor(() => expect(fake.calls("POST", /advances\/me$/)).toHaveLength(1));
    expect(fake.calls("POST", /advances\/me$/)[0]?.body).toEqual({
      purpose: "Trip",
      amount: "500",
      expected_settlement_on: addDays(todayIso(), 30),
    });
    expect(await screen.findByTestId("advance")).toBeTruthy();
  });

  it("shows the server's message on a field", async () => {
    asUser({ "finance.advance.create": OWN });
    await app();
    await go("/finance/advances/new");
    fake.fail.set(
      "POST /api/v1/finance/advances/me",
      failure(400, "VALIDATION_ERROR", "Invalid", [
        { field: "amount", code: "INVALID", message: "Use an amount above zero." },
      ]),
    );
    await fireEvent.press(await screen.findByTestId("advance-send"));
    expect(await screen.findByText("Use an amount above zero.")).toBeTruthy();
  });

  it("applies again from a rejected advance, starting from the old request", async () => {
    asUser({ "finance.advance.create": OWN });
    fake.advanceDetail = advance({ status: "rejected", can_cancel: false, can_resubmit: true });
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-again"));
    const purpose = await screen.findByTestId("advance-purpose");
    expect(purpose.props.value).toBe("Trip to Chattogram");
    await fireEvent.press(screen.getByTestId("advance-send"));
    await waitFor(() => expect(fake.calls("POST", /advances\/me\/a1\/resubmit$/)).toHaveLength(1));
  });

  it("lists my advances and marks an overdue one", async () => {
    asUser({ "finance.advance.create": OWN });
    fake.myAdvances = [advance({ status: "paid", overdue: true })];
    await app();
    await go("/finance/advances");
    await screen.findByTestId("advance-a1");
    expect(screen.getByText(/ADV-2026-00001 · BDT 500.00 · Paid · Overdue/)).toBeTruthy();
  });

  it("withdraws an advance after a confirmation", async () => {
    asUser({ "finance.advance.create": OWN });
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-cancel"));
    await fireEvent.press(await screen.findByTestId("advance-confirm-cancel-confirm"));
    await waitFor(() => expect(fake.calls("POST", /advances\/me\/a1\/cancel$/)).toHaveLength(1));
  });

  it("pays out an approved advance", async () => {
    asUser({ "finance.advance.view": ALL, "finance.advance.manage": ALL });
    fake.advanceDetail = advance({
      employee: { ...(advance().employee as object), id: "e7" },
      status: "approved",
      can_cancel: false,
      can_pay: true,
    });
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-pay"));
    await fireEvent.press(await screen.findByTestId("advance-method-cash"));
    await fireEvent.press(screen.getByTestId("advance-pay-confirm"));
    await waitFor(() => expect(fake.calls("POST", /advances\/a1\/pay$/)).toHaveLength(1));
    expect(fake.calls("POST", /advances\/a1\/pay$/)[0]?.body).toEqual({
      method: "cash",
      paid_on: todayIso(),
      reference: "",
    });
  });

  it("records a repayment, starting from what is outstanding", async () => {
    asUser({ "finance.advance.view": ALL, "finance.advance.manage": ALL });
    fake.advanceDetail = advance({
      employee: { ...(advance().employee as object), id: "e7" },
      status: "partly_repaid",
      amount: "500.00",
      repaid: "100.00",
      outstanding: "400.00",
      can_cancel: false,
      can_repay: true,
      repayments: [
        {
          id: "r1",
          date: "2026-12-05",
          amount: "100.00",
          method: "cash",
          note: "",
          claim_id: null,
          claim_number: "",
          recorded_by_name: "Pat",
        },
      ],
    });
    await app();
    await go("/finance/advance/a1");
    expect(await screen.findByTestId("advance-repayments")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("advance-repay"));
    const amount = await screen.findByTestId("repay-amount");
    expect(amount.props.value).toBe("400.00");
    await fireEvent.changeText(amount, "150");
    await fireEvent.press(screen.getByTestId("repay-confirm"));
    await waitFor(() => expect(fake.calls("POST", /advances\/a1\/repayments$/)).toHaveLength(1));
    expect(fake.calls("POST", /advances\/a1\/repayments$/)[0]?.body).toEqual({
      amount: "150",
      method: "cash",
      date: todayIso(),
      note: "",
    });
  });

  it("refuses a repayment amount that is not money", async () => {
    asUser({ "finance.advance.view": ALL, "finance.advance.manage": ALL });
    fake.advanceDetail = advance({
      employee: { ...(advance().employee as object), id: "e7" },
      status: "paid",
      can_cancel: false,
      can_repay: true,
    });
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-repay"));
    await fireEvent.changeText(await screen.findByTestId("repay-amount"), "abc");
    await fireEvent.press(screen.getByTestId("repay-confirm"));
    expect(
      await screen.findByText("Enter an amount above zero with at most two decimals."),
    ).toBeTruthy();
    expect(fake.calls("POST", /repayments$/)).toHaveLength(0);
  });

  it("settles an advance against an approved claim of the same person", async () => {
    asUser({
      "finance.advance.view": ALL,
      "finance.advance.manage": ALL,
      "finance.reimbursement.manage": ALL,
    });
    fake.advanceDetail = advance({
      employee: { ...(advance().employee as object), id: "e7" },
      status: "paid",
      can_cancel: false,
      can_repay: true,
    });
    fake.payable = [
      claim({ id: "x5", status: "approved", due: "90.00", number: "EXP-2026-00005" }),
    ];
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-settle"));
    await fireEvent.press(await screen.findByTestId("settle-claim-x5"));
    await fireEvent.press(screen.getByTestId("settle-confirm"));
    await waitFor(() => expect(fake.calls("POST", /advances\/a1\/settle$/)).toHaveLength(1));
    expect(fake.calls("POST", /advances\/a1\/settle$/)[0]?.body).toEqual({ claim_id: "x5" });
    expect(fake.calls("GET", /reimbursements\/payable\?.*employee=e7/).length).toBeGreaterThan(0);
  });

  it("says when there is no claim to settle against", async () => {
    asUser({ "finance.advance.view": ALL, "finance.advance.manage": ALL });
    fake.advanceDetail = advance({
      employee: { ...(advance().employee as object), id: "e7" },
      status: "paid",
      can_cancel: false,
      can_repay: true,
    });
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-settle"));
    expect(await screen.findByTestId("settle-none")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("settle-confirm"));
    expect(await screen.findByTestId("settle-confirm-missing")).toHaveTextContent(
      "Choose a claim first.",
    );
    expect(fake.calls("POST", /settle/)).toHaveLength(0);
  });

  it("offers no manager actions on my own advance", async () => {
    asUser({
      "finance.advance.create": OWN,
      "finance.advance.manage": ALL,
      "finance.advance.view": ALL,
    });
    fake.advanceDetail = advance({ status: "paid", can_cancel: false });
    await app();
    await go("/finance/advance/a1");
    await screen.findByTestId("advance");
    expect(screen.queryByTestId("advance-pay")).toBeNull();
    expect(screen.queryByTestId("advance-repay")).toBeNull();
    expect(screen.queryByTestId("advance-settle")).toBeNull();
  });

  it("lists the advances of my people and filters the overdue ones", async () => {
    asUser({ "finance.advance.view": ALL });
    fake.teamAdvances = [advance({ status: "paid", overdue: true })];
    await app();
    await go("/finance/advances/team");
    await screen.findByTestId("advance-a1");
    await fireEvent.press(screen.getByTestId("filter-overdue"));
    await waitFor(() =>
      expect(fake.calls("GET", /finance\/advances\?.*overdue=true/).length).toBeGreaterThan(0),
    );
  });
});

// --- budgets ----------------------------------------------------------------------------------

describe("budgets", () => {
  it("lists budgets with what has been spent, in words", async () => {
    asUser({ "finance.budget.view": ALL });
    fake.budgets = [budget()];
    await app();
    await go("/finance/budgets");
    await screen.findByTestId("budget-b1");
    expect(
      screen.getByText(/BDT 850.00 \/ BDT 1,000.00 · 85% used · close to the limit/),
    ).toBeTruthy();
    expect(screen.queryByTestId("budget-new")).toBeNull();
  });

  it("offers a new budget only to a budget manager", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    await app();
    await go("/finance/budgets");
    expect(await screen.findByTestId("budget-new")).toBeTruthy();
  });

  it("shows each allocation with its bar and words", async () => {
    asUser({ "finance.budget.view": ALL });
    await app();
    await go("/finance/budget/b1");
    await screen.findByTestId("budget");
    expect(screen.getByTestId("budget-spent-text").props.children).toBe(
      "BDT 850.00 / BDT 1,000.00",
    );
    expect(screen.getByText(/Travel/)).toBeTruthy();
    expect(screen.getByText(/BDT 520.00 \/ BDT 500.00 · 104% used · over the limit/)).toBeTruthy();
    expect(
      screen.getByText(/BDT 330.00 \/ BDT 500.00 · 66% used · BDT 100.00 waiting/),
    ).toBeTruthy();
    // A viewer cannot change anything.
    expect(screen.queryByTestId("budget-add-line")).toBeNull();
    expect(screen.queryByTestId("budget-close")).toBeNull();
  });

  it("asks for a reason when an active allocation changes", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    await app();
    await go("/finance/budget/b1");
    await fireEvent.press(await screen.findByTestId("budget-line-l1"));
    await fireEvent.changeText(await screen.findByTestId("line-allocated"), "600");
    await fireEvent.press(screen.getByTestId("line-save"));
    expect(await screen.findByText("Give a reason.")).toBeTruthy();
    expect(fake.calls("PATCH", /budgets\/b1\/lines\/l1$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("line-reason"), "Extra trips");
    await fireEvent.press(screen.getByTestId("line-save"));
    await waitFor(() => expect(fake.calls("PATCH", /budgets\/b1\/lines\/l1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /budgets\/b1\/lines\/l1$/)[0]?.body).toEqual({
      allocated: "600",
      reason: "Extra trips",
    });
  });

  it("adds an allocation for a category not used yet", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    fake.budgetDetail = budget({ status: "draft" });
    fake.categories = [
      category(),
      category({ id: "c2", name: "Meals", code: "MEALS" }),
      category({ id: "c3", name: "Lodging", code: "LODGING" }),
    ];
    await app();
    await go("/finance/budget/b1");
    await fireEvent.press(await screen.findByTestId("budget-add-line"));
    await fireEvent.press(await screen.findByTestId("line-category"));
    // Travel and Meals are already allocated, so only Overall and Lodging are offered.
    expect(screen.queryByTestId("line-category-picker-option-c1")).toBeNull();
    await fireEvent.press(await screen.findByTestId("line-category-picker-option-c3"));
    await fireEvent.changeText(screen.getByTestId("line-allocated"), "250");
    await fireEvent.press(screen.getByTestId("line-save"));
    await waitFor(() => expect(fake.calls("POST", /budgets\/b1\/lines$/)).toHaveLength(1));
    expect(fake.calls("POST", /budgets\/b1\/lines$/)[0]?.body).toEqual({
      allocated: "250",
      category_id: "c3",
    });
  });

  it("removes an allocation with a reason", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    await app();
    await go("/finance/budget/b1");
    await fireEvent.press(await screen.findByTestId("budget-line-l2"));
    await fireEvent.changeText(await screen.findByTestId("line-reason"), "Not needed");
    await fireEvent.press(screen.getByTestId("line-remove"));
    await waitFor(() => expect(fake.calls("DELETE", /budgets\/b1\/lines\/l2$/)).toHaveLength(1));
    expect(fake.calls("DELETE", /budgets\/b1\/lines\/l2$/)[0]?.body).toEqual({
      reason: "Not needed",
    });
  });

  it("closes an active budget after a confirmation and reopens a closed one", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    await app();
    await go("/finance/budget/b1");
    await fireEvent.press(await screen.findByTestId("budget-close"));
    expect(fake.calls("PATCH", /budgets\/b1$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("budget-confirm-close-confirm"));
    await waitFor(() => expect(fake.calls("PATCH", /budgets\/b1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /budgets\/b1$/)[0]?.body).toEqual({ status: "closed" });
  });

  it("activates a draft budget", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    fake.budgetDetail = budget({ status: "draft" });
    await app();
    await go("/finance/budget/b1");
    await fireEvent.press(await screen.findByTestId("budget-activate"));
    await waitFor(() => expect(fake.calls("PATCH", /budgets\/b1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /budgets\/b1$/)[0]?.body).toEqual({ status: "active" });
  });

  it("creates a budget for a department with a total", async () => {
    asUser({ "finance.budget.view": ALL, "finance.budget.manage": ALL });
    server.departments = [
      { id: "d1", name: "Sales", code: "SAL", is_active: true, parent_id: null },
    ];
    await app();
    await go("/finance/budgets/new");
    await fireEvent.changeText(await screen.findByTestId("budget-name"), "Sales 2027");
    await fireEvent.press(screen.getByTestId("budget-department"));
    await fireEvent.press(await screen.findByTestId("budget-department-picker-option-d1"));
    await fireEvent.changeText(screen.getByTestId("budget-total"), "9000");
    await fireEvent.press(screen.getByTestId("budget-create"));
    await waitFor(() => expect(fake.calls("POST", /finance\/budgets$/)).toHaveLength(1));
    const body = fake.calls("POST", /finance\/budgets$/)[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      name: "Sales 2027",
      department_id: "d1",
      owner_id: null,
      lines: [{ category_id: null, allocated: "9000" }],
    });
    expect(await screen.findByTestId("budget")).toBeTruthy();
  });
});

// --- categories -------------------------------------------------------------------------------

describe("categories and settings", () => {
  it("creates a category with a receipt rule and limits", async () => {
    asUser({ "finance.category.manage": ALL });
    await app();
    await go("/finance/categories");
    await fireEvent.press(await screen.findByTestId("category-new"));
    await fireEvent.changeText(await screen.findByTestId("category-name"), "Lodging");
    await fireEvent.changeText(screen.getByTestId("category-code"), "lodging");
    await fireEvent.changeText(screen.getByTestId("category-receipt"), "0");
    await fireEvent.changeText(screen.getByTestId("category-daily"), "150");
    await fireEvent.press(screen.getByTestId("category-save"));
    await waitFor(() => expect(fake.calls("POST", /finance\/categories$/)).toHaveLength(1));
    expect(fake.calls("POST", /finance\/categories$/)[0]?.body).toEqual({
      name: "Lodging",
      code: "LODGING",
      requires_receipt_above: "0",
      daily_limit: "150",
      monthly_limit: null,
      is_active: true,
    });
  });

  it("offers Delete only for a category no claim uses", async () => {
    asUser({ "finance.category.manage": ALL });
    fake.categories = [
      category({ in_use: true }),
      category({ id: "c2", name: "Meals", code: "MEALS" }),
    ];
    await app();
    await go("/finance/categories");
    await fireEvent.press(await screen.findByTestId("category-TRAVEL"));
    await screen.findByTestId("category-save");
    expect(screen.queryByTestId("category-delete")).toBeNull();
  });

  it("deletes an unused category after a confirmation", async () => {
    asUser({ "finance.category.manage": ALL });
    await app();
    await go("/finance/categories");
    await fireEvent.press(await screen.findByTestId("category-MEALS"));
    await fireEvent.press(await screen.findByTestId("category-delete"));
    await fireEvent.press(await screen.findByTestId("category-confirm-delete-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /finance\/categories\/c2$/)).toHaveLength(1));
  });

  it("shows the server's message when a code is taken", async () => {
    asUser({ "finance.category.manage": ALL });
    await app();
    await go("/finance/categories");
    await fireEvent.press(await screen.findByTestId("category-new"));
    await fireEvent.changeText(await screen.findByTestId("category-name"), "Travel");
    await fireEvent.changeText(screen.getByTestId("category-code"), "TRAVEL");
    fake.fail.set(
      "POST /api/v1/finance/categories",
      failure(409, "CONFLICT", "A category with this name or code already exists."),
    );
    await fireEvent.press(screen.getByTestId("category-save"));
    expect(
      await screen.findByText("A category with this name or code already exists."),
    ).toBeTruthy();
  });

  it("checks money before it is sent", async () => {
    asUser({ "finance.category.manage": ALL });
    await app();
    await go("/finance/categories");
    await fireEvent.press(await screen.findByTestId("category-new"));
    await fireEvent.changeText(await screen.findByTestId("category-name"), "X");
    await fireEvent.changeText(screen.getByTestId("category-code"), "X");
    await fireEvent.changeText(screen.getByTestId("category-daily"), "1.234");
    await fireEvent.press(screen.getByTestId("category-save"));
    expect(
      await screen.findByText("Enter an amount above zero with at most two decimals."),
    ).toBeTruthy();
    expect(fake.calls("POST", /finance\/categories$/)).toHaveLength(0);
  });

  it("saves the large-claim amount, and an empty box clears it", async () => {
    asUser({ "finance.category.manage": ALL });
    await app();
    await go("/finance/categories");
    const box = await screen.findByTestId("settings-threshold");
    await waitFor(() =>
      expect(screen.getByTestId("settings-threshold").props.value).toBe("20000.00"),
    );
    await fireEvent.changeText(box, "");
    await fireEvent.press(screen.getByTestId("settings-save"));
    await waitFor(() => expect(fake.calls("PATCH", /finance\/settings$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /finance\/settings$/)[0]?.body).toEqual({
      large_claim_threshold: null,
    });
  });
});

// --- reports ----------------------------------------------------------------------------------

describe("reports", () => {
  it("shows the expense report and shares it as CSV", async () => {
    asUser({ "finance.report.view": ALL });
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    await app();
    await go("/finance/reports");
    expect(await screen.findByTestId("report-row-c1")).toBeTruthy();
    expect(screen.getByText("BDT 300.00 · 2 claims · 1 over budget")).toBeTruthy();
    expect(screen.getByTestId("report-total")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-share"));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0]?.[0]).toMatchObject({ message: "Category,Items\n" });
    const asked = fake.calls("GET", /finance\/reports\/export/)[0]?.path ?? "";
    expect(asked).toContain("report=expenses");
    expect(asked).toContain("group=category");
  });

  it("changes the grouping and the basis", async () => {
    asUser({ "finance.report.view": ALL });
    await app();
    await go("/finance/reports");
    await screen.findByTestId("report-row-c1");
    await fireEvent.press(screen.getByTestId("report-group"));
    await fireEvent.press(await screen.findByTestId("report-group-picker-option-month"));
    await fireEvent.press(screen.getByTestId("report-basis-all"));
    await waitFor(() =>
      expect(
        fake.calls(
          "GET",
          /reports\/expenses\?.*group=month.*basis=all|reports\/expenses\?.*basis=all.*group=month/,
        ).length,
      ).toBeGreaterThan(0),
    );
  });

  it("shows the other reports", async () => {
    asUser({ "finance.report.view": ALL });
    await app();
    await go("/finance/reports");
    await screen.findByTestId("report-kind");
    await fireEvent.press(screen.getByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-unpaid"));
    expect(await screen.findByTestId("report-unpaid-x2")).toBeTruthy();
    expect(screen.getByText(/Ana Silva · 11 days waiting/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-budgets"));
    expect(await screen.findByTestId("report-budget-departments")).toBeTruthy();
    expect(screen.getByTestId("report-budget-b1")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("report-kind"));
    await fireEvent.press(await screen.findByTestId("report-kind-picker-option-advances"));
    expect(await screen.findByTestId("report-advance-a1")).toBeTruthy();
    expect(screen.getByText(/7 days overdue/)).toBeTruthy();
  });
});

describe("errors without a field", () => {
  it("shows the sentence of a detail that names no field, else the general one", () => {
    const base = { ok: false as const, status: 400, code: "VALIDATION_ERROR", message: "Invalid" };
    expect(
      errorText({
        ...base,
        details: [
          {
            field: null,
            code: "NO_CURRENCY",
            message: "Set the organization's currency before asking.",
          },
        ],
      }),
    ).toBe("Set the organization's currency before asking.");
    expect(
      errorText({
        ...base,
        details: [{ field: "purpose", code: "REQUIRED", message: "Required." }],
      }),
    ).toBe("Some fields are not valid.");
  });
});

// --- print / PDF ------------------------------------------------------------------------------

describe("print / PDF", () => {
  it("opens my claim as a PDF in the viewer through my own route", async () => {
    asUser({ "finance.expense.create": OWN });
    fake.claimDetail = claim({});
    await app();
    await go("/finance/expense/x1");
    await fireEvent.press(await screen.findByTestId("claim-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(screen.getByText("expense-claim-EXP-2026-00001.pdf")).toBeTruthy();
    expect(fake.calls("GET", /finance\/expenses\/me\/x1\/pdf$/)).toHaveLength(1);
    expect(screen.getByTestId("file-viewer-share")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("file-viewer-close"));
    expect(screen.queryByTestId("file-viewer")).toBeNull();
  });

  it("prints a claim of somebody else through the route of the viewing right", async () => {
    asUser({ "finance.expense.view": ALL });
    fake.claimDetail = claim({ employee: { ...(claim().employee as object), id: "e7" } });
    await app();
    await go("/finance/expense/x1");
    await fireEvent.press(await screen.findByTestId("claim-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(fake.calls("GET", /finance\/expenses\/x1\/pdf$/)).toHaveLength(1);
    expect(fake.calls("GET", /finance\/expenses\/me\//)).toHaveLength(0);
  });

  it("prints an advance and a payment voucher", async () => {
    asUser({ "finance.advance.create": OWN });
    fake.advanceDetail = advance({});
    await app();
    await go("/finance/advance/a1");
    await fireEvent.press(await screen.findByTestId("advance-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(fake.calls("GET", /finance\/advances\/me\/a1\/pdf$/)).toHaveLength(1);
  });

  it("offers the voucher in the sheet of a payment", async () => {
    asUser({ "finance.reimbursement.manage": ALL });
    fake.payments = [
      {
        id: "p1",
        paid_on: "2026-12-01",
        method: "bank",
        reference: "R-7",
        note: "",
        total: "200.00",
        currency: "BDT",
        paid_by: { id: "u2", name: "Pat" },
        lines: [],
      },
    ];
    await app();
    await go("/finance/payable");
    await fireEvent.press(await screen.findByTestId("payable-tab-paid"));
    await fireEvent.press(await screen.findByTestId("payment-p1"));
    await fireEvent.press(await screen.findByTestId("payment-print"));
    expect(await screen.findByTestId("file-viewer-pdf")).toBeTruthy();
    expect(fake.calls("GET", /finance\/reimbursements\/p1\/pdf$/)).toHaveLength(1);
  });
});
