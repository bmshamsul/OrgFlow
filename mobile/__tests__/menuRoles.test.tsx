/** Permission consistency (polish round): for the permission set of each working role, every Home
 * card and every row of the Me tab (including Administration) must open a screen that does not show
 * the not-allowed state. A mismatch means the menu offers something the screen refuses; the
 * permission sets come from the demo access levels (scripts/export_role_fixtures.py). */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { AppState } from "react-native";

import { SessionManager } from "../src/session";
import { employeeBody, installAdmin } from "../test-support/adminServer";
import { installAttendance } from "../test-support/attendanceServer";
import { installComm } from "../test-support/commServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import { installFinance } from "../test-support/financeServer";
import { installHr } from "../test-support/hrServer";
import { installLeave } from "../test-support/leaveServer";
import { installPayroll } from "../test-support/payrollServer";
import { installReports } from "../test-support/reportsServer";
import fixtures from "../test-support/roleFixtures.json";
import { installSales } from "../test-support/salesServer";
import { installWork } from "../test-support/workServer";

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
    uri = "file:///cache";
    exists = true;
    create() {}
    delete() {}
  }
  class File {
    uri = "file:///cache/x";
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
const KNOWN =
  /^\/api\/v1\/(me|system|auth|reference-data|employees|departments|branches|organization)/;

// One account per working role (the keys of ACCOUNTS in seed_demo_company).
const ROLES = [
  "admin",
  "ctg.ops",
  "ctg.salesmanager",
  "ctg.manager",
  "hr.head",
  "hr.officer",
  "payroll",
  "finance",
  "ho.sales",
  "chairman",
] as const;

let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;

async function start(role: (typeof ROLES)[number]) {
  const spec = fixtures.roles[role as keyof typeof fixtures.roles];
  server.me = meBody({
    modules: fixtures.modules,
    permissions: spec.permissions,
    employee: spec.employee ? EMPLOYEE : null,
    organization: ORG,
  });
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async (url, headers, form) => {
      const response = await server.fetch(
        new Request(`${BASE}${url}`, { method: "POST", headers, body: form }),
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

/** Every testID on the screen (the entries are picked out by their prefix). */
function pressables(): string[] {
  const seen = new Set<string>();
  type Json = { props?: Record<string, unknown>; children?: unknown };
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const { props, children } = node as Json;
    if (props && typeof props.testID === "string") seen.add(props.testID);
    walk(children);
  };
  walk(screen.toJSON());
  return [...seen];
}

const go = async (path: string) => {
  await act(async () => {
    router.navigate(path as never);
  });
};

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  installHr(server);
  installLeave(server);
  installAttendance(server);
  installPayroll(server);
  installWork(server);
  installFinance(server);
  installSales(server);
  installComm(server);
  installReports(server);
  const previous = server.override;
  // Anything no fake knows answers with an empty list (a screen then shows its empty state).
  server.override = (r) =>
    previous?.(r) ??
    (r.method === "GET" && !KNOWN.test(r.path)
      ? {
          status: 200,
          body: {
            count: 0,
            page: 1,
            page_size: 25,
            results: [],
            rows: [],
            items: [],
            groups: [],
            totals: [],
          },
        }
      : undefined);
  server.employeeDetails.e1 = employeeBody();
  server.routes.employees = () => [];
  store = memoryStorage();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("every Home card and Me row opens a screen the role may use", () => {
  for (const role of ROLES) {
    it(
      role,
      async () => {
        await start(role);
        const problems: string[] = [];
        let opened = 0;
        const pushed = jest.spyOn(router, "push");
        for (const [place, path, ready] of [
          ["Home", "/", "home"],
          ["Me", "/profile", "me"],
        ] as const) {
          await go(path);
          await screen.findByTestId(ready);
          const ids = pressables();
          for (const id of ids) {
            if (!/^(open-|admin-|home-|card-|shortcut-)/.test(id)) continue;
            pushed.mockClear();
            await act(async () => {
              if (router.canDismiss()) router.dismissAll();
            });
            await go(path);
            await screen.findByTestId(ready);
            const node = screen.queryByTestId(id);
            if (!node) continue; // a card that only shows while it has something to show
            await act(async () => {
              fireEvent.press(node);
            });
            if (pushed.mock.calls.length === 0) continue; // not a link (a toggle or a button)
            opened += 1;
            await waitFor(() => expect(screen.queryByTestId(ready)).toBeNull());
            if (screen.queryByTestId("not-allowed")) {
              problems.push(
                `${role} ${place} ${id} -> ${JSON.stringify(pushed.mock.calls[0]?.[0])}`,
              );
            }
          }
        }
        expect(problems).toEqual([]);
        expect(opened).toBeGreaterThan(0);
        console.log(`${role}: ${opened} entries opened`);
      },
      120_000,
    );
  }
});

describe("the check itself", () => {
  it("sees the not-allowed state when a screen is opened without its permission", async () => {
    await start("ctg.ops");
    await go("/admin/audit");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});
