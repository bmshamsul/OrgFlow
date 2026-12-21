/** HR records on Android (P2-B): the field renderer for every type, field settings, the add
 * employee flow with the administrator's onboarding fields, the profile sections with private
 * fields and completeness, documents, history, onboarding and the Me tab. The server is the fake in
 * test-support; assertions read the requests it received. */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as DocumentPicker from "expo-document-picker";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { AppState } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { DynamicField } from "../src/hr/DynamicField";
import { hrAccess } from "../src/hr/access";
import { moved } from "../src/hr/FieldSettings";
import { eventSentence } from "../src/hr/History";
import {
  changed,
  draftOf,
  optionValueFor,
  payloadOf,
  valueErrors,
  type Draft,
  type FieldDef,
} from "../src/hr/model";
import { SessionProvider } from "../src/SessionContext";
import { isUuid, purgeFileCache } from "../src/files";
import { routeForLink } from "../src/features";
import { SessionManager } from "../src/session";
import { installAdmin } from "../test-support/adminServer";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";
import { HR_MODULES, choices, hrField, installHr, type HrFake } from "../test-support/hrServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock("expo-document-picker", () => ({ getDocumentAsync: jest.fn() }));
jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => {
    mockEvents.push("share");
  }),
}));
const mockWritten: { uri: string; bytes: number }[] = [];
/** Share and delete events in the order they happened; files that exist on the "phone". */
const mockEvents: string[] = [];
const mockPresent = new Set<string>();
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
    delete() {
      mockEvents.push(`delete ${this.uri}`);
    }
  }
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockPresent.has(this.uri);
    }
    delete() {
      mockPresent.delete(this.uri);
      mockEvents.push(`delete ${this.uri}`);
    }
    create() {
      mockPresent.add(this.uri);
    }
    write(bytes: Uint8Array) {
      mockPresent.add(this.uri);
      mockWritten.push({ uri: this.uri, bytes: bytes.byteLength });
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let fake: HrFake;
let store: ReturnType<typeof memoryStorage>;
const pick = DocumentPicker.getDocumentAsync as unknown as jest.Mock<() => Promise<unknown>>;

const all = ["organization"];
const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  full_name: "Ana Silva",
  job_title: "Analyst",
};
const REFERENCE = {
  countries: [
    { code: "BD", name: "Bangladesh", calling_code: "+880" },
    { code: "IN", name: "India", calling_code: "+91" },
  ],
  currencies: [],
  timezones: [],
  languages: [],
};

function asUser(permissions: Record<string, string[] | undefined>, modules = HR_MODULES) {
  const held = Object.fromEntries(
    Object.entries(permissions).filter(([, scopes]) => scopes !== undefined),
  ) as Record<string, string[]>;
  server.me = meBody({ modules, permissions: held, employee: EMPLOYEE });
}

function makeManager() {
  return new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    upload: async (url, headers, form) => {
      // Outside a signed-in app (the field renderer alone) the URL has no server part.
      const full = url.startsWith("/") ? `${BASE}${url}` : url;
      const response = await server.fetch(
        new Request(full, { method: "POST", headers, body: form }),
      );
      return { status: response.status, body: await response.text() };
    },
  });
}

