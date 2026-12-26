/** Payroll on Android (Phase 3): my payslips and the PDF, the payslip-ready link, run review,
 * calculate / finalize / publish with confirmations, attendance inputs, the Pay tab of a profile
 * (salary history and change), components and structures, and the Me tab entries. The server is
 * the fake in test-support; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import * as Sharing from "expo-sharing";
import { AppState } from "react-native";

import { routeForLink } from "../src/features";
import {
  amountText,
  monthLabel,
  moneyText,
  monthInZone,
  plain,
  recentMonths,
  warningText,
} from "../src/payroll/model";
import { payrollAccess } from "../src/payroll/access";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import {
  PAY_MODULES,
  PAYSLIP_ID,
  RUN_ID,
  component,
  inputRow,
  installPayroll,
  line,
  payslip,
  run,
  salary,
  salaryChange,
  type PayrollFake,
} from "../test-support/payrollServer";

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
const mockWritten: { uri: string; bytes: number }[] = [];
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
    write(bytes: Uint8Array) {
      mockWritten.push({ uri: this.uri, bytes: bytes.byteLength });
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: PayrollFake;
let store: ReturnType<typeof memoryStorage>;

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
const PAYSLIP_PDF = "0194c4a2-8b1e-7f00-8a3c-0000000000b1";

function asUser(permissions: Record<string, string[]>, employee: object | null = EMPLOYEE) {
  server.me = meBody({ modules: PAY_MODULES, permissions, employee, organization: ORG });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async () => ({ status: 500, body: "" }),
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

const EMPLOYEE_DETAIL = {
  id: "e5",
  employee_code: "E00005",
  first_name: "Ben",
  last_name: "Okoye",
  full_name: "Ben Okoye",
  status: "active",
  job_title: "Analyst",
  department: null,
  branch: null,
  manager: null,
  work_email: "",
  work_phone: "",
  joined_on: "2026-01-01",
};

const ALL = ["organization"];
const OFFICER = {
  "payroll.run.view": ALL,
  "payroll.run.process": ALL,
  "payroll.run.finalize": ALL,
  "payroll.input.manage": ALL,
  "payroll.salary.view": ALL,
  "payroll.salary.manage": ALL,
  "payroll.component.manage": ALL,
  "payroll.structure.manage": ALL,
  "payroll.import.manage": ALL,
  "payroll.payslip.view": ALL,
  "people.employee.view": ALL,
};

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installPayroll(server);
  store = memoryStorage();
  server.routes.employees = () => [];
  server.employeeDetails.e5 = { ...EMPLOYEE_DETAIL };
  (Sharing.shareAsync as unknown as jest.Mock).mockClear();
  mockWritten.length = 0;
  fake.myPayslips = [
    payslip("2026-11"),
    payslip("2026-10", { id: "0194c4a2-8b1e-7f00-8a3c-0000000000b2", net: "50000.00" }),
  ];
});

afterEach(() => {
  jest.restoreAllMocks();
});

// --- pure helpers -------------------------------------------------------------------------------

describe("formatting and access", () => {
  it("formats money, months and days", () => {
    expect(amountText("1234.5")).toBe("1,234.50");
    expect(amountText("-5000")).toBe("-5,000.00");
    expect(amountText("")).toBe("");
    expect(moneyText("51500.00", "BDT")).toBe("BDT 51,500.00");
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(plain("2.50")).toBe("2.5");
    expect(plain("20.00")).toBe("20");
  });

  it("lists the last twelve months newest first, across a year end", () => {
    const months = recentMonths(new Date(2026, 1, 10));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-02");
    expect(months[2]).toBe("2025-12");
    expect(months[11]).toBe("2025-03");
  });

  it("counts the months in the organization's time zone, not the phone's", () => {
    const late = new Date("2031-02-28T20:00:00Z"); // already 1 March in Dhaka (UTC+6)
    expect(monthInZone(late, "Asia/Dhaka")).toBe("2031-03");
    expect(monthInZone(late, "UTC")).toBe("2031-02");
    expect(recentMonths(late, 3, "Asia/Dhaka")).toEqual(["2031-03", "2031-02", "2031-01"]);
    expect(monthInZone(late, "Not/AZone")).toMatch(/^\d{4}-\d{2}$/);
  });

  it("names the warning for a person with no attendance found", () => {
    expect(warningText("no_attendance_records")).toMatch(/No attendance was found/);
  });

  it("shows the Pay tab for the salary right or the payslip right, like the web", () => {
    const base = { modules: PAY_MODULES };
    const salary = meBody({ ...base, permissions: { "payroll.salary.view": ALL } }) as never;
    const slips = meBody({ ...base, permissions: { "payroll.payslip.view": ALL } }) as never;
    expect(payrollAccess(salary).profileTab).toBe(true);
    expect(payrollAccess(slips).profileTab).toBe(true);
    expect(payrollAccess(meBody(base) as never).profileTab).toBe(false);
  });

  it("names a warning code, including the component of a missing amount", () => {
    expect(warningText("negative_net")).toBe("Net pay is below zero.");
    expect(warningText("no_amount:HRENT")).toBe("Component HRENT has no amount.");
    expect(warningText("something_new")).toBe("something_new");
  });

  it("opens the payslip-ready link on the phone and nothing foreign", () => {
    expect(routeForLink(`/payroll/payslips/${PAYSLIP_ID}`)).toBe(`/payroll/payslip/${PAYSLIP_ID}`);
    expect(routeForLink("/payroll/payslips/")).toBeNull();
    expect(routeForLink("https://evil.example/payroll/payslips/x")).toBeNull();
  });

  it("gives everybody with an employee their own payslips and nothing else", () => {
    const me = meBody({ modules: PAY_MODULES, employee: EMPLOYEE }) as never;
    const access = payrollAccess(me);
    expect(access.mine).toBe(true);
    expect(access.officer).toBe(false);
    expect(access.runs).toBe(false);
    expect(payrollAccess(meBody({ modules: PAY_MODULES }) as never).any).toBe(false);
  });

  it("needs the feature as well as the permission", () => {
    const me = meBody({
      modules: [{ key: "payroll", features: ["payroll.payslips"] }],
      permissions: { "payroll.run.process": ALL },
    }) as never;
    expect(payrollAccess(me).runs).toBe(false);
    expect(payrollAccess(me).process).toBe(false);
  });
});

// --- payslips -----------------------------------------------------------------------------------

describe("my payslips", () => {
  it("lists the payslips by month and opens one with its breakdown", async () => {
    asUser({});
    await app();
    await go("/payroll/payslips");
    expect(await screen.findByTestId("payslip-2026-11")).toBeTruthy();
    expect(screen.getByText("November 2026")).toBeTruthy();
    expect(screen.getByText("BDT 51,500.00")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("payslip-2026-11"));
    expect(await screen.findByTestId("payslip-net")).toHaveTextContent("BDT 51,500.00");
    expect(screen.getByTestId("payslip-item-BASIC")).toBeTruthy();
    expect(screen.getByTestId("payslip-item-PF")).toBeTruthy();
    expect(screen.getByTestId("payslip-gross")).toHaveTextContent(/56,500\.00/);
    expect(screen.getByTestId("payslip-deductions")).toHaveTextContent(/5,000\.00/);
  });

  it("shows the company's fund part as information, apart from the pay", async () => {
    asUser({});
    fake.myPayslips = [
      payslip("2026-11", {
        info: [
          {
            code: "PF_CO",
            name: "Provident fund (company)",
            kind: "earning",
            amount: "2500.00",
            basis: "Fixed 2,500.00, 50% vested, not paid out",
          },
        ],
      }),
    ];
    await app();
    await go("/payroll/payslips");
    await fireEvent.press(await screen.findByTestId("payslip-2026-11"));
    expect(await screen.findByText("Employer contributions (not paid out)")).toBeTruthy();
    expect(screen.getByTestId("payslip-item-PF_CO")).toBeTruthy();
    expect(screen.getByTestId("payslip-gross")).toHaveTextContent(/56,500\.00/);
  });

  it("says so when there are no payslips", async () => {
    asUser({});
    fake.myPayslips = [];
    await app();
    await go("/payroll/payslips");
    expect(await screen.findByTestId("payslips-empty")).toBeTruthy();
  });

  it("downloads the PDF with the session and opens the share sheet", async () => {
    asUser({});
    await app();
    await go(`/payroll/payslip/${PAYSLIP_PDF}`);
    await fireEvent.press(await screen.findByTestId("payslip-open-pdf"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(mockWritten).toHaveLength(1);
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]?.[0]).toContain(
      `attachments/${PAYSLIP_PDF}/Payslip-2026-11.pdf`,
    );
    const download = server.requests.find(
      (r) => r.path === `/api/v1/payroll/payslips/${PAYSLIP_PDF}/download`,
    );
    expect(download?.headers.authorization).toMatch(/^Bearer /);
  });

  it("shows a message when the PDF cannot be downloaded", async () => {
    asUser({});
    await app();
    await go(`/payroll/payslip/${PAYSLIP_PDF}`);
    fake.fail.set(`GET /api/v1/payroll/payslips/${PAYSLIP_PDF}/download`, {
      status: 404,
      body: { error: { code: "NOT_FOUND", message: "Gone", details: [], request_id: "r" } },
    });
    await fireEvent.press(await screen.findByTestId("payslip-open-pdf"));
    expect(await screen.findByTestId("payslip-error")).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("says so when a payslip has no PDF", async () => {
    asUser({});
    fake.myPayslips = [payslip("2026-11", { file_id: null })];
    await app();
    await go(`/payroll/payslip/${PAYSLIP_PDF}`);
    expect(await screen.findByText("The PDF of this payslip is not available.")).toBeTruthy();
    expect(screen.queryByTestId("payslip-open-pdf")).toBeNull();
  });

  it("blocks the screen for a person with no employee", async () => {
    asUser({}, null);
    await app();
    await go("/payroll/payslips");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

// --- Me tab -------------------------------------------------------------------------------------

describe("the Me tab", () => {
  it("shows My payslips to an employee and no officer entries", async () => {
    asUser({});
    await app();
    await go("/profile");
    expect(await screen.findByTestId("open-payslips")).toBeTruthy();
    expect(screen.queryByTestId("open-payroll-runs")).toBeNull();
    expect(screen.queryByTestId("open-payroll-inputs")).toBeNull();
  });

  it("shows every officer entry to a payroll officer", async () => {
    asUser(OFFICER);
    await app();
    await go("/profile");
    for (const id of [
      "open-payslips",
      "open-payroll-runs",
      "open-payroll-inputs",
      "open-payroll-components",
      "open-payroll-structures",
      "open-payroll-imports",
    ])
      expect(await screen.findByTestId(id)).toBeTruthy();
  });

  it("shows no Payroll section when the module is off", async () => {
    server.me = meBody({
      modules: [{ key: "people", features: ["people.directory"] }],
      permissions: OFFICER,
      employee: EMPLOYEE,
    });
    await app();
    await go("/profile");
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-payroll")).toBeNull();
  });
});

// --- runs ---------------------------------------------------------------------------------------

describe("runs", () => {
  beforeEach(() => {
    asUser(OFFICER);
    fake.runs = [run(), run({ id: "run-2026-10", month: "2026-10", status: "finalized", can: {} })];
    fake.lines = [
      line("l1", "E00001", "Ana Silva"),
      line("l2", "E00002", "Ben Okoye", { warnings: ["negative_net"], net: "-100.00" }),
    ];
  });

  it("lists the runs with status, people and net", async () => {
    await app();
    await go("/payroll/runs");
    expect(await screen.findByTestId("payroll-run-2026-11")).toBeTruthy();
    expect(screen.getByText("November 2026")).toBeTruthy();
    expect(screen.getAllByText("2 people · Net BDT 91,000.00")).toHaveLength(2);
    expect(screen.getByText("Calculated")).toBeTruthy();
    expect(screen.getByText("Finalized")).toBeTruthy();
  });

  it("starts a run for a month that has none", async () => {
    await app();
    await go("/payroll/runs");
    await fireEvent.press(await screen.findByTestId("payroll-start-run"));
    const options = await screen.findByTestId("payroll-month-picker");
    expect(options).toBeTruthy();
    const month = recentMonths().find((m) => m !== "2026-11" && m !== "2026-10") ?? "";
    await fireEvent.press(await screen.findByTestId(`payroll-month-picker-option-${month}`));
    await waitFor(() => expect(fake.calls("POST", /payroll\/runs$/)).toHaveLength(1));
    const [year, mon] = month.split("-").map(Number);
    expect(fake.calls("POST", /payroll\/runs$/)[0]?.body).toEqual({ year, month: mon });
    expect(await screen.findByTestId("payroll-run")).toBeTruthy();
  });

  it("offers no Start button without run.process", async () => {
    asUser({ "payroll.run.view": ALL });
    await app();
    await go("/payroll/runs");
    await screen.findByTestId("payroll-run-2026-11");
    expect(screen.queryByTestId("payroll-start-run")).toBeNull();
  });

  it("shows the totals, warnings and people left out in the summary", async () => {
    fake.runDetail = run({
      warnings: ["month_not_finished"],
      skipped: [{ employee_id: "e9", code: "E00009", reason: "no_salary" }],
    });
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId("run-net")).toHaveTextContent("BDT 91,000.00");
    expect(screen.getByTestId("run-gross")).toHaveTextContent(/100,000\.00/);
    expect(screen.getByText("The month has not ended yet.")).toBeTruthy();
    expect(screen.getByText("E00009: No salary in force")).toBeTruthy();
  });

  it("reviews the pay lines and one line with its items", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    await fireEvent.press(await screen.findByTestId("run-tab-lines"));
    expect(await screen.findByTestId("run-line-E00001")).toBeTruthy();
    expect(screen.getByTestId("run-line-E00002")).toBeTruthy();
    // Search narrows the list on the server.
    await fireEvent.changeText(screen.getByTestId("run-lines-search"), "Okoye");
    await waitFor(() => expect(screen.queryByTestId("run-line-E00001")).toBeNull());
    expect(screen.getByTestId("run-line-E00002")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("run-line-E00002"));
    expect(await screen.findByTestId("line-net")).toHaveTextContent(/-100\.00/);
    expect(screen.getByTestId("line-item-BASIC")).toBeTruthy();
    expect(screen.getByTestId("line-item-PF")).toBeTruthy();
    expect(screen.getByText("Net pay is below zero.")).toBeTruthy();
  });

  it("lists adjustments, or says there are none", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    await fireEvent.press(await screen.findByTestId("run-tab-adjustments"));
    expect(await screen.findByTestId("run-adjustments-empty")).toBeTruthy();
  });

  it("calculates a draft run", async () => {
    fake.runDetail = run({ status: "draft", calculated_at: null });
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    await fireEvent.press(await screen.findByTestId("run-calculate"));
    await waitFor(() => expect(fake.calls("POST", /runs\/[^/]+\/calculate$/)).toHaveLength(1));
    expect(await screen.findByText("The run was calculated.")).toBeTruthy();
  });

  it("asks before finalizing and locks the run only after the confirmation", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    await fireEvent.press(await screen.findByTestId("run-finalize"));
    expect(await screen.findByText("Finalize November 2026?")).toBeTruthy();
    expect(fake.calls("POST", /finalize$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("run-finalize-confirm-cancel"));
    expect(fake.calls("POST", /finalize$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("run-finalize"));
    await fireEvent.press(await screen.findByTestId("run-finalize-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /finalize$/)).toHaveLength(1));
    expect(fake.calls("POST", /finalize$/)[0]?.body).toEqual({});
    expect(await screen.findByText("The run is finalized.")).toBeTruthy();
    expect(screen.queryByTestId("run-finalize")).toBeNull();
    expect(screen.getByTestId("run-publish")).toBeTruthy();
  });

  it("shows the refusal when the run holds the finalizer's own salary, with no second step", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    fake.fail.set(`POST /api/v1/payroll/runs/${RUN_ID}/finalize`, {
      status: 403,
      body: {
        error: {
          code: "SELF_PAYROLL",
          message:
            "This run contains your own salary. Another person with the finalize right must finalize it.",
          details: [],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(await screen.findByTestId("run-finalize"));
    await fireEvent.press(await screen.findByTestId("run-finalize-confirm-confirm"));
    expect(await screen.findByText(/Another person with the finalize right/)).toBeTruthy();
    expect(screen.queryByTestId("run-own-confirm-confirm")).toBeNull();
    expect(fake.calls("POST", /finalize$/)).toHaveLength(1);
    expect(fake.calls("POST", /finalize$/)[0]?.body).toEqual({});
  });

  it("shows the server's reason when a run cannot be finalized", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    fake.fail.set(`POST /api/v1/payroll/runs/${RUN_ID}/finalize`, {
      status: 409,
      body: {
        error: {
          code: "RUN_STALE",
          message: "Calculate the run again first.",
          details: [],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(await screen.findByTestId("run-finalize"));
    await fireEvent.press(await screen.findByTestId("run-finalize-confirm-confirm"));
    expect(await screen.findByText("Calculate the run again first.")).toBeTruthy();
  });

  it("publishes the payslips of a finalized run after a confirmation", async () => {
    fake.runDetail = run({
      status: "finalized",
      finalized_at: "2026-12-16T08:00:00Z",
      payslips: { total: 2, published: 0, pending: 2 },
      can: { calculate: false, finalize: false, publish: true, discard: false },
    });
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId("run-payslips")).toHaveTextContent(/0 of 2 published/);
    await fireEvent.press(screen.getByTestId("run-publish"));
    expect(await screen.findByText("Publish the payslips of November 2026?")).toBeTruthy();
    expect(fake.calls("POST", /publish$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("run-publish-confirm-confirm"));
    await waitFor(() => expect(fake.calls("POST", /publish$/)).toHaveLength(1));
    expect(await screen.findByText("The payslips are being generated and published.")).toBeTruthy();
  });

  it("discards a run after a confirmation", async () => {
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    await fireEvent.press(await screen.findByTestId("run-discard"));
    await fireEvent.press(await screen.findByTestId("run-discard-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /runs\/[^/]+$/)).toHaveLength(1));
  });

  it("hides finalize and publish from a person who may only process", async () => {
    asUser({ "payroll.run.view": ALL, "payroll.run.process": ALL });
    fake.runDetail = run();
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId("run-calculate")).toBeTruthy();
    expect(screen.queryByTestId("run-finalize")).toBeNull();
    expect(screen.queryByTestId("run-publish")).toBeNull();
  });

  it("explains a run that is out of date and does not offer to finalize it", async () => {
    fake.runDetail = run({
      stale: true,
      can: { calculate: true, finalize: false, publish: false, discard: true },
    });
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId("run-stale")).toBeTruthy();
    expect(screen.queryByTestId("run-finalize")).toBeNull();
  });

  it("keeps checking a run that calculates in the background", async () => {
    jest.useFakeTimers();
    try {
      fake.runDetail = run({
        status: "calculating",
        can: { calculate: false, finalize: false, publish: false, discard: false },
      });
      await app();
      await go(`/payroll/run/${RUN_ID}`);
      expect(await screen.findByTestId("run-calculating")).toBeTruthy();
      fake.runDetail = run();
      await act(async () => {
        jest.advanceTimersByTime(3100);
      });
      await waitFor(() => expect(screen.queryByTestId("run-calculating")).toBeNull());
    } finally {
      jest.useRealTimers();
    }
  });
});

// --- inputs -------------------------------------------------------------------------------------

describe("attendance inputs", () => {
  beforeEach(() => {
    asUser(OFFICER);
    fake.inputs = [
      inputRow("E00001", "Ana Silva"),
      inputRow("E00002", "Ben Okoye", {
        by_source: {},
        values: {},
        sources: {},
      }),
    ];
  });

  it("shows each person's values with their source", async () => {
    await app();
    await go("/payroll/inputs");
    expect(await screen.findByTestId("inputs-row-E00001")).toBeTruthy();
    expect(screen.getByText(/Present days: 20 \(Manual\)/)).toBeTruthy();
    expect(screen.getAllByText(/Absent days: no value/).length).toBeGreaterThan(0);
  });

  it("saves only what changed, and clears an emptied manual entry", async () => {
    await app();
    await go("/payroll/inputs");
    await fireEvent.press(await screen.findByTestId("inputs-row-E00001"));
    const present = await screen.findByTestId("input-present_days");
    expect(present.props.value).toBe("20");
    await fireEvent.changeText(present, "");
    await fireEvent.changeText(screen.getByTestId("input-overtime_hours"), "4.5");
    await fireEvent.press(screen.getByTestId("inputs-save"));
    await waitFor(() => expect(fake.calls("PUT", /periods\/[\d-]+\/inputs$/)).toHaveLength(1));
    expect(fake.calls("PUT", /periods\/[\d-]+\/inputs$/)[0]?.body).toEqual({
      rows: [{ employee_id: "emp-E00001", present_days: null, overtime_hours: "4.5" }],
    });
    expect(await screen.findByText("The inputs were saved.")).toBeTruthy();
  });

  it("sends nothing when nothing changed", async () => {
    await app();
    await go("/payroll/inputs");
    await fireEvent.press(await screen.findByTestId("inputs-row-E00001"));
    await fireEvent.press(await screen.findByTestId("inputs-save"));
    expect(await screen.findByText("Nothing was changed.")).toBeTruthy();
    expect(fake.calls("PUT", /inputs$/)).toHaveLength(0);
  });

  it("shows a field error from the server", async () => {
    await app();
    await go("/payroll/inputs");
    await fireEvent.press(await screen.findByTestId("inputs-row-E00001"));
    await fireEvent.changeText(await screen.findByTestId("input-absent_days"), "abc");
    fake.fail.set(
      `PUT /api/v1/payroll/periods/${
        fake.calls("GET", /periods\/[\d-]+\/inputs/)[0]?.path.split("/")[5]
      }/inputs`,
      {
        status: 400,
        body: {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid",
            details: [{ field: "rows.0.absent_days", code: "INVALID", message: "Give a number." }],
            request_id: "r",
          },
        },
      },
    );
    await fireEvent.press(screen.getByTestId("inputs-save"));
    expect(await screen.findByText("Give a number.")).toBeTruthy();
  });

  it("does not let a finalized month be edited", async () => {
    fake.period = "finalized";
    await app();
    await go("/payroll/inputs");
    expect(await screen.findByTestId("inputs-locked")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("inputs-row-E00001"));
    expect(screen.queryByTestId("inputs-editor")).toBeNull();
  });

  it("is closed to a person without input.manage", async () => {
    asUser({ "payroll.run.view": ALL });
    await app();
    await go("/payroll/inputs");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

// --- salary -------------------------------------------------------------------------------------

describe("the Pay tab of a profile", () => {
  beforeEach(() => {
    asUser(OFFICER);
    fake.salaryHistory = [
      salary("s2", {
        basic: "50000.00",
        effective_from: "2026-07-01",
        overrides: [
          {
            component: { id: "c1", code: "HRENT", name: "House rent" },
            amount: null,
            percent: "60.00",
          },
        ],
      }),
      salary("s1", { effective_from: "2026-01-01", effective_to: "2026-06-30" }),
    ];
    fake.salaryHistory[0] = { ...fake.salaryHistory[0], effective_to: null };
    fake.structures = [
      { id: "st1", name: "Standard", description: "", is_active: true, lines: [] },
    ];
    fake.employeePayslips = [payslip("2026-11")];
  });

  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-pay"));
  };

  it("shows the salary in force, its overrides, the history and the payslips", async () => {
    await open();
    expect(await screen.findByTestId("salary-basic")).toHaveTextContent(/BDT 50,000\.00/);
    expect(screen.getByText("House rent: 60%")).toBeTruthy();
    expect(screen.getByTestId("salary-2026-01-01")).toBeTruthy();
    expect(await screen.findByTestId("person-payslip-2026-11")).toBeTruthy();
  });

  it("has no Pay tab without a payroll permission", async () => {
    asUser({ "people.employee.view": ALL });
    await app();
    await go("/employee/e5");
    await screen.findByTestId("tab-job");
    expect(screen.queryByTestId("tab-pay")).toBeNull();
  });

  it("is read only without salary.manage", async () => {
    asUser({ "payroll.salary.view": ALL, "people.employee.view": ALL });
    await open();
    await screen.findByTestId("salary-basic");
    expect(screen.queryByTestId("salary-change")).toBeNull();
  });

  it("sets a new salary from a date and keeps the overrides", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("salary-change"));
    await fireEvent.changeText(await screen.findByTestId("salary-basic-input"), "55000");
    await fireEvent.changeText(screen.getByTestId("salary-reason"), "Annual review");
    // The date is chosen in the calendar sheet.
    await fireEvent.press(screen.getByTestId("salary-effective"));
    const days = await screen.findAllByRole("button", { name: /^\d{1,2} / });
    expect(days.length).toBeGreaterThan(0);
    await fireEvent.press(days[days.length - 1] as never);
    const confirm = screen.queryByTestId("salary-effective-confirm");
    if (confirm) await fireEvent.press(confirm);
    await fireEvent.press(screen.getByTestId("salary-save"));
    await waitFor(() => expect(fake.calls("POST", /employees\/e5\/salary$/)).toHaveLength(1));
    const sent = fake.calls("POST", /employees\/e5\/salary$/)[0]?.body as Record<string, unknown>;
    expect(sent.structure_id).toBe("st1");
    expect(sent.basic).toBe("55000");
    expect(sent.reason).toBe("Annual review");
    expect(String(sent.effective_from)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(sent.overrides).toEqual([{ component_id: "c1", amount: null, percent: "60.00" }]);
  });

  it("shows a change that waits for approval and offers no second request", async () => {
    fake.salaryChanges = [salaryChange("ch1")];
    await open();
    expect(await screen.findByTestId("salary-pending")).toHaveTextContent(
      /waiting for approval[\s\S]*Mina Hr/,
    );
    expect(screen.queryByTestId("salary-change")).toBeNull();
  });

  it("drops the overrides when asked to", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("salary-change"));
    await fireEvent(await screen.findByTestId("salary-keep"), "valueChange", false);
    fake.fail.set("POST /api/v1/payroll/employees/e5/salary", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid",
          details: [
            {
              field: "effective_from",
              code: "DATE_ORDER",
              message: "Add salary changes in date order.",
            },
          ],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(screen.getByTestId("salary-save"));
    expect(await screen.findByText("Add salary changes in date order.")).toBeTruthy();
    expect((fake.calls("POST", /salary$/)[0]?.body as Record<string, unknown>).overrides).toEqual(
      [],
    );
  });
});

// --- salary changes ----------------------------------------------------------------------------

describe("salary changes", () => {
  it("lets an approver approve, and reject only with a note", async () => {
    asUser({ "payroll.salary.approve": ALL, "people.employee.view": ALL });
    fake.salaryChanges = [salaryChange("ch1")];
    await app();
    await go("/payroll/salary-changes");
    expect(await screen.findByTestId("sc-ch1")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("sc-reject-ch1"));
    await fireEvent.changeText(screen.getByTestId("sc-reject-note"), "Over budget");
    await fireEvent.press(screen.getByTestId("sc-reject-dialog-confirm"));
    await waitFor(() => expect(fake.calls("POST", /salary-changes\/ch1\/reject$/)).toHaveLength(1));
    expect((fake.calls("POST", /reject$/)[0]?.body as Record<string, unknown>).note).toBe(
      "Over budget",
    );
    await fireEvent.press(await screen.findByTestId("sc-approve-ch1"));
    await waitFor(() =>
      expect(fake.calls("POST", /salary-changes\/ch1\/approve$/)).toHaveLength(1),
    );
  });

  it("is not offered without a salary right", () => {
    const none = meBody({
      permissions: { "payroll.run.view": ALL },
      modules: PAY_MODULES,
    }) as never;
    expect(payrollAccess(none).salaryChanges).toBe(false);
    const approver = meBody({
      permissions: { "payroll.salary.approve": ALL },
      modules: PAY_MODULES,
    }) as never;
    expect(payrollAccess(approver).salaryChanges).toBe(true);
  });
});

// --- components and structures ------------------------------------------------------------------

describe("components and structures", () => {
  beforeEach(() => {
    asUser(OFFICER);
    fake.components = [component("c1", "HRENT"), component("c2", "MEDICAL")];
    fake.structures = [
      {
        id: "st1",
        name: "Standard",
        description: "",
        is_active: true,
        lines: [
          {
            component: {
              id: "c1",
              code: "HRENT",
              name: "House rent",
              kind: "earning",
              calculation: "percent_of_basic",
            },
            amount: null,
            percent: "50.00",
          },
        ],
      },
    ];
  });

  it("lists the components with their calculation", async () => {
    await app();
    await go("/payroll/components");
    expect(await screen.findByTestId("component-HRENT")).toBeTruthy();
    expect(screen.getByText("Earning, Percent of basic")).toBeTruthy();
  });

  it("shows how overtime is paid, read only", async () => {
    await app();
    await go("/payroll/overtime");
    expect(await screen.findByTestId("payroll-overtime")).toBeTruthy();
    expect(
      screen.getByText(/From the basic salary\. Basic salary \/ 208 hours x 2\.00/),
    ).toBeTruthy();
    expect(screen.getByText("Service Engineer")).toBeTruthy();
    expect(screen.getByText(/200\.00 per hour/)).toBeTruthy();
    expect(screen.getByText("3.00 x basic rate")).toBeTruthy();
    expect(
      screen.queryByText("Overtime is not paid, so these rules and personal rates are ignored."),
    ).toBeNull();
  });

  it("shows what lateness and absence cost in pay, read only", async () => {
    await app();
    await go("/payroll/attendance-effects");
    expect(await screen.findByTestId("payroll-attendance-effects")).toBeTruthy();
    expect(screen.getByText("Basic salary divided by 26 days")).toBeTruthy();
    expect(
      screen.getByText("Every 3 lates cost one day's pay. Left over lates carry to next month."),
    ).toBeTruthy();
    expect(screen.getByText("Each half day costs half of one day's pay")).toBeTruthy();
    expect(screen.getByTestId("att-absence")).toBeTruthy();
    expect(
      screen.getByText("Counted on the basic left after absence and half-day charges"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Salary .*30,000\.00, 26 days: one day = .*1,153\.85\. 4 lates: .*1,153\.85, 1 carried\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Taking lates from leave first needs the Leave module/)).toBeTruthy();
  });

  it("reads the leave-first rule with the leave type's name", async () => {
    const fx = fake.attendanceEffects as { late: object; from_leave: object };
    fx.late = { ...fx.late, method: "leave_first", leave_type_id: "lt-1" };
    fx.from_leave = {
      built: true,
      available: true,
      leave_types: [{ id: "lt-1", name: "Casual leave" }],
      reason: "",
    };
    await app();
    await go("/payroll/attendance-effects");
    expect(await screen.findByTestId("payroll-attendance-effects")).toBeTruthy();
    expect(
      screen.getByText(
        /Every 3 lates make one day\. It comes off Casual leave first; only days the balance cannot cover cost pay\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/needs the Leave module/)).toBeNull();
  });

  it("shows income tax, the provident fund, gratuity and bonus types, read only", async () => {
    await app();
    await go("/payroll/statutory");
    expect(await screen.findByTestId("payroll-statutory")).toBeTruthy();
    expect(await screen.findByTestId("stat-year-2026-27")).toBeTruthy();
    expect(screen.getByText("2026-07-01 to 2027-06-30, 2 bands")).toBeTruthy();
    expect(screen.getByText("10% of basic")).toBeTruthy();
    expect(screen.getByText(/BDT 2,500\.00|2,500\.00/)).toBeTruthy();
    expect(screen.getByText("Company part vested after 3 years")).toBeTruthy();
    expect(
      screen.getByText("1 months of basic for each year, after 5 years of service"),
    ).toBeTruthy();
    expect(await screen.findByTestId("stat-bonus-Eid-ul-Fitr bonus")).toBeTruthy();
    expect(screen.getByText("100% of basic, after 3 months. Inactive")).toBeTruthy();
    expect(screen.getByText("Change these on the web.")).toBeTruthy();
  });

  it("says that rules are ignored when overtime is not paid", async () => {
    fake.paySettings = { ...(fake.paySettings as object), overtime_method: "none" };
    await app();
    await go("/payroll/overtime");
    expect(
      await screen.findByText(
        "Overtime is not paid, so these rules and personal rates are ignored.",
      ),
    ).toBeTruthy();
  });

  it("creates a component", async () => {
    await app();
    await go("/payroll/component/new");
    await fireEvent.changeText(await screen.findByTestId("component-name"), "Bonus");
    await fireEvent.changeText(screen.getByTestId("component-code"), "bonus");
    await fireEvent.changeText(screen.getByTestId("component-amount"), "2000");
    await fireEvent.press(screen.getByTestId("component-save"));
    await waitFor(() => expect(fake.calls("POST", /payroll\/components$/)).toHaveLength(1));
    expect(fake.calls("POST", /payroll\/components$/)[0]?.body).toEqual({
      code: "bonus",
      name: "Bonus",
      kind: "earning",
      calculation: "fixed",
      default_amount: "2000",
      default_percent: null,
      taxable: false,
      is_active: true,
      order: 0,
    });
  });

  it("edits a component with a percent and shows the server's field error", async () => {
    await app();
    await go("/payroll/component/c1");
    const percent = await screen.findByTestId("component-percent");
    expect(percent.props.value).toBe("50");
    fake.fail.set("PATCH /api/v1/payroll/components/c1", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid",
          details: [{ field: "default_percent", code: "INVALID", message: "Give a percentage." }],
          request_id: "r",
        },
      },
    });
    await fireEvent.changeText(percent, "x");
    await fireEvent.press(screen.getByTestId("component-save"));
    expect(await screen.findByText("Give a percentage.")).toBeTruthy();
  });

  it("deletes a component only after a confirmation", async () => {
    await app();
    await go("/payroll/component/c2");
    await fireEvent.press(await screen.findByTestId("component-delete"));
    expect(fake.calls("DELETE", /components\/c2$/)).toHaveLength(0);
    await fireEvent.press(await screen.findByTestId("component-confirm-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /components\/c2$/)).toHaveLength(1));
  });

  it("lists structures and edits the lines of one", async () => {
    await app();
    await go("/payroll/structures");
    expect(await screen.findByText("1 component")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("structure-st1"));
    const value = await screen.findByTestId("structure-value-HRENT");
    expect(value.props.value).toBe("50");
    await fireEvent.changeText(value, "55");
    await fireEvent.press(screen.getByTestId("structure-add-line"));
    await fireEvent.press(await screen.findByTestId("structure-component-picker-option-c2"));
    await fireEvent.changeText(await screen.findByTestId("structure-value-MEDICAL"), "1800");
    await fireEvent.press(screen.getByTestId("structure-save"));
    await waitFor(() => expect(fake.calls("PATCH", /structures\/st1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /structures\/st1$/)[0]?.body).toEqual({
      name: "Standard",
      description: "",
      is_active: true,
      lines: [
        { component_id: "c1", amount: null, percent: "55" },
        { component_id: "c2", amount: "1800", percent: null },
      ],
    });
  });

  it("removes a line from a structure", async () => {
    await app();
    await go("/payroll/structure/st1");
    await fireEvent.press(await screen.findByTestId("structure-remove-HRENT"));
    expect(await screen.findByTestId("structure-no-lines")).toBeTruthy();
  });

  it("is read only for a person who only assigns salaries", async () => {
    asUser({ "payroll.salary.manage": ALL, "payroll.salary.view": ALL });
    await app();
    await go("/payroll/components");
    await screen.findByTestId("component-HRENT");
    expect(screen.queryByTestId("add-component")).toBeNull();
    await go("/payroll/component/new");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

// --- imports ------------------------------------------------------------------------------------

describe("import history", () => {
  it("shows the history and says uploads are done on the web", async () => {
    asUser(OFFICER);
    fake.imports = [
      {
        id: "b1",
        kind: "attendance",
        month: "2026-11",
        status: "committed",
        file_name: "november.xlsx",
        file_type: "xlsx",
        total_rows: 30,
        valid_rows: 29,
        error_rows: 1,
        imported_rows: 29,
        errors: [],
        template: null,
        uploaded_at: "2026-12-01T08:00:00Z",
        committed_at: "2026-12-01T08:05:00Z",
      },
    ];
    await app();
    await go("/payroll/imports");
    expect(await screen.findByTestId("imports-web-only")).toBeTruthy();
    expect(screen.getByText("november.xlsx")).toBeTruthy();
    expect(screen.getByText(/Attendance inputs, November 2026: 29 of 30 rows valid/)).toBeTruthy();
  });
});

// --- salary payment (delivery B) ----------------------------------------------------------------

describe("payment method and payment files", () => {
  const FILE_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000c1";

  it("shows the person's own payment method with the numbers masked", async () => {
    asUser({});
    fake.myMethod = {
      employee: {},
      current: {
        kind: "bank",
        institution: { name: "Demo Bank" },
        branch_name: "Main",
        account_name: "Ana Silva",
        account_number: "****1111",
        wallet_number: "",
        effective_from: "2026-01-01",
      },
      history: [],
      pending: null,
      can_see_full: false,
    };
    await app();
    await go("/payroll/payslips");
    expect((await screen.findByTestId("pf-account-number")).props.children).toBeTruthy();
    expect(screen.getByText("****1111")).toBeTruthy();
    expect(screen.getByText("Demo Bank")).toBeTruthy();
    expect(screen.queryByTestId("pf-wallet-number")).toBeNull();
  });

  it("says so when no payment method is recorded", async () => {
    asUser({});
    await app();
    await go("/payroll/payslips");
    expect(await screen.findByTestId("pf-none")).toBeTruthy();
  });

  it("lists the payment files of a finalized run and shares one", async () => {
    asUser({ ...OFFICER, "payroll.payment_file.export": ALL });
    fake.runDetail = run({ status: "finalized", finalized_at: "2026-12-16T08:00:00Z", can: {} });
    fake.paymentFiles = [
      {
        id: FILE_ID,
        layout: { id: "l1", name: "bKash CSV" },
        filename: "payment-2026-11-bkash-csv.csv",
        included_count: 2,
        total: "90000.50",
        currency: "BDT",
        excluded: [{}],
        created_at: "2026-12-17T08:00:00Z",
      },
    ];
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId(`pf-file-${FILE_ID}`)).toBeTruthy();
    expect(screen.getByText("2 people · BDT 90,000.50")).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`pf-share-${FILE_ID}`));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(fake.calls("GET", /payment-files\/[^/]+\/download$/)).toHaveLength(1);
    expect(mockWritten.at(-1)?.uri).toContain("payment-2026-11-bkash-csv.csv");
  });

  it("shows no payment files without the export right", async () => {
    asUser(OFFICER);
    fake.runDetail = run({ status: "finalized", finalized_at: "2026-12-16T08:00:00Z", can: {} });
    await app();
    await go(`/payroll/run/${RUN_ID}`);
    expect(await screen.findByTestId("run-month")).toBeTruthy();
    expect(screen.queryByTestId("run-payment-files")).toBeNull();
  });
});