async function app() {
  store.data.set("server", BASE);
  mockManager = makeManager();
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

beforeEach(() => {
  jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: () => undefined } as never);
  server = new FakeServer();
  installAdmin(server);
  fake = installHr(server);
  store = memoryStorage();
  server.referenceData = REFERENCE;
  server.routes.employees = () => [];
  server.employeeDetails.e5 = { ...EMPLOYEE_DETAIL };
  pick.mockReset();
  (Sharing.shareAsync as unknown as jest.Mock).mockClear();
  mockWritten.length = 0;
  mockEvents.length = 0;
  mockPresent.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

// --- pure helpers ----------------------------------------------------------------------------

describe("file cache and links", () => {
  it("purges the downloaded and chooser folders", async () => {
    await purgeFileCache();
    expect(mockEvents).toEqual([
      "delete file:///cache/attachments",
      "delete file:///cache/DocumentPicker",
    ]);
  });

  it("accepts only UUIDs as file ids", () => {
    expect(isUuid("0194c4a2-8b1e-7f00-8a3c-0000000000a1")).toBe(true);
    for (const bad of ["f9", "../x", "0194c4a2-8b1e-7f00-8a3c-0000000000a1/../x", "", null]) {
      expect(isUuid(bad)).toBe(false);
    }
  });

  it("maps the onboarding notification links to screens", () => {
    expect(routeForLink("/my-hr?tab=tasks")).toBe("/hr/me?tab=tasks");
    expect(routeForLink("/my-hr")).toBe("/hr/me");
    expect(routeForLink("/employees/0194c4a2-8b1e-7f00-8a3c-0000000000a1?tab=onboarding")).toBe(
      "/employee/0194c4a2-8b1e-7f00-8a3c-0000000000a1?tab=onboarding",
    );
    expect(routeForLink("/my-hr?tab=documents")).toBe("/hr/me?tab=documents");
    expect(routeForLink("/employees/e5?tab=documents")).toBe("/employee/e5?tab=documents");
    expect(routeForLink("/employees/e5?tab=access")).toBeNull();
    expect(routeForLink("https://evil.example/my-hr")).toBeNull();
  });
});

describe("field values", () => {
  const f = (type: string, extra: Record<string, unknown> = {}) =>
    hrField("k", "K", type, extra) as unknown as FieldDef;

  it("starts a form from the stored value of each type", () => {
    expect(draftOf(f("text"), "abc")).toBe("abc");
    expect(draftOf(f("number"), 7)).toBe("7");
    expect(draftOf(f("yes_no"), true)).toBe(true);
    expect(draftOf(f("yes_no"), null)).toBeNull();
    expect(draftOf(f("multi_choice"), ["a", "b"])).toEqual(["a", "b"]);
    expect(draftOf(f("multi_choice"), null)).toEqual([]);
    expect(draftOf(f("file"), "f1", { id: "f1", name: "a.pdf", size: 3 })).toEqual({
      id: "f1",
      name: "a.pdf",
      size: 3,
    });
    expect(draftOf(f("text"), null)).toBe("");
  });

  it("sends null for an empty draft, so the field is cleared", () => {
    expect(payloadOf(f("text"), "  ")).toBeNull();
    expect(payloadOf(f("text"), " x ")).toBe("x");
    expect(payloadOf(f("multi_choice"), [])).toBeNull();
    expect(payloadOf(f("multi_choice"), ["a"])).toEqual(["a"]);
    expect(payloadOf(f("yes_no"), false)).toBe(false);
    expect(payloadOf(f("yes_no"), null)).toBeNull();
    expect(payloadOf(f("file"), { id: "f1", name: "a", size: 1 })).toBe("f1");
    expect(payloadOf(f("file"), null)).toBeNull();
  });

  it("notices a change only when the value differs", () => {
    expect(changed(f("text"), "a", "a ")).toBe(false);
    expect(changed(f("text"), "", "a")).toBe(true);
    expect(changed(f("yes_no"), null, false)).toBe(true);
  });

  it("makes safe unique option values from labels", () => {
    expect(optionValueFor("Part time!", new Set())).toBe("part_time");
    expect(optionValueFor("Part time", new Set(["part_time"]))).toBe("part_time_2");
    expect(optionValueFor("???", new Set())).toBe("option");
    expect(optionValueFor("Ünïcode", new Set())).toMatch(/^[a-z0-9][a-z0-9_]*$/);
  });

  it("reads server errors by field key", () => {
    expect(valueErrors({ "values.nickname": "Too long", other: "x" })).toEqual({
      nickname: "Too long",
    });
  });

  it("moves an item one place and stops at the ends", () => {
    expect(moved(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moved(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moved(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
  });

  it("derives what a user may do from the module, the feature and the permission", () => {
    const me = (modules: unknown, permissions: Record<string, string[]>) =>
      meBody({ modules, permissions, employee: EMPLOYEE }) as never;
    expect(
      hrAccess(me([{ key: "people", features: [] }], { "hr.profile.view": all })).viewProfile,
    ).toBe(false);
    const on = hrAccess(me(HR_MODULES, { "hr.profile.view": all, "hr.field.manage": all }));
    expect(on.viewProfile).toBe(true);
    expect(on.manageFields).toBe(true);
    expect(on.viewDocuments).toBe(false);
    expect(on.self).toBe(true);
    const noFeature = hrAccess(
      me([{ key: "hr", features: ["hr.profiles"] }], { "hr.document.view": all }),
    );
    expect(noFeature.viewDocuments).toBe(false);
  });

  it("describes history events in a sentence", () => {
    const ev = (kind: string, details: Record<string, unknown>) =>
      ({
        id: "x",
        kind,
        effective_date: "2026-01-01",
        details,
        created_by: null,
        created_at: "",
      }) as never;
    expect(
      eventSentence(ev("joined", { job_title: "Analyst", department: "Sales", branch: "HQ" })),
    ).toBe("Joined: Analyst · Sales, HQ");
    expect(eventSentence(ev("joined", {}))).toBe("Joined");
    expect(
      eventSentence(
        ev("transfer", { from_department: "Sales", to_department: "Finance", to_branch: "HQ" }),
      ),
    ).toBe("Moved from Sales to Finance, HQ");
    expect(eventSentence(ev("manager_change", { from: "A", to: "B" }))).toBe(
      "Reporting line changed from A to B",
    );
    expect(eventSentence(ev("job_title_change", { from: "", to: "Lead" }))).toBe(
      "Job title changed from None to Lead",
    );
    expect(eventSentence(ev("status_change", { to: "inactive" }))).toBe(
      "Status changed to Inactive",
    );
  });
});

// --- DynamicField ----------------------------------------------------------------------------

function Harness({
  field,
  initial,
  onValue,
  error,
}: {
  field: FieldDef;
  initial: Draft;
  onValue: (value: Draft) => void;
  error?: string;
}) {
  // A small stateful host, so pickers and inputs behave as they do in a form.
  const [value, setValue] = useState<Draft>(initial);
  return (
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 400, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <SessionProvider manager={mockManager}>
        <DynamicField
          field={field}
          value={value}
          onChange={(v) => {
            setValue(v);
            onValue(v);
          }}
          reference={REFERENCE as never}
          error={error}
          defaultCountry="BD"
        />
      </SessionProvider>
    </SafeAreaProvider>
  );
}

describe("DynamicField", () => {
  const def = (type: string, extra: Record<string, unknown> = {}) =>
    hrField("nick", "Nickname", type, extra) as unknown as FieldDef;
  const seen: Draft[] = [];
  const show = async (field: FieldDef, initial: Draft = "", error?: string) => {
    seen.length = 0;
    mockManager = makeManager();
    return render(
      <Harness field={field} initial={initial} onValue={(v) => seen.push(v)} error={error} />,
    );
  };
  const last = () => seen[seen.length - 1];

  it("renders text, long text, email, url, number and decimal as text inputs", async () => {
    for (const type of ["text", "long_text", "email", "url", "number", "decimal"]) {
      const view = await show(def(type));
      await fireEvent.changeText(screen.getByTestId("hr-field-nick"), "hello");
      expect(last()).toBe("hello");
      await view.unmount();
    }
  });

  it("uses the number keyboard for numbers and the email keyboard for email", async () => {
    const first = await show(def("number"));
    expect(screen.getByTestId("hr-field-nick")).toHaveProp("keyboardType", "number-pad");
    await first.unmount();
    const second = await show(def("email"));
    expect(screen.getByTestId("hr-field-nick")).toHaveProp("keyboardType", "email-address");
    await second.unmount();
  });

  it("marks a required field in its label and shows a server error", async () => {
    await show(def("text", { required: true }), "", "This field is required.");
    expect(screen.getByText("Nickname (required)")).toBeTruthy();
    expect(screen.getByText("This field is required.")).toBeTruthy();
  });

  it("picks a date from the calendar", async () => {
    await show(def("date"));
    await fireEvent.press(screen.getByTestId("hr-field-nick"));
    await fireEvent.press(await screen.findByTestId("hr-field-nick-today"));
    expect(String(last())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("answers yes or no and can clear an optional answer", async () => {
    await show(def("yes_no"), null);
    await fireEvent.press(screen.getByTestId("hr-field-nick-yes"));
    expect(last()).toBe(true);
    await fireEvent.press(screen.getByTestId("hr-field-nick-no"));
    expect(last()).toBe(false);
    await fireEvent.press(screen.getByTestId("hr-field-nick-clear"));
    expect(last()).toBeNull();
  });

  it("hides retired options but keeps the one the person already holds", async () => {
    const field = def("single_choice", {
      options: [
        { value: "a", label: "Alpha", retired: false },
        { value: "b", label: "Beta", retired: true },
        { value: "c", label: "Gamma", retired: true },
      ],
    });
    await show(field, "c");
    expect(screen.getByLabelText("Nickname: Gamma")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-field-nick"));
    expect(await screen.findByTestId("hr-field-nick-picker-option-a")).toBeTruthy();
    expect(screen.queryByTestId("hr-field-nick-picker-option-b")).toBeNull();
    expect(screen.getByTestId("hr-field-nick-picker-option-c")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-field-nick-picker-option-a"));
    expect(last()).toBe("a");
  });

  it("does not offer a clear row for a required choice, but does for an optional one", async () => {
    const first = await show(
      def("single_choice", { required: true, options: choices(["a", "Alpha"]) }),
      "",
    );
    await fireEvent.press(screen.getByTestId("hr-field-nick"));
    await screen.findByTestId("hr-field-nick-picker-option-a");
    expect(screen.queryByTestId("hr-field-nick-picker-option-clear")).toBeNull();
    await first.unmount();
    await show(def("single_choice", { options: choices(["a", "Alpha"]) }), "a");
    await fireEvent.press(screen.getByTestId("hr-field-nick"));
    expect(await screen.findByTestId("hr-field-nick-picker-option-clear")).toBeTruthy();
  });

  it("ticks several options", async () => {
    await show(def("multi_choice", { options: choices(["a", "Alpha"], ["b", "Beta"]) }), []);
    await fireEvent.press(screen.getByTestId("hr-field-nick-option-a"));
    await fireEvent.press(screen.getByTestId("hr-field-nick-option-b"));
    expect(last()).toEqual(["a", "b"]);
    await fireEvent.press(screen.getByTestId("hr-field-nick-option-a"));
    expect(last()).toEqual(["b"]);
  });

  it("enters a phone number with the country code of the default country", async () => {
    await show(def("phone"));
    await fireEvent.changeText(screen.getByTestId("hr-field-nick"), "01712 345678");
    expect(last()).toBe("+8801712345678");
  });

  it("chooses a country by name", async () => {
    await show(def("country"));
    await fireEvent.press(screen.getByTestId("hr-field-nick"));
    await fireEvent.press(await screen.findByTestId("hr-field-nick-picker-option-IN"));
    expect(last()).toBe("IN");
    expect(screen.getByLabelText("Nickname: India")).toBeTruthy();
  });

  it("uploads a file with the field purpose and holds the stored file", async () => {
    await show(def("file"), null);
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "scan.pdf",
          uri: "file:///cache/scan.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("hr-field-nick-choose"));
    await waitFor(() => expect(last()).toMatchObject({ name: "scan.pdf", size: 2048 }));
    const upload = server.requests.find((r) => r.method === "POST" && r.path === "/api/v1/files");
    expect(upload?.text).toContain("hr.field_file");
    expect(screen.getByTestId("hr-field-nick-name")).toHaveTextContent("scan.pdf");
    await fireEvent.press(screen.getByTestId("hr-field-nick-remove"));
    expect(last()).toBeNull();
  });

  it("deletes the chooser's copy after the upload, and refuses a file over the server's limit first", async () => {
    await show(def("file"), null);
    // The limit comes from the server's /me answer, kept in the session state.
    jest
      .spyOn(mockManager, "getState")
      .mockReturnValue({ ...mockManager.getState(), me: meBody() as never });
    mockPresent.add("file:///cache/DocumentPicker/scan.pdf");
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "scan.pdf",
          uri: "file:///cache/DocumentPicker/scan.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("hr-field-nick-choose"));
    await waitFor(() => expect(last()).toMatchObject({ name: "scan.pdf" }));
    expect(mockEvents).toContain("delete file:///cache/DocumentPicker/scan.pdf");
    await fireEvent.press(screen.getByTestId("hr-field-nick-remove"));
    // Too large: no request is made, and the copy is still removed.
    mockEvents.length = 0;
    const posts = server.requests.filter((r) => r.method === "POST" && r.path === "/api/v1/files");
    mockPresent.add("file:///cache/DocumentPicker/big.pdf");
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "big.pdf",
          uri: "file:///cache/DocumentPicker/big.pdf",
          size: 100 * 1024 * 1024 + 1,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("hr-field-nick-choose"));
    expect(await screen.findByTestId("hr-field-nick-error")).toHaveTextContent(
      "This file is larger than 100 MB. Choose a smaller one.",
    );
    expect(
      server.requests.filter((r) => r.method === "POST" && r.path === "/api/v1/files"),
    ).toHaveLength(posts.length);
    expect(mockEvents).toContain("delete file:///cache/DocumentPicker/big.pdf");
  });

  it("stays quiet when the person backs out of the file chooser", async () => {
    await show(def("file"), null);
    pick.mockResolvedValue({ canceled: true, assets: null });
    await fireEvent.press(screen.getByTestId("hr-field-nick-choose"));
    await act(async () => undefined);
    expect(seen).toHaveLength(0);
    expect(screen.getByTestId("hr-field-nick-choose")).toBeTruthy();
  });
});

// --- field settings --------------------------------------------------------------------------

describe("field settings", () => {
  beforeEach(() => {
    asUser({ "hr.field.manage": all });
    fake.fields = [
      hrField("nationality", "Nationality", "country", { is_system: true, order: 10 }),
      hrField("hobby", "Hobby", "text", { order: 20 }),
    ];
  });

  it("is offered under Administration only with hr.field.manage", async () => {
    asUser({ "hr.field.manage": all, "people.employee.view": ["reports"] });
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    expect(await screen.findByTestId("admin-hr-fields")).toBeTruthy();
    expect(screen.getByTestId("admin-hr-document-types")).toBeTruthy();
    expect(screen.getByTestId("admin-hr-templates")).toBeTruthy();
  });

  it("is not offered without the permission", async () => {
    asUser({ "hr.profile.view": all });
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("me");
    expect(screen.queryByTestId("admin-hr-fields")).toBeNull();
    await go("/hr/fields");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });

  it("lists sections and fields, with a lock on built-in fields", async () => {
    await app();
    await go("/hr/fields");
    expect(await screen.findByTestId("hr-settings-section-personal")).toBeTruthy();
    expect(screen.getByTestId("hr-field-row-nationality")).toBeTruthy();
    expect(screen.getByText("Built in")).toBeTruthy();
    expect(screen.getByText("Hobby")).toBeTruthy();
  });

  it("moves a field down, sending the new order of the section", async () => {
    await app();
    await go("/hr/fields");
    await fireEvent.press(await screen.findByTestId("hr-down-field-nationality"));
    await waitFor(() => expect(fake.calls("POST", /fields\/reorder$/)).toHaveLength(1));
    expect(fake.calls("POST", /fields\/reorder$/)[0]?.body).toEqual({
      section_id: "s1",
      ids: ["f-hobby", "f-nationality"],
    });
  });

  it("cannot move the first field up or the last field down", async () => {
    await app();
    await go("/hr/fields");
    expect(await screen.findByTestId("hr-up-field-nationality")).toBeDisabled();
    expect(screen.getByTestId("hr-down-field-hobby")).toBeDisabled();
  });

  it("adds a section and refuses an empty name", async () => {
    await app();
    await go("/hr/fields");
    await fireEvent.press(await screen.findByTestId("hr-add-section"));
    await fireEvent.press(await screen.findByTestId("hr-section-save"));
    expect(await screen.findByText("Enter a section name.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-section-name"), "Skills");
    await fireEvent.press(screen.getByTestId("hr-section-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/sections$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/sections$/)[0]?.body).toEqual({ name: "Skills" });
    expect(await screen.findByText("Section added.")).toBeTruthy();
  });

  it("renames and deletes a section", async () => {
    await app();
    await go("/hr/fields");
    await fireEvent.press(await screen.findByTestId("hr-edit-section-employment"));
    await fireEvent.changeText(await screen.findByTestId("hr-section-name"), "Work");
    await fireEvent.press(screen.getByTestId("hr-section-save"));
    await waitFor(() => expect(fake.calls("PATCH", /hr\/sections\/s2$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /hr\/sections\/s2$/)[0]?.body).toEqual({
      name: "Work",
      is_active: true,
    });
    await fireEvent.press(await screen.findByTestId("hr-edit-section-employment"));
    await fireEvent.press(await screen.findByTestId("hr-section-delete"));
    await fireEvent.press(await screen.findByTestId("hr-delete-section-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /hr\/sections\/s2$/)).toHaveLength(1));
  });

  it("adds a one-choice field with options and every switch", async () => {
    await app();
    await go("/hr/fields");
    await fireEvent.press(await screen.findByTestId("hr-add-field-personal"));
    await fireEvent.changeText(await screen.findByTestId("hr-field-label"), "Blood group");
    await fireEvent.press(screen.getByTestId("hr-field-type"));
    await fireEvent.press(await screen.findByTestId("hr-field-type-picker-option-single_choice"));
    // No choices yet: saving is refused on the phone.
    await fireEvent.press(screen.getByTestId("hr-field-save"));
    expect(await screen.findByText("Give at least one choice that stays available.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-new-option"), "A positive");
    await fireEvent.press(screen.getByTestId("hr-add-option"));
    await fireEvent.changeText(screen.getByTestId("hr-new-option"), "B positive");
    await fireEvent.press(screen.getByTestId("hr-add-option"));
    await fireEvent.changeText(screen.getByTestId("hr-new-option"), "a positive");
    await fireEvent.press(screen.getByTestId("hr-add-option"));
    expect(await screen.findByText("That choice already exists.")).toBeTruthy();
    await fireEvent(screen.getByTestId("hr-field-required"), "valueChange", true);
    await fireEvent(screen.getByTestId("hr-field-onboarding"), "valueChange", true);
    await fireEvent(screen.getByTestId("hr-field-private"), "valueChange", true);
    await fireEvent(screen.getByTestId("hr-field-selfedit"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("hr-field-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/fields$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/fields$/)[0]?.body).toMatchObject({
      label: "Blood group",
      section_id: "s1",
      field_type: "single_choice",
      options: [
        { value: "a_positive", label: "A positive", retired: false },
        { value: "b_positive", label: "B positive", retired: false },
      ],
      required: true,
      on_onboarding: true,
      private: true,
      employee_can_edit: true,
    });
    expect(await screen.findByText("Field added.")).toBeTruthy();
  });

  it("offers limits for text and none for yes or no", async () => {
    await app();
    await go("/hr/field/new");
    await screen.findByTestId("hr-field-form");
    expect(screen.getByTestId("hr-limit-max_length")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-field-type"));
    await fireEvent.press(await screen.findByTestId("hr-field-type-picker-option-yes_no"));
    expect(screen.queryByTestId("hr-limit-max_length")).toBeNull();
    expect(screen.queryByTestId("hr-options")).toBeNull();
  });

  it("sends limits as numbers, and offers no self-edit for a file", async () => {
    await app();
    await go("/hr/field/new");
    await fireEvent.changeText(await screen.findByTestId("hr-field-label"), "Code");
    await fireEvent.changeText(screen.getByTestId("hr-limit-max_length"), "12");
    await fireEvent.press(screen.getByTestId("hr-field-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/fields$/)).toHaveLength(1));
    expect(
      (fake.calls("POST", /hr\/fields$/)[0]?.body as { validation: unknown }).validation,
    ).toEqual({ max_length: 12 });
    await go("/hr/field/new");
    await fireEvent.press(await screen.findByTestId("hr-field-type"));
    // Thirteen types: the list is searchable and long, so search for the last one.
    await fireEvent.changeText(await screen.findByTestId("hr-field-type-picker-search"), "File");
    await fireEvent.press(await screen.findByTestId("hr-field-type-picker-option-file"));
    expect(screen.queryByTestId("hr-field-selfedit")).toBeNull();
  });

  it("locks the type of a built-in field and offers no delete", async () => {
    await app();
    await go("/hr/field/f-nationality");
    expect(await screen.findByTestId("hr-field-system")).toBeTruthy();
    expect(screen.getByTestId("hr-field-type")).toBeDisabled();
    expect(screen.queryByTestId("hr-field-delete")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("hr-field-label"), "Citizenship");
    await fireEvent(screen.getByTestId("hr-field-private"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("hr-field-save"));
    await waitFor(() => expect(fake.calls("PATCH", /hr\/fields\/f-nationality$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /hr\/fields\/f-nationality$/)[0]?.body).toMatchObject({
      label: "Citizenship",
      private: true,
      field_type: "country",
    });
  });

  it("retires a saved option instead of removing it, and removes a new one", async () => {
    fake.fields = [
      hrField("grade", "Grade", "single_choice", {
        options: choices(["g1", "Grade 1"], ["g2", "Grade 2"]),
      }),
    ];
    await app();
    await go("/hr/field/f-grade");
    await fireEvent.press(await screen.findByTestId("hr-option-retire-g2"));
    expect(screen.getByText(/Choice 2 \(retired\)/)).toBeTruthy();
    expect(screen.getByTestId("hr-option-retire-g2")).toHaveTextContent("Restore");
    await fireEvent.changeText(screen.getByTestId("hr-new-option"), "Grade 3");
    await fireEvent.press(screen.getByTestId("hr-add-option"));
    await fireEvent.press(await screen.findByTestId("hr-option-remove-grade_3"));
    expect(screen.queryByTestId("hr-option-grade_3")).toBeNull();
    await fireEvent.press(screen.getByTestId("hr-field-save"));
    await waitFor(() => expect(fake.calls("PATCH", /hr\/fields\/f-grade$/)).toHaveLength(1));
    expect(
      (fake.calls("PATCH", /hr\/fields\/f-grade$/)[0]?.body as { options: unknown }).options,
    ).toEqual([
      { value: "g1", label: "Grade 1", retired: false },
      { value: "g2", label: "Grade 2", retired: true },
    ]);
  });

  it("shows the server's message when a field cannot be deleted", async () => {
    await app();
    await go("/hr/field/f-hobby");
    fake.fail.set("DELETE /api/v1/hr/fields/f-hobby", {
      status: 409,
      body: {
        error: {
          code: "DEPENDENCY_VIOLATION",
          message: "This field has values. Make it inactive instead; the values are kept.",
          details: [],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(await screen.findByTestId("hr-field-delete"));
    await fireEvent.press(await screen.findByTestId("hr-delete-field-confirm"));
    expect(await screen.findByTestId("hr-delete-field-error")).toHaveTextContent(
      /This field has values\./,
    );
  });
});

// --- add employee with onboarding fields -----------------------------------------------------

describe("add employee with HR fields", () => {
  const people = {
    "people.employee.view": all,
    "people.employee.create": all,
    "organization.branch.manage": all,
    "organization.department.manage": all,
    "hr.profile.update": all,
  };
  beforeEach(() => {
    asUser(people);
    server.departments = [
      {
        id: "d1",
        name: "Sales",
        code: "SAL",
        description: "",
        parent_id: null,
        head_id: null,
        is_active: true,
      },
    ];
    server.branches = [
      {
        id: "b1",
        name: "Head Office",
        code: "HQ",
        city: "Dhaka",
        country: "BD",
        address: "",
        phone: "",
        head_id: null,
        is_active: true,
      },
    ];
    fake.fields = [
      hrField("nationality", "Nationality", "country", {
        is_system: true,
        on_onboarding: true,
        order: 10,
      }),
      hrField("tshirt", "T-shirt size", "single_choice", {
        on_onboarding: true,
        required: true,
        options: choices(["m", "Medium"], ["l", "Large"]),
        order: 20,
      }),
      hrField("employment_type", "Employment type", "single_choice", {
        section_id: "s2",
        on_onboarding: true,
        options: choices(["permanent", "Permanent"]),
        order: 10,
      }),
      hrField("hobby", "Hobby", "text", { order: 30 }),
    ];
  });

  async function open() {
    await app();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("add-employee"));
    await screen.findByTestId("employee-create");
    await screen.findByTestId("hr-onboarding-personal");
  }
  const fillName = async () => {
    await fireEvent.changeText(screen.getByTestId("first-name"), "Rafi");
    await fireEvent.changeText(screen.getByTestId("last-name"), "Khan");
  };
  const chooseSize = async (option: string) => {
    await fireEvent.press(screen.getByTestId("hr-field-tshirt"));
    await fireEvent.press(await screen.findByTestId(`hr-field-tshirt-picker-option-${option}`));
  };
  const place = async () => {
    await fireEvent.press(await screen.findByTestId("branch-field"));
    await fireEvent.press(await screen.findByTestId("picker-branch-option-b1"));
    await fireEvent.press(screen.getByTestId("department-field"));
    await fireEvent.press(await screen.findByTestId("picker-department-option-d1"));
  };

  it("shows personal fields on step 1 and employment fields on step 2, and none that are not asked", async () => {
    await open();
    expect(screen.getByTestId("hr-field-nationality")).toBeTruthy();
    expect(screen.getByTestId("hr-field-tshirt")).toBeTruthy();
    expect(screen.queryByTestId("hr-field-hobby")).toBeNull();
    expect(screen.queryByTestId("hr-field-employment_type")).toBeNull();
    await fillName();
    await chooseSize("l");
    await fireEvent.press(screen.getByTestId("step-next"));
    await screen.findByTestId("code-preview");
    expect(await screen.findByTestId("hr-field-employment_type")).toBeTruthy();
    expect(screen.queryByTestId("hr-field-tshirt")).toBeNull();
  });

  it("checks a required field with the dry run before moving on", async () => {
    await open();
    await fillName();
    await fireEvent.press(screen.getByTestId("step-next"));
    expect(await screen.findByText("This field is required.")).toBeTruthy();
    expect(fake.calls("POST", /values\/validate$/)).toHaveLength(1);
    expect(fake.calls("POST", /values\/validate$/)[0]?.body).toEqual({
      values: {},
      onboarding: true,
    });
    // Still on step 1, and nothing was created.
    expect(screen.getByTestId("hr-field-tshirt")).toBeTruthy();
    expect(fake.calls("POST", /^\/api\/v1\/employees$/)).toHaveLength(0);
  });

  it("creates the employee, then saves the HR values with the onboarding flag", async () => {
    await open();
    await fillName();
    await fireEvent.press(screen.getByTestId("hr-field-nationality"));
    await fireEvent.press(await screen.findByTestId("hr-field-nationality-picker-option-BD"));
    await chooseSize("m");
    await fireEvent.press(screen.getByTestId("step-next"));
    await screen.findByTestId("code-preview");
    await place();
    await fireEvent.press(screen.getByTestId("hr-field-employment_type"));
    await fireEvent.press(
      await screen.findByTestId("hr-field-employment_type-picker-option-permanent"),
    );
    // Two steps only (no account permission): the second step finishes.
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByTestId("employee-created")).toBeTruthy();
    const saved = fake.calls("PUT", /hr\/employees\/new1\/values$/);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.body).toEqual({
      values: { nationality: "BD", tshirt: "m", employment_type: "permanent" },
      onboarding: true,
    });
    expect(screen.queryByTestId("hr-not-saved")).toBeNull();
  });

  it("does not create the employee when the dry run on the last step fails", async () => {
    await open();
    await fillName();
    await chooseSize("m");
    await fireEvent.press(screen.getByTestId("step-next"));
    await screen.findByTestId("code-preview");
    await place();
    // A field turned required meanwhile.
    (fake.fields[2] as Record<string, unknown>).required = true;
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByText("This field is required.")).toBeTruthy();
    expect(fake.calls("POST", /^\/api\/v1\/employees$/)).toHaveLength(0);
  });

  it("tells the person when the HR details could not be saved after the employee was added", async () => {
    await open();
    await fillName();
    await chooseSize("m");
    await fireEvent.press(screen.getByTestId("step-next"));
    await screen.findByTestId("code-preview");
    await place();
    fake.fail.set("PUT /api/v1/hr/employees/new1/values", {
      status: 500,
      body: {
        error: { code: "SERVER_ERROR", message: "Server error", details: [], request_id: "r" },
      },
    });
    await fireEvent.press(screen.getByTestId("step-finish"));
    expect(await screen.findByTestId("hr-not-saved")).toBeTruthy();
    expect(screen.getByTestId("open-profile")).toBeTruthy();
    expect(screen.queryByTestId("add-another")).toBeNull();
  });

  it("asks nothing extra without hr.profile.update", async () => {
    asUser({ ...people, "hr.profile.update": undefined });
    await app();
    await fireEvent.press(await screen.findByTestId("section-directory"));
    await fireEvent.press(await screen.findByTestId("add-employee"));
    await screen.findByTestId("employee-create");
    expect(screen.queryByTestId("hr-field-tshirt")).toBeNull();
    expect(fake.calls("GET", /hr\/fields/)).toHaveLength(0);
  });
});

// --- employee profile ------------------------------------------------------------------------

describe("employee profile, HR tabs", () => {
  const profileTabs = {
    "people.employee.view": all,
    "hr.profile.view": all,
    "hr.profile.update": all,
    "hr.private.view": all,
    "hr.document.view": all,
    "hr.document.manage": all,
    "hr.history.view": all,
    "hr.history.manage": all,
    "hr.onboarding.view": all,
    "hr.onboarding.manage": all,
  };
  beforeEach(() => {
    fake.fields = [
      hrField("nationality", "Nationality", "country", { is_system: true, order: 10 }),
      hrField("national_id", "National ID", "text", {
        is_system: true,
        private: true,
        order: 20,
        required: true,
      }),
      hrField("employment_type", "Employment type", "single_choice", {
        section_id: "s2",
        options: choices(["permanent", "Permanent"], ["contract", "Contract"]),
      }),
    ];
    fake.values.e5 = { nationality: "BD", employment_type: "permanent" };
  });

  it("shows no HR tab without the permissions", async () => {
    asUser({ "people.employee.view": all });
    await app();
    await go("/employee/e5");
    await screen.findByTestId("employee-detail");
    for (const tab of ["tab-hr", "tab-documents", "tab-history", "tab-onboarding"])
      expect(screen.queryByTestId(tab)).toBeNull();
  });

  it("shows only the tabs the person may open", async () => {
    asUser({ "people.employee.view": all, "hr.history.view": all });
    await app();
    await go("/employee/e5");
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("tab-hr")).toBeNull();
    expect(screen.getByTestId("tab-history")).toBeTruthy();
  });

  it("offers a tab held only for oneself on the own profile and never on another's", async () => {
    asUser({ "people.employee.view": all, "hr.history.view": ["own"] });
    server.employeeDetails.e1 = { ...EMPLOYEE_DETAIL, id: "e1", full_name: "Ana Silva" };
    await app();
    await go("/employee/e5");
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("tab-history")).toBeNull();
    await go("/employee/e1");
    await screen.findByTestId("employee-detail");
    expect(await screen.findByTestId("tab-history")).toBeTruthy();
  });

  it("does not open a hidden tab named by a link", async () => {
    asUser({ "people.employee.view": all, "hr.document.view": ["own"] });
    await app();
    await go("/employee/e5?tab=documents");
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("tab-documents")).toBeNull();
    expect(screen.getByTestId("tab-job")).toBeTruthy();
  });

  it("shows sections as read rows with a lock on private fields, and the completeness", async () => {
    asUser(profileTabs);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    expect(await screen.findByTestId("hr-section-personal")).toBeTruthy();
    expect(screen.getByTestId("hr-value-nationality")).toHaveTextContent(/Bangladesh/);
    expect(screen.getByTestId("hr-value-employment_type")).toHaveTextContent(/Permanent/);
    expect(screen.getByText("Private")).toBeTruthy();
    expect(screen.getByTestId("hr-completeness-text")).toHaveTextContent(
      "0 of 1 required details are filled in.",
    );
    expect(screen.getByTestId("hr-missing")).toHaveTextContent("Missing: National ID");
  });

  it("says private details are hidden without hr.private.view", async () => {
    asUser({ ...profileTabs, "hr.private.view": undefined });
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    expect(await screen.findByTestId("hr-private-note")).toBeTruthy();
  });

  it("edits one section and sends only what changed", async () => {
    asUser(profileTabs);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await fireEvent.press(await screen.findByTestId("hr-edit-personal"));
    await fireEvent.changeText(screen.getByTestId("hr-field-national_id"), "1234567890");
    await fireEvent.press(screen.getByTestId("hr-save-personal"));
    await waitFor(() => expect(fake.calls("PUT", /hr\/employees\/e5\/values$/)).toHaveLength(1));
    expect(fake.calls("PUT", /hr\/employees\/e5\/values$/)[0]?.body).toEqual({
      values: { national_id: "1234567890" },
    });
    expect(await screen.findByText("Details saved.")).toBeTruthy();
    expect(await screen.findByTestId("hr-completeness-text")).toHaveTextContent(
      "All required details are filled in.",
    );
  });

  it("clears a field by sending null", async () => {
    asUser(profileTabs);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await fireEvent.press(await screen.findByTestId("hr-edit-employment"));
    await fireEvent.press(screen.getByTestId("hr-field-employment_type"));
    await fireEvent.press(
      await screen.findByTestId("hr-field-employment_type-picker-option-clear"),
    );
    await fireEvent.press(screen.getByTestId("hr-save-employment"));
    await waitFor(() => expect(fake.calls("PUT", /hr\/employees\/e5\/values$/)).toHaveLength(1));
    expect(fake.calls("PUT", /hr\/employees\/e5\/values$/)[0]?.body).toEqual({
      values: { employment_type: null },
    });
  });

  it("closes the form without a request when nothing changed", async () => {
    asUser(profileTabs);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await fireEvent.press(await screen.findByTestId("hr-edit-employment"));
    await fireEvent.press(screen.getByTestId("hr-save-employment"));
    await waitFor(() => expect(screen.queryByTestId("hr-save-employment")).toBeNull());
    expect(fake.calls("PUT", /hr\/employees\/e5\/values$/)).toHaveLength(0);
  });

  it("shows the server's message on the field that failed and keeps the form open", async () => {
    asUser(profileTabs);
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await fireEvent.press(await screen.findByTestId("hr-edit-personal"));
    await fireEvent.changeText(screen.getByTestId("hr-field-national_id"), "x");
    fake.fail.set("PUT /api/v1/hr/employees/e5/values", {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_ERROR",
          message: "Check the values.",
          details: [
            {
              field: "values.national_id",
              code: "TOO_SHORT",
              message: "Use at least 5 characters.",
            },
          ],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(screen.getByTestId("hr-save-personal"));
    expect(await screen.findByText("Use at least 5 characters.")).toBeTruthy();
    expect(screen.getByTestId("hr-field-national_id")).toBeTruthy();
  });

  it("saves when the server answers with a count only (the caller may not view the profile)", async () => {
    asUser({ ...profileTabs });
    fake.countOnly = true;
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await fireEvent.press(await screen.findByTestId("hr-edit-personal"));
    await fireEvent.changeText(screen.getByTestId("hr-field-national_id"), "1234567890");
    await fireEvent.press(screen.getByTestId("hr-save-personal"));
    expect(await screen.findByText("Details saved.")).toBeTruthy();
    expect(screen.queryByTestId("hr-save-personal")).toBeNull();
  });

  it("has no Edit button when the server says nothing is editable", async () => {
    asUser({ ...profileTabs, "hr.profile.update": undefined });
    fake.readOnly = true;
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
    await screen.findByTestId("hr-section-personal");
    expect(screen.queryByTestId("hr-edit-personal")).toBeNull();
  });
});

// --- documents -------------------------------------------------------------------------------

describe("expiring documents", () => {
  const soon = {
    id: "d7",
    employee: { id: "e5" },
    document_type: { id: "dt1", name: "Permit", private: false },
    title: "Work permit",
    issued_on: null,
    expires_on: "2026-12-20",
    expired: false,
    file: null,
    created_at: "2026-01-01T00:00:00Z",
  };

  it("is offered on the Me tab only with hr.document.view, and lists the documents", async () => {
    asUser({ "hr.document.view": all, "people.employee.view": all });
    fake.documents = [soon];
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-expiring-documents"));
    expect(await screen.findByTestId("hr-expiring-d7")).toBeTruthy();
    expect(screen.getByText("Mira Das")).toBeTruthy();
    expect(screen.getByText(/Work permit · Expires/)).toBeTruthy();
  });

  it("opens the employee's Documents tab from a row", async () => {
    asUser({ "hr.document.view": all, "people.employee.view": all });
    fake.documents = [soon];
    await app();
    await go("/hr/expiring");
    await fireEvent.press(await screen.findByTestId("hr-expiring-d7"));
    expect(await screen.findByTestId("hr-documents")).toBeTruthy();
  });

  it("is not offered without the permission", async () => {
    asUser({ "people.employee.view": all });
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("me");
    expect(screen.queryByTestId("open-expiring-documents")).toBeNull();
  });
});

describe("opening a tab from a link", () => {
  it("opens the onboarding tab named in the link", async () => {
    asUser({ "people.employee.view": all, "hr.onboarding.view": all });
    fake.checklists = [];
    await app();
    await go("/employee/e5?tab=onboarding");
    expect(await screen.findByTestId("hr-onboarding")).toBeTruthy();
  });
});

describe("documents", () => {
  beforeEach(() => {
    asUser({ "people.employee.view": all, "hr.document.view": all, "hr.document.manage": all });
    fake.documents = [
      {
        id: "d1",
        employee: { id: "e5" },
        document_type: { id: "dt2", name: "Contract", private: true },
        title: "Employment contract",
        issued_on: "2025-01-01",
        expires_on: "2025-12-31",
        expired: true,
        file: { id: "0194c4a2-8b1e-7f00-8a3c-0000000000a1", name: "contract.pdf", size: 4096 },
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    fake.files["0194c4a2-8b1e-7f00-8a3c-0000000000a1"] = { name: "contract.pdf", size: 4096 };
  });

  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-documents"));
    await screen.findByTestId("hr-documents");
  };

  it("lists documents with the private lock, the expiry and an Expired mark", async () => {
    await open();
    expect(await screen.findByText("Employment contract")).toBeTruthy();
    expect(screen.getByText("Private")).toBeTruthy();
    expect(screen.getByText("Expired")).toBeTruthy();
  });

  it("downloads a document with the session and opens the share sheet", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-document-open-d1"));
    await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(mockWritten).toHaveLength(1);
    expect((Sharing.shareAsync as unknown as jest.Mock).mock.calls[0]?.[0]).toContain(
      "attachments/0194c4a2-8b1e-7f00-8a3c-0000000000a1/contract.pdf",
    );
    const download = server.requests.find(
      (r) => r.path === "/api/v1/files/0194c4a2-8b1e-7f00-8a3c-0000000000a1",
    );
    expect(download?.headers.authorization).toMatch(/^Bearer /);
    // Earlier copies go before the next download. The current copy stays while another app may
    // still be reading it; sign-out and app start purge the folder.
    expect(mockEvents).toEqual(["delete file:///cache/attachments", "share"]);
  });

  it("removes the previous copy when the next file is opened and shows a failed share", async () => {
    (Sharing.shareAsync as unknown as jest.Mock<() => Promise<void>>).mockRejectedValueOnce(
      new Error("no app"),
    );
    await open();
    await fireEvent.press(await screen.findByTestId("hr-document-open-d1"));
    expect(await screen.findByTestId("hr-document-open-error-d1")).toBeTruthy();
    expect(mockEvents).toEqual(["delete file:///cache/attachments"]);
    await fireEvent.press(screen.getByTestId("hr-document-open-d1"));
    await waitFor(() => expect(mockEvents).toContain("share"));
    expect(mockEvents.filter((e) => e === "delete file:///cache/attachments")).toHaveLength(2);
  });

  it("does not use a file id that is not a UUID in a path", async () => {
    fake.documents[0] = {
      ...fake.documents[0],
      file: { id: "../../etc/passwd", name: "x.pdf", size: 1 },
    };
    await open();
    await fireEvent.press(await screen.findByTestId("hr-document-open-d1"));
    expect(await screen.findByTestId("hr-document-open-error-d1")).toBeTruthy();
    expect(server.requests.some((r) => r.path.includes("passwd"))).toBe(false);
    expect(mockWritten).toHaveLength(0);
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("says so when a file cannot be opened", async () => {
    await open();
    fake.fail.set("GET /api/v1/files/0194c4a2-8b1e-7f00-8a3c-0000000000a1", {
      status: 404,
      body: { error: { code: "NOT_FOUND", message: "Gone", details: [], request_id: "r" } },
    });
    await fireEvent.press(await screen.findByTestId("hr-document-open-d1"));
    expect(await screen.findByTestId("hr-document-open-error-d1")).toBeTruthy();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  it("adds a document: type, title, a file from the chooser and an expiry date", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-add-document"));
    // Nothing chosen yet: the form says what is missing and sends nothing.
    await fireEvent.press(await screen.findByTestId("hr-doc-save"));
    expect(await screen.findByText("Choose a document type.")).toBeTruthy();
    expect(screen.getByText("Enter a title.")).toBeTruthy();
    expect(screen.getByText("Choose a file.")).toBeTruthy();
    expect(fake.calls("POST", /documents$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("hr-doc-type"));
    await fireEvent.press(await screen.findByTestId("hr-doc-type-picker-option-dt2"));
    await fireEvent.changeText(screen.getByTestId("hr-doc-title"), "Signed contract");
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "scan.pdf",
          uri: "file:///cache/scan.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("hr-doc-file-choose"));
    await screen.findByTestId("hr-doc-file-name");
    const upload = server.requests.find((r) => r.method === "POST" && r.path === "/api/v1/files");
    expect(upload?.text).toContain("hr.document");
    // A type that needs an expiry date asks for one.
    await fireEvent.press(screen.getByTestId("hr-doc-save"));
    expect(await screen.findByText("This type needs an expiry date.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-doc-expires"));
    await fireEvent.press(await screen.findByTestId("hr-doc-expires-today"));
    await fireEvent.press(screen.getByTestId("hr-doc-save"));
    await waitFor(() =>
      expect(fake.calls("POST", /hr\/employees\/e5\/documents$/)).toHaveLength(1),
    );
    expect(fake.calls("POST", /hr\/employees\/e5\/documents$/)[0]?.body).toMatchObject({
      document_type_id: "dt2",
      title: "Signed contract",
      file_id: expect.stringMatching(/^hf/),
    });
    expect(await screen.findByText("Document added.")).toBeTruthy();
    expect(await screen.findByText("Signed contract")).toBeTruthy();
  });

  it("changes the title of a document", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-document-edit-d1"));
    await fireEvent.changeText(await screen.findByTestId("hr-doc-title"), "Contract 2025");
    await fireEvent.press(screen.getByTestId("hr-doc-save"));
    await waitFor(() => expect(fake.calls("PATCH", /hr\/documents\/d1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /hr\/documents\/d1$/)[0]?.body).toMatchObject({
      title: "Contract 2025",
    });
  });

  it("removes a document after a confirmation", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-document-remove-d1"));
    await fireEvent.press(await screen.findByTestId("hr-remove-document-confirm"));
    await waitFor(() => expect(fake.calls("DELETE", /hr\/documents\/d1$/)).toHaveLength(1));
    expect(await screen.findByText("Document removed.")).toBeTruthy();
    expect(await screen.findByTestId("hr-documents-empty")).toBeTruthy();
  });

  it("has no add, edit or remove without hr.document.manage", async () => {
    asUser({ "people.employee.view": all, "hr.document.view": all });
    await open();
    await screen.findByText("Employment contract");
    expect(screen.queryByTestId("hr-add-document")).toBeNull();
    expect(screen.queryByTestId("hr-document-edit-d1")).toBeNull();
    expect(screen.queryByTestId("hr-document-remove-d1")).toBeNull();
  });
});

// --- history ---------------------------------------------------------------------------------

describe("history", () => {
  beforeEach(() => {
    asUser({ "people.employee.view": all, "hr.history.view": all, "hr.history.manage": all });
    fake.events = [
      {
        id: "ev1",
        kind: "transfer",
        effective_date: "2026-06-01",
        details: { from_department: "Sales", to_department: "Finance" },
        created_by: null,
        created_at: "2026-06-01T00:00:00Z",
      },
      {
        id: "ev0",
        kind: "joined",
        effective_date: "2026-01-01",
        details: { job_title: "Analyst" },
        created_by: null,
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
  });

  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-history"));
  };

  it("shows the timeline as sentences with dates", async () => {
    await open();
    expect(await screen.findByText("Moved from Sales to Finance")).toBeTruthy();
    expect(screen.getByText("Joined: Analyst")).toBeTruthy();
    expect(screen.getByTestId("hr-event-ev1")).toHaveTextContent(/1 Jun 2026/);
  });

  it("adds a note, and needs text for it", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-add-note"));
    await fireEvent.press(await screen.findByTestId("hr-note-save"));
    expect(await screen.findByText("Write the note.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-note-text"), "Completed safety training");
    await fireEvent.press(screen.getByTestId("hr-note-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/employees\/e5\/history$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/employees\/e5\/history$/)[0]?.body).toEqual({
      kind: "note",
      text: "Completed safety training",
    });
    expect(await screen.findByText("Added to the history.")).toBeTruthy();
  });

  it("adds a confirmation without text", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-add-note"));
    await fireEvent.press(await screen.findByTestId("hr-note-kind-confirmation"));
    await fireEvent.press(screen.getByTestId("hr-note-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/employees\/e5\/history$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/employees\/e5\/history$/)[0]?.body).toMatchObject({
      kind: "confirmation",
    });
  });

  it("offers no add button without hr.history.manage", async () => {
    asUser({ "people.employee.view": all, "hr.history.view": all });
    await open();
    await screen.findByText("Joined: Analyst");
    expect(screen.queryByTestId("hr-add-note")).toBeNull();
  });
});

// --- onboarding ------------------------------------------------------------------------------

describe("onboarding", () => {
  const task = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
    id,
    checklist_id: "c1",
    title,
    description: "",
    assignee_rule: "hr",
    assignee: null,
    due_on: null,
    overdue: false,
    done_at: null,
    done_by: null,
    note: "",
    ...extra,
  });
  beforeEach(() => {
    asUser({ "people.employee.view": all, "hr.onboarding.view": all, "hr.onboarding.manage": all });
    fake.templates = [
      {
        id: "tp1",
        name: "Standard onboarding",
        is_active: true,
        is_default: true,
        tasks: [
          {
            title: "Issue laptop",
            description: "",
            assignee_rule: "hr",
            assignee_user: null,
            due_offset_days: 0,
          },
          {
            title: "Sign policies",
            description: "",
            assignee_rule: "employee",
            assignee_user: null,
            due_offset_days: 3,
          },
        ],
      },
    ];
    fake.checklists = [
      {
        id: "c1",
        employee: { id: "e5" },
        template_name: "Standard onboarding",
        status: "in_progress",
        started_on: "2026-12-01",
        progress: { done: 0, total: 2 },
        tasks: [
          task("t1", "Issue laptop"),
          task("t2", "Sign policies", {
            assignee_rule: "employee",
            due_on: "2026-12-04",
            overdue: true,
          }),
        ],
      },
    ];
  });

  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-onboarding"));
  };

  it("shows the checklist with its progress, who does each task and overdue marks", async () => {
    await open();
    expect(await screen.findByTestId("hr-checklist-progress-c1")).toHaveTextContent("0 of 2 done");
    expect(screen.getByTestId("hr-task-t1")).toBeTruthy();
    expect(screen.getByText(/By The employee · Due 4 Dec 2026 · Overdue/)).toBeTruthy();
  });

  it("shows a formatted task description", async () => {
    const first = fake.checklists[0] as { tasks: unknown[] };
    first.tasks[0] = task("t1", "Issue laptop", {
      description: "Use the **blue** bag\n\n- Charger\n- Mouse",
    });
    await open();
    expect(await screen.findByTestId("hr-task-description-t1")).toHaveTextContent(/blue/);
    expect(screen.getByTestId("hr-task-description-t1")).toHaveTextContent(/Charger/);
    expect(screen.getByTestId("hr-task-description-t1")).not.toHaveTextContent(/\*\*/);
  });

  it("marks a task done, updates the progress, and unmarks it", async () => {
    await open();
    await fireEvent.press(await screen.findByTestId("hr-task-t1"));
    // A plain task needs a note: the sheet refuses to send without one.
    await fireEvent.press(await screen.findByTestId("hr-done-save"));
    expect(await screen.findByText("Say briefly what was done.")).toBeTruthy();
    expect(fake.calls("PATCH", /onboarding\/tasks\/t1$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("hr-done-note"), "Handed over");
    await fireEvent.press(screen.getByTestId("hr-done-save"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/tasks\/t1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /onboarding\/tasks\/t1$/)[0]?.body).toEqual({
      done: true,
      note: "Handed over",
    });
    expect(await screen.findByText("1 of 2 done")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-task-t1"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/tasks\/t1$/)).toHaveLength(2));
    expect(fake.calls("PATCH", /onboarding\/tasks\/t1$/)[1]?.body).toEqual({ done: false });
  });

  it("shows the server's message when a task cannot be changed", async () => {
    await open();
    fake.fail.set("PATCH /api/v1/hr/onboarding/tasks/t1", {
      status: 409,
      body: {
        error: {
          code: "STATE_INVALID",
          message: "This checklist was cancelled.",
          details: [],
          request_id: "r",
        },
      },
    });
    await fireEvent.press(await screen.findByTestId("hr-task-t1"));
    await fireEvent.changeText(await screen.findByTestId("hr-done-note"), "Handed over");
    await fireEvent.press(screen.getByTestId("hr-done-save"));
    expect(await screen.findByTestId("hr-done-error")).toHaveTextContent(
      "This checklist was cancelled.",
    );
  });

  it("starts a checklist from a template and cancels it", async () => {
    fake.checklists = [];
    await open();
    expect(await screen.findByTestId("hr-onboarding-empty")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("hr-start-checklist"));
    await fireEvent.press(await screen.findByTestId("hr-template-picker-option-tp1"));
    await waitFor(() =>
      expect(fake.calls("POST", /hr\/employees\/e5\/onboarding$/)).toHaveLength(1),
    );
    expect(fake.calls("POST", /hr\/employees\/e5\/onboarding$/)[0]?.body).toEqual({
      template_id: "tp1",
    });
    expect(await screen.findByText("Checklist started.")).toBeTruthy();
    const checklist = fake.checklists[0] as { id: string };
    await fireEvent.press(await screen.findByTestId(`hr-cancel-checklist-${checklist.id}`));
    await fireEvent.press(await screen.findByTestId("hr-cancel-checklist-confirm"));
    await waitFor(() => expect(fake.calls("POST", /checklists\/c\d+\/cancel$/)).toHaveLength(1));
  });

  it("only reads without hr.onboarding.manage", async () => {
    asUser({ "people.employee.view": all, "hr.onboarding.view": all });
    await open();
    await screen.findByTestId("hr-checklist-c1");
    expect(screen.queryByTestId("hr-start-checklist")).toBeNull();
    expect(screen.queryByTestId("hr-cancel-checklist-c1")).toBeNull();
  });
});

// --- templates and settings ------------------------------------------------------------------

describe("document types and onboarding templates", () => {
  beforeEach(() => {
    asUser({ "hr.field.manage": all, "hr.onboarding.view": all });
    fake.templates = [
      {
        id: "tp1",
        name: "Standard onboarding",
        is_active: true,
        is_default: true,
        tasks: [
          {
            title: "Issue laptop",
            description: "",
            assignee_rule: "hr",
            assignee_user: null,
            due_offset_days: 0,
          },
        ],
      },
    ];
  });

  it("adds a private document type that needs an expiry date", async () => {
    await app();
    await go("/hr/document-types");
    expect(await screen.findByTestId("hr-document-type-dt1")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-add-document-type"));
    await fireEvent.press(await screen.findByTestId("hr-type-save"));
    expect(await screen.findByText("Enter a name.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-type-name"), "Work permit");
    await fireEvent(screen.getByTestId("hr-type-private"), "valueChange", true);
    await fireEvent(screen.getByTestId("hr-type-expiry"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("hr-type-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/document-types$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/document-types$/)[0]?.body).toEqual({
      name: "Work permit",
      private: true,
      requires_expiry: true,
      required: false,
    });
    expect(await screen.findByText("Document type added.")).toBeTruthy();
  });

  it("makes a document type not in use", async () => {
    await app();
    await go("/hr/document-types");
    await fireEvent.press(await screen.findByTestId("hr-document-type-dt1"));
    await fireEvent(await screen.findByTestId("hr-type-active"), "valueChange", false);
    await fireEvent.press(screen.getByTestId("hr-type-save"));
    await waitFor(() => expect(fake.calls("PATCH", /hr\/document-types\/dt1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /hr\/document-types\/dt1$/)[0]?.body).toMatchObject({
      is_active: false,
    });
  });

  it("lists templates and adds one with two tasks in the order chosen", async () => {
    await app();
    await go("/hr/templates");
    expect(await screen.findByTestId("hr-template-tp1")).toBeTruthy();
    expect(screen.getByText("1 tasks")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-add-template"));
    await fireEvent.press(await screen.findByTestId("hr-template-save"));
    expect(await screen.findByText("Enter a name.")).toBeTruthy();
    expect(screen.getByText("Enter the task.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-template-name"), "Interns");
    await fireEvent.changeText(screen.getByTestId("hr-task-title-1"), "Meet your mentor");
    expect(screen.getByTestId("hr-task-description-1-bold")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("hr-task-due-1"), "2");
    await fireEvent.press(screen.getByTestId("hr-add-task"));
    await fireEvent.changeText(screen.getByTestId("hr-task-title-2"), "Sign the policy");
    await fireEvent.press(screen.getByTestId("hr-task-rule-2"));
    await fireEvent.press(await screen.findByTestId("hr-task-rule-picker-option-employee"));
    await fireEvent.press(screen.getByTestId("hr-task-up-2"));
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    await waitFor(() => expect(fake.calls("POST", /onboarding\/templates$/)).toHaveLength(1));
    expect(fake.calls("POST", /onboarding\/templates$/)[0]?.body).toEqual({
      name: "Interns",
      is_active: true,
      is_default: false,
      tasks: [
        {
          title: "Sign the policy",
          description: "",
          assignee_rule: "employee",
          assignee_user_id: null,
          due_offset_days: 0,
          kind: "manual",
        },
        {
          title: "Meet your mentor",
          description: "",
          assignee_rule: "hr",
          assignee_user_id: null,
          due_offset_days: 2,
          kind: "manual",
        },
      ],
    });
  });

  it("refuses a due offset above 365 days", async () => {
    await app();
    await go("/hr/template/new");
    await fireEvent.changeText(await screen.findByTestId("hr-template-name"), "X");
    await fireEvent.changeText(screen.getByTestId("hr-task-title-1"), "Task");
    await fireEvent.changeText(screen.getByTestId("hr-task-due-1"), "400");
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    expect(await screen.findByText("Use a whole number from 0 to 365.")).toBeTruthy();
    expect(fake.calls("POST", /onboarding\/templates$/)).toHaveLength(0);
  });

  it("changes and deletes a template", async () => {
    await app();
    await go("/hr/template/tp1");
    await fireEvent.changeText(await screen.findByTestId("hr-template-name"), "Standard v2");
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/templates\/tp1$/)).toHaveLength(1));
    await go("/hr/template/tp1");
    await fireEvent.press(await screen.findByTestId("hr-template-delete"));
    await fireEvent.press(await screen.findByTestId("hr-delete-template-confirm"));
    await waitFor(() =>
      expect(fake.calls("DELETE", /onboarding\/templates\/tp1$/)).toHaveLength(1),
    );
  });

  it("keeps a profile task a profile task when the template is saved, and can switch it", async () => {
    (fake.templates[0]?.tasks as Record<string, unknown>[])[1] = {
      title: "Sign policies",
      description: "",
      assignee_rule: "employee",
      assignee_user: null,
      due_offset_days: 3,
      kind: "profile",
    };
    await app();
    await go("/hr/template/tp1");
    await fireEvent.changeText(await screen.findByTestId("hr-template-name"), "Standard v2");
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/templates\/tp1$/)).toHaveLength(1));
    const sent = fake.calls("PATCH", /onboarding\/templates\/tp1$/)[0]?.body as {
      tasks: { kind: string }[];
    };
    expect(sent.tasks.map((x) => x.kind)).toEqual(["manual", "profile"]);
  });

  it("lets a reader without hr.field.manage see templates but not change them", async () => {
    asUser({ "hr.onboarding.view": all });
    await app();
    await go("/hr/templates");
    expect(await screen.findByTestId("hr-template-tp1")).toBeTruthy();
    expect(screen.queryByTestId("hr-add-template")).toBeNull();
    await go("/hr/template/tp1");
    expect(await screen.findByTestId("not-allowed")).toBeTruthy();
  });
});

// --- equipment and onboarding by evidence (PO decision 2026-12-21) ------------------------------

const LAPTOP = {
  id: "q1",
  employee_id: "e5",
  kind: "laptop",
  make_model: "Dell Latitude 5440",
  serial_or_tag: "DL5440-ZJ-0091",
  issued_on: "2026-11-21",
  condition: "new",
  note: "",
  returned_on: null,
  return_note: "",
  status: "issued",
  created_at: "2026-11-21T08:00:00Z",
};

describe("equipment", () => {
  const openTab = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-equipment"));
  };
  beforeEach(() => {
    asUser({
      "people.employee.view": all,
      "hr.equipment.view": all,
      "hr.equipment.manage": all,
    });
  });

  it("lists the issued items with serial and status", async () => {
    fake.equipment = [LAPTOP];
    await openTab();
    expect(await screen.findByText("Dell Latitude 5440")).toBeTruthy();
    expect(screen.getByText(/Laptop · DL5440-ZJ-0091/)).toBeTruthy();
    expect(screen.getByText("Issued")).toBeTruthy();
  });

  it("adds equipment with a chosen kind and condition", async () => {
    await openTab();
    await fireEvent.press(await screen.findByTestId("hr-add-equipment"));
    await fireEvent.press(await screen.findByTestId("hr-equipment-save"));
    expect(await screen.findByText("Enter the make and model.")).toBeTruthy();
    expect(fake.calls("POST", /equipment$/)).toHaveLength(0);
    await fireEvent.press(screen.getByTestId("hr-equipment-kind"));
    await fireEvent.press(await screen.findByTestId("hr-equipment-kind-picker-option-phone"));
    await fireEvent.changeText(screen.getByTestId("hr-equipment-model"), "Pixel 8");
    await fireEvent.changeText(screen.getByTestId("hr-equipment-serial"), "PX8-1");
    await fireEvent.press(screen.getByTestId("hr-equipment-save"));
    await waitFor(() => expect(fake.calls("POST", /employees\/e5\/equipment$/)).toHaveLength(1));
    expect(fake.calls("POST", /employees\/e5\/equipment$/)[0]?.body).toMatchObject({
      kind: "phone",
      make_model: "Pixel 8",
      serial_or_tag: "PX8-1",
      condition: "new",
    });
  });

  it("marks an item returned", async () => {
    fake.equipment = [{ ...LAPTOP }];
    await openTab();
    await fireEvent.press(await screen.findByTestId("hr-equipment-return-q1"));
    await fireEvent.changeText(await screen.findByTestId("hr-return-note"), "Scratched lid");
    await fireEvent.press(screen.getByTestId("hr-return-save"));
    await waitFor(() =>
      expect(fake.calls("PATCH", /employees\/e5\/equipment\/q1$/)).toHaveLength(1),
    );
    expect(fake.calls("PATCH", /equipment\/q1$/)[0]?.body).toMatchObject({
      return_note: "Scratched lid",
    });
  });

  it("is read only without hr.equipment.manage", async () => {
    asUser({ "people.employee.view": all, "hr.equipment.view": all });
    fake.equipment = [LAPTOP];
    await openTab();
    await screen.findByText("Dell Latitude 5440");
    expect(screen.queryByTestId("hr-add-equipment")).toBeNull();
    expect(screen.queryByTestId("hr-equipment-return-q1")).toBeNull();
  });
});

describe("tasks that finish by evidence", () => {
  const task = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
    id,
    checklist_id: "c1",
    title,
    description: "",
    assignee_rule: "hr",
    assignee: null,
    due_on: null,
    overdue: false,
    done_at: null,
    done_by: null,
    note: "",
    kind: "manual",
    evidence: null,
    ...extra,
  });
  const arrange = (tasks: unknown[]) => {
    asUser({
      "people.employee.view": all,
      "hr.onboarding.view": all,
      "hr.onboarding.manage": all,
      "hr.equipment.manage": all,
      "hr.document.manage": all,
      "hr.profile.update": all,
      "accounts.user.view": all,
    });
    fake.checklists = [
      {
        id: "c1",
        employee: { id: "e5" },
        template_name: "New employee",
        status: "in_progress",
        started_on: "2026-12-01",
        progress: { done: 0, total: tasks.length },
        tasks,
      },
    ];
  };
  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-onboarding"));
  };

  it("offers to record the laptop and shows the serial once it is done", async () => {
    arrange([
      task("a1", "Prepare a laptop", { kind: "equipment", equipment_kind: "laptop" }),
      task("a2", "Prepare a phone", {
        kind: "equipment",
        equipment_kind: "phone",
        done_at: "2026-12-02T08:00:00Z",
        evidence: { equipment: LAPTOP },
      }),
    ]);
    await open();
    expect(await screen.findByText("Done by itself when a laptop is recorded")).toBeTruthy();
    expect(screen.getByText("Dell Latitude 5440 · DL5440-ZJ-0091")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-task-record-a1"));
    await fireEvent.changeText(await screen.findByTestId("hr-equipment-model"), "Dell Latitude");
    await fireEvent.changeText(screen.getByTestId("hr-equipment-serial"), "DL-1");
    await fireEvent.press(screen.getByTestId("hr-equipment-save"));
    await waitFor(() => expect(fake.calls("POST", /employees\/e5\/equipment$/)).toHaveLength(1));
    expect(fake.calls("POST", /equipment$/)[0]?.body).toMatchObject({ kind: "laptop" });
  });

  it("closes an equipment task as not needed with a reason, and takes it back", async () => {
    arrange([
      task("n1", "Prepare a laptop", { kind: "equipment", equipment_kind: "laptop" }),
      task("n2", "Create the sign-in account", {
        kind: "account",
        done_at: "2026-12-02T08:00:00Z",
        done_by: { id: "u1", display_name: "Hana HR" },
        not_needed: {
          at: "2026-12-02T08:00:00Z",
          by: { id: "u1", display_name: "Hana HR" },
          reason: "Works from a kiosk",
        },
      }),
    ]);
    await open();
    expect(await screen.findByText(/Reason: Works from a kiosk/)).toBeTruthy();
    expect(screen.queryByTestId("hr-task-notneeded-n2")).toBeNull();
    await fireEvent.press(screen.getByTestId("hr-task-notneeded-n1"));
    // the reason is required: the sheet refuses to send without it
    await fireEvent.press(await screen.findByTestId("hr-notneeded-save"));
    expect(await screen.findByText("Say why it is not needed.")).toBeTruthy();
    expect(fake.calls("PATCH", /onboarding\/tasks\/n1$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("hr-notneeded-reason"), "Uses own device");
    await fireEvent.press(screen.getByTestId("hr-notneeded-save"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/tasks\/n1$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /onboarding\/tasks\/n1$/)[0]?.body).toEqual({
      not_needed: true,
      reason: "Uses own device",
    });
    await fireEvent.press(screen.getByTestId("hr-task-neededagain-n2"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/tasks\/n2$/)).toHaveLength(1));
    expect(fake.calls("PATCH", /onboarding\/tasks\/n2$/)[0]?.body).toEqual({
      not_needed: false,
    });
  });

  it("links an account task to the Access tab and shows the e-mail when done", async () => {
    arrange([
      task("b1", "Create the sign-in account", { kind: "account" }),
      task("b2", "Account made", {
        kind: "account",
        done_at: "2026-12-02T08:00:00Z",
        evidence: { account_email: "asha@zoje.test" },
      }),
    ]);
    await open();
    expect(await screen.findByText("Account: asha@zoje.test")).toBeTruthy();
    expect(screen.getByTestId("hr-task-access-b1")).toBeTruthy();
    expect(screen.queryByTestId("hr-task-access-b2")).toBeNull();
  });

  it("requests the document from the employee, and uploads it", async () => {
    arrange([
      task("c1", "Collect the signed contract", {
        kind: "document",
        document_type: { id: "dt1", name: "Certificate" },
      }),
    ]);
    await open();
    expect(await screen.findByText("Done by itself when Certificate is uploaded")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-task-request-c1"));
    await waitFor(() => expect(fake.calls("POST", /employees\/e5\/requests$/)).toHaveLength(1));
    expect(fake.calls("POST", /requests$/)[0]?.body).toEqual({ document_types: ["dt1"] });
    await fireEvent.press(screen.getByTestId("hr-task-upload-c1"));
    expect(await screen.findByTestId("hr-document-sheet")).toBeTruthy();
    expect(await screen.findByText("Certificate")).toBeTruthy();
  });

  it("shows the note of a finished plain task and has no tick for an automatic one", async () => {
    arrange([
      task("d1", "Welcome", {
        done_at: "2026-12-02T08:00:00Z",
        done_by: { id: "u2", display_name: "Hana HR" },
        note: "Met the team",
      }),
      task("d2", "Prepare a laptop", { kind: "equipment" }),
    ]);
    await open();
    expect(await screen.findByText(/Note: Met the team/)).toBeTruthy();
    expect(screen.getByTestId("hr-task-d2").props.accessibilityRole).not.toBe("checkbox");
  });

  it("chooses what finishes a task in a template", async () => {
    asUser({ "hr.field.manage": all, "hr.onboarding.view": all });
    await app();
    await go("/hr/template/new");
    await fireEvent.changeText(await screen.findByTestId("hr-template-name"), "Sales");
    await fireEvent.changeText(screen.getByTestId("hr-task-title-1"), "Prepare a laptop");
    await fireEvent.press(screen.getByTestId("hr-task-kind-1"));
    await fireEvent.press(await screen.findByTestId("hr-task-kind-picker-option-equipment"));
    await fireEvent.press(screen.getByTestId("hr-task-equipkind-1"));
    await fireEvent.press(await screen.findByTestId("hr-task-equipkind-picker-option-laptop"));
    await fireEvent.press(screen.getByTestId("hr-add-task"));
    await fireEvent.changeText(screen.getByTestId("hr-task-title-2"), "Collect the contract");
    await fireEvent.press(screen.getByTestId("hr-task-kind-2"));
    await fireEvent.press(await screen.findByTestId("hr-task-kind-picker-option-document"));
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    expect(await screen.findByText("Choose the document type.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-task-doctype-2"));
    await fireEvent.press(await screen.findByTestId("hr-task-doctype-picker-option-dt1"));
    await fireEvent.press(screen.getByTestId("hr-template-save"));
    await waitFor(() => expect(fake.calls("POST", /onboarding\/templates$/)).toHaveLength(1));
    const sent = fake.calls("POST", /onboarding\/templates$/)[0]?.body as {
      tasks: Record<string, unknown>[];
    };
    expect(sent.tasks[0]).toMatchObject({ kind: "equipment", equipment_kind: "laptop" });
    expect(sent.tasks[1]).toMatchObject({ kind: "document", document_type_id: "dt1" });
  });
});

// --- Me tab ----------------------------------------------------------------------------------

describe("Me tab self-service", () => {
  beforeEach(() => {
    asUser({});
    fake.fields = [
      hrField("nationality", "Nationality", "country", { employee_can_edit: true, order: 10 }),
      hrField("national_id", "National ID", "text", { private: true, order: 20 }),
    ];
    fake.values.e1 = { nationality: "BD", national_id: "9988" };
    fake.documents = [
      {
        id: "d9",
        employee: { id: "e1" },
        document_type: { id: "dt2", name: "Contract", private: true },
        title: "My contract",
        issued_on: null,
        expires_on: null,
        expired: false,
        file: { id: "hf9", name: "mine.pdf", size: 100 },
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    fake.events = [
      {
        id: "ev1",
        kind: "joined",
        effective_date: "2026-01-01",
        details: { job_title: "Analyst" },
        created_by: null,
        created_at: "2026-01-01T00:00:00Z",
      },
    ];
    fake.myTasks = [
      {
        id: "mt1",
        checklist_id: "c1",
        employee: { id: "e1", full_name: "Ana Silva" },
        title: "Sign the policy",
        description: "",
        assignee_rule: "employee",
        assignee: null,
        due_on: null,
        overdue: false,
        done_at: null,
        done_by: null,
        note: "",
      },
    ];
  });

  const openMine = async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-my-hr"));
    await screen.findByTestId("my-hr");
  };

  it("needs no HR permission and shows the own record, private fields included", async () => {
    await openMine();
    expect(await screen.findByTestId("hr-value-national_id")).toHaveTextContent(/9988/);
    expect(screen.getByText("Private")).toBeTruthy();
  });

  it("is not offered when the HR module is off", async () => {
    asUser({}, [{ key: "people", features: ["people.directory"] }] as never);
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("me");
    expect(screen.queryByTestId("section-hr")).toBeNull();
  });

  it("offers only My onboarding tasks to an account that is not linked to an employee", async () => {
    server.me = meBody({ modules: HR_MODULES, permissions: {} });
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await screen.findByTestId("me");
    expect(screen.queryByTestId("open-my-hr")).toBeNull(); // no record to open
    expect(screen.getByTestId("open-my-tasks")).toBeTruthy(); // but tasks may be assigned
  });

  it("lets the employee change their own personal email and phone", async () => {
    await openMine();
    expect(await screen.findByText("ana@home.test")).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("own-contact-edit"));
    await fireEvent.changeText(screen.getByTestId("own-contact-email"), "bad");
    await fireEvent.press(screen.getByTestId("own-contact-save"));
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("own-contact-email"), "ana@new.test");
    await fireEvent.press(screen.getByTestId("own-contact-save"));
    await waitFor(() => expect(fake.calls("PATCH", /me\/contact$/)).toHaveLength(2));
    expect(fake.calls("PATCH", /me\/contact$/)[1]?.body).toEqual({
      personal_email: "ana@new.test",
      personal_phone: "",
    });
    expect(await screen.findByText("Details saved.")).toBeTruthy();
  });

  it("edits only the fields the employee may change", async () => {
    await openMine();
    await fireEvent.press(await screen.findByTestId("hr-edit-personal"));
    expect(screen.getByTestId("hr-field-nationality")).toBeTruthy();
    // The private National ID is not editable by the employee: it stays a read row.
    expect(screen.queryByTestId("hr-field-national_id")).toBeNull();
    expect(screen.getByTestId("hr-value-national_id")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-field-nationality"));
    await fireEvent.press(await screen.findByTestId("hr-field-nationality-picker-option-IN"));
    await fireEvent.press(screen.getByTestId("hr-save-personal"));
    await waitFor(() => expect(fake.calls("PUT", /hr\/me\/values$/)).toHaveLength(1));
    expect(fake.calls("PUT", /hr\/me\/values$/)[0]?.body).toEqual({
      values: { nationality: "IN" },
    });
  });

  it("shows own documents without add or remove, and the history", async () => {
    await openMine();
    await fireEvent.press(await screen.findByTestId("hr-tab-documents"));
    expect(await screen.findByText("My contract")).toBeTruthy();
    expect(screen.queryByTestId("hr-add-document")).toBeNull();
    expect(screen.queryByTestId("hr-document-remove-d9")).toBeNull();
    await fireEvent.press(screen.getByTestId("hr-tab-history"));
    expect(await screen.findByText("Joined: Analyst")).toBeTruthy();
    expect(screen.queryByTestId("hr-add-note")).toBeNull();
  });

  it("lists my onboarding tasks and ticks one off from the shortcut on Me", async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-my-tasks"));
    expect(await screen.findByText("Sign the policy")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-task-mt1"));
    await fireEvent.changeText(await screen.findByTestId("hr-done-note"), "Signed");
    await fireEvent.press(screen.getByTestId("hr-done-save"));
    await waitFor(() => expect(fake.calls("PATCH", /onboarding\/tasks\/mt1$/)).toHaveLength(1));
    expect(await screen.findByText("Task updated.")).toBeTruthy();
    // Finished tasks disappear until asked for.
    await waitFor(() => expect(screen.queryByTestId("hr-task-mt1")).toBeNull());
    await fireEvent(screen.getByTestId("hr-show-done"), "valueChange", true);
    expect(await screen.findByTestId("hr-task-mt1")).toBeTruthy();
  });
});

// --- requests for fields and documents, and the computed completion ------------------------------

const GAPS = {
  complete: false,
  missing: [
    { kind: "field", key: "locker", label: "Locker number", who: "hr", requested: false },
    { kind: "document", key: "dt1", label: "Certificate", who: "hr", requested: false },
    { kind: "check", key: "salary", label: "Salary", who: "hr", requested: false },
  ],
  hidden: 0,
  filled: 1,
  total: 4,
  percent: 25,
};

const openRequest = () => ({
  id: "rq1",
  employee_id: "e1",
  status: "open",
  note: "For payroll",
  requested_by: { id: "u2", display_name: "Hana HR" },
  created_at: "2026-12-20T10:00:00Z",
  closed_at: null,
  items: [
    {
      id: "ri1",
      kind: "field",
      key: "locker",
      label: "Locker number",
      satisfied: false,
      satisfied_at: null,
      field: hrField("locker", "Locker number", "text", { editable: true }),
    },
    {
      id: "ri2",
      kind: "document",
      key: "dt1",
      label: "Certificate",
      satisfied: false,
      satisfied_at: null,
      document_type: { id: "dt1", name: "Certificate", private: false, requires_expiry: false },
    },
  ],
});

describe("HR requests: HR side", () => {
  beforeEach(() => {
    asUser({
      "people.employee.view": all,
      "hr.profile.view": all,
      "hr.profile.update": all,
      "hr.document.view": all,
    });
    fake.fields = [hrField("locker", "Locker number", "text", { order: 10 })];
    fake.completion = GAPS;
  });

  const openHr = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-hr"));
  };

  it("shows the percentage, the missing items and who fills each", async () => {
    await openHr();
    expect(await screen.findByTestId("hr-completion-percent")).toHaveTextContent("25% complete");
    expect(screen.getByText("3 items missing")).toBeTruthy();
    expect(screen.getByTestId("hr-gap-locker")).toHaveTextContent(/HR fills/);
    expect(screen.getByTestId("hr-gap-salary")).toHaveTextContent(/Salary/);
  });

  it("sends a request with the missing items ticked and a note", async () => {
    await openHr();
    await fireEvent.press(await screen.findByTestId("hr-request-open"));
    await screen.findByTestId("hr-request-sheet");
    await fireEvent.changeText(screen.getByTestId("hr-request-note"), "For payroll");
    await fireEvent.press(screen.getByTestId("hr-request-send"));
    await waitFor(() => expect(fake.calls("POST", /hr\/employees\/e5\/requests$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/employees\/e5\/requests$/)[0]?.body).toEqual({
      fields: ["locker"],
      document_types: ["dt1"],
      note: "For payroll",
    });
    expect(await screen.findByText("Request sent.")).toBeTruthy();
  });

  it("refuses an empty request before sending it", async () => {
    fake.completion = { ...GAPS, missing: [] };
    await openHr();
    await fireEvent.press(await screen.findByTestId("hr-request-open"));
    await screen.findByTestId("hr-request-sheet");
    await fireEvent.press(screen.getByTestId("hr-request-send"));
    expect(await screen.findByText("Choose at least one field or document.")).toBeTruthy();
    expect(fake.calls("POST", /hr\/employees\/e5\/requests$/)).toHaveLength(0);
  });

  it("lists open requests and cancels one", async () => {
    fake.requests = [{ ...openRequest(), employee_id: "e5" }];
    await openHr();
    expect(await screen.findByTestId("hr-open-requests")).toBeTruthy();
    expect(screen.getByTestId("hr-request-item-locker")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("hr-request-cancel-rq1"));
    await fireEvent.press(await screen.findByTestId("hr-request-cancel-dialog-confirm"));
    await waitFor(() =>
      expect(fake.calls("POST", /hr\/employees\/e5\/requests\/rq1\/cancel$/)).toHaveLength(1),
    );
  });

  it("offers no request button without hr.profile.update", async () => {
    asUser({ "people.employee.view": all, "hr.profile.view": all });
    await openHr();
    await screen.findByTestId("hr-completion");
    expect(screen.queryByTestId("hr-request-open")).toBeNull();
  });

  it("offers no request button for a person who cannot sign in, and says why", async () => {
    fake.canSignIn = false;
    await openHr();
    await screen.findByTestId("hr-completion");
    expect(await screen.findByTestId("hr-no-account")).toHaveTextContent(
      "This person cannot sign in, so HR fills in and uploads everything.",
    );
    expect(screen.queryByTestId("hr-request-open")).toBeNull();
    expect(screen.queryByTestId("hr-open-requests")).toBeNull();
  });
});

describe("HR requests: the employee's side", () => {
  beforeEach(() => {
    asUser({});
    fake.fields = [hrField("locker", "Locker number", "text", { order: 10 })];
    fake.requests = [openRequest()];
    fake.completion = { ...GAPS, missing: [], total: 2, percent: 50 };
  });

  const openRequests = async () => {
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-my-hr"));
    await screen.findByTestId("my-hr");
  };

  it("shows a banner and a Requests tab with the count", async () => {
    await openRequests();
    expect(await screen.findByTestId("requests-banner")).toHaveTextContent(
      /HR asked you to complete 2 items/,
    );
    await fireEvent.press(await screen.findByTestId("requests-banner-open"));
    expect(await screen.findByTestId("hr-requests")).toBeTruthy();
    expect(screen.getByTestId("hr-tab-requests")).toHaveTextContent("Requests (2)");
    expect(screen.getByText("For payroll")).toBeTruthy();
  });

  it("fills a requested field that is not editable otherwise", async () => {
    await openRequests();
    await fireEvent.press(await screen.findByTestId("hr-tab-requests"));
    await fireEvent.changeText(await screen.findByTestId("hr-field-locker"), "L-12");
    await fireEvent.press(screen.getByTestId("hr-requested-save-locker"));
    await waitFor(() => expect(fake.calls("PUT", /hr\/me\/values$/)).toHaveLength(1));
    expect(fake.calls("PUT", /hr\/me\/values$/)[0]?.body).toEqual({ values: { locker: "L-12" } });
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("uploads a requested document with the request purpose", async () => {
    await openRequests();
    await fireEvent.press(await screen.findByTestId("hr-tab-requests"));
    await fireEvent.press(await screen.findByTestId("hr-upload-dt1"));
    await fireEvent.press(await screen.findByTestId("hr-upload-save"));
    expect(await screen.findByText("Choose the file to upload.")).toBeTruthy();
    pick.mockResolvedValue({
      canceled: false,
      assets: [
        {
          name: "scan.pdf",
          uri: "file:///cache/scan.pdf",
          size: 2048,
          mimeType: "application/pdf",
        },
      ],
    });
    await fireEvent.press(screen.getByTestId("hr-upload-file-choose"));
    await screen.findByTestId("hr-upload-file-name");
    await fireEvent.press(screen.getByTestId("hr-upload-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/me\/documents$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/me\/documents$/)[0]?.body).toMatchObject({
      document_type_id: "dt1",
      file_id: expect.any(String),
    });
    expect(await screen.findByText("Document uploaded.")).toBeTruthy();
  });

  it("says the profile is complete when nothing is open", async () => {
    fake.requests = [];
    fake.completion = { ...GAPS, complete: true, missing: [], total: 2, filled: 2, percent: 100 };
    await openRequests();
    expect(await screen.findByTestId("requests-banner")).toHaveTextContent(
      "Your profile is complete",
    );
  });

  it("adds 'Complete your profile (N)' to the Home to-dos", async () => {
    await app();
    expect(await screen.findByTestId("todo-profile")).toHaveTextContent(
      /Complete your profile \(2\)/,
    );
  });

  it("shows a profile task without a tick box and says it is automatic", async () => {
    fake.myTasks = [
      {
        id: "pt1",
        checklist_id: "c1",
        employee: { id: "e1", full_name: "Ana Silva" },
        title: "Complete your profile",
        description: "",
        assignee_rule: "employee",
        kind: "profile",
        assignee: null,
        due_on: null,
        overdue: false,
        done_at: null,
        done_by: null,
        note: "",
      },
    ];
    await app();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("open-my-tasks"));
    expect(await screen.findByTestId("hr-task-pt1")).toHaveTextContent(
      /Done automatically when the profile is complete/,
    );
  });
});

// --- notes about an employee -------------------------------------------------------------------

describe("notes about an employee", () => {
  const note = {
    id: "nt1",
    body: "Handled the customer visit well.",
    author: { id: "u2", display_name: "Rina Manager", job_title: "Service Manager" },
    created_at: "2026-12-20T09:30:00Z",
  };
  const open = async () => {
    await app();
    await go("/employee/e5");
    await fireEvent.press(await screen.findByTestId("tab-notes"));
  };
  beforeEach(() => {
    asUser({ "people.employee.view": all });
  });

  it("lists the notes with author, job title and date", async () => {
    fake.noteRights = { can_read: true, can_add: true };
    fake.notes = [note];
    await open();
    const row = await screen.findByTestId("hr-note-nt1");
    expect(row).toHaveTextContent(/Handled the customer visit well\./);
    expect(row).toHaveTextContent(/Rina Manager · Service Manager · 20 Dec 2026/);
  });

  it("adds a note and needs text for it", async () => {
    fake.noteRights = { can_read: true, can_add: true };
    await open();
    await fireEvent.press(await screen.findByTestId("hr-notes-save"));
    expect(await screen.findByText("Write a note first.")).toBeTruthy();
    expect(fake.calls("POST", /hr\/employees\/e5\/notes$/)).toHaveLength(0);
    await fireEvent.changeText(screen.getByTestId("hr-notes-text"), "  Needs a laptop.  ");
    await fireEvent.press(screen.getByTestId("hr-notes-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/employees\/e5\/notes$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/employees\/e5\/notes$/)[0]?.body).toEqual({
      body: "Needs a laptop.",
      visibility: "shared",
    });
    expect(await screen.findByText("Note added")).toBeTruthy();
  });

  it("can keep a note for the writer only and labels private notes", async () => {
    fake.noteRights = { can_read: true, can_add: true };
    fake.notes = [{ ...note, id: "nt2", visibility: "private" }, note];
    await open();
    expect(await screen.findByTestId("hr-note-nt2")).toHaveTextContent(/^.*Only me · Rina/s);
    expect(screen.getByTestId("hr-note-nt1")).not.toHaveTextContent(/Only me/);
    await fireEvent.changeText(screen.getByTestId("hr-notes-text"), "Mine");
    await fireEvent.press(screen.getByTestId("hr-notes-private"));
    await fireEvent.press(screen.getByTestId("hr-notes-save"));
    await waitFor(() => expect(fake.calls("POST", /hr\/employees\/e5\/notes$/)).toHaveLength(1));
    expect(fake.calls("POST", /hr\/employees\/e5\/notes$/)[0]?.body).toEqual({
      body: "Mine",
      visibility: "private",
    });
  });

  it("shows a plain empty state", async () => {
    fake.noteRights = { can_read: true, can_add: true };
    await open();
    expect(await screen.findByTestId("hr-notes-empty")).toBeTruthy();
  });

  it("has no Notes tab without the right", async () => {
    await app();
    await go("/employee/e5");
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("tab-notes")).toBeNull();
  });

  it("has no Notes tab on your own profile", async () => {
    fake.noteRights = { can_read: true, can_add: true };
    server.employeeDetails.e1 = { ...EMPLOYEE_DETAIL, id: "e1", full_name: "Ana Silva" };
    await app();
    await go("/employee/e1");
    await screen.findByTestId("employee-detail");
    expect(screen.queryByTestId("tab-notes")).toBeNull();
    expect(fake.calls("GET", /hr\/employees\/e1\/notes/)).toHaveLength(0);
  });
});
