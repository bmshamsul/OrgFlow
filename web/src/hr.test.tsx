/** HR records (P2-B): field renderer, field settings, add employee, profile, documents, history,
 * onboarding and "My HR record", with the API mocked. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { MyHr, MyHrRoute } from "./pages/MyHr";
import { ToastProvider } from "./components/Toast";
import type { Me } from "@orgflow/api-client";
import { beforeEach, describe, expect, it } from "vitest";

import { DynamicField } from "./components/DynamicField";
import type { DraftValue, HrFieldDef } from "./hrData";
import { SessionProvider } from "./session";
import { isoDate } from "./leaveData";
import {
  ADMIN,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  findNav,
  reaching,
} from "./test-utils";

startMockServer();

// --- fixtures -------------------------------------------------------------------------------------

const SECTION = { id: "s1", key: "personal", name: "Personal", order: 0, is_active: true };
const EMPLOYMENT = { id: "s2", key: "employment", name: "Employment", order: 1, is_active: true };
const BLOOD = [
  { value: "a_pos", label: "A+", retired: false },
  { value: "b_pos", label: "B+", retired: false },
];

const field = (over: Partial<HrFieldDef> = {}): HrFieldDef => ({
  id: "f1",
  key: "blood_group",
  label: "Blood group",
  help_text: "",
  section_id: "s1",
  field_type: "single_choice",
  options: BLOOD,
  validation: {},
  required: true,
  on_onboarding: true,
  private: false,
  employee_can_edit: true,
  is_active: true,
  is_system: false,
  order: 0,
  editable: true,
  ...over,
});

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ value: `o${i}`, label: `Option ${i}`, retired: false }));

const HR_FEATURES = ["hr.profiles", "hr.documents", "hr.history", "hr.onboarding"];
const ALL = ["organization"];
const hrMe = (permissions: string[], over: Partial<Me> = {}): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ALL])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "hr", features: HR_FEATURES },
  ],
  ...over,
});

const employee = (over: Record<string, unknown> = {}) => ({
  id: "e1",
  employee_code: "E100",
  first_name: "Asha",
  last_name: "Rahman",
  full_name: "Asha Rahman",
  job_title: "Engineer",
  work_email: "",
  work_phone: "",
  department: null,
  branch: null,
  manager: null,
  dotted_line_manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
  ...over,
});

const item = (f: HrFieldDef, value: unknown = null, extra: Record<string, unknown> = {}) => ({
  ...f,
  editable: f.editable ?? true,
  value,
  ...extra,
});

function profile(
  sections: { section: typeof SECTION; fields: ReturnType<typeof item>[] }[],
  missing: string[] = [],
) {
  return {
    employee: { id: "e1", employee_code: "E100", full_name: "Asha Rahman" },
    sections: sections.map(({ section, fields }) => ({
      id: section.id,
      key: section.key,
      name: section.name,
      fields,
    })),
    completeness: {
      required: missing.length,
      filled: 0,
      missing,
      complete: missing.length === 0,
    },
    can_edit: true,
  };
}

const failure = (field: string, message: string, code = "INVALID") =>
  HttpResponse.json(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: "Check the form.",
        details: [{ field, code, message }],
        request_id: "r",
      },
    },
    { status: 400 },
  );

function inProviders(node: React.ReactNode, me: Me = ADMIN) {
  server.use(meHandler(me), csrf);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

function Harness({ f, start = null }: { f: HrFieldDef; start?: DraftValue }) {
  const [value, setValue] = useState<DraftValue>(start);
  return (
    <>
      <DynamicField field={f} value={value} onChange={setValue} />
      <output data-testid="value">{JSON.stringify(value)}</output>
    </>
  );
}
/** Accessible names that end in a visually hidden text join without a space in jsdom
 * ("Edit" + " Gender" is "EditGender"); a screen reader and a browser read it with the space. */
const named = (text: string) => new RegExp(`^${text.replace(/\s+/g, "\\s*")}$`);
const shown = () => screen.getByTestId("value").textContent;

// --- the renderer ---------------------------------------------------------------------------------

/** The HR record page itself (a linked account reaches it inside My profile; /my-hr redirects). */
function renderMyHr(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <Routes>
              <Route path="/my-hr" element={<MyHr />} />
              <Route path="/employees/:id" element={<p>Own profile</p>} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe("DynamicField", () => {
  it.each([
    ["text", "Name", "Asha", "Asha"],
    ["email", "Mail", "a@example.invalid", "a@example.invalid"],
    ["url", "Site", "https://example.invalid", "https://example.invalid"],
    ["date", "Day", "2026-03-04", "2026-03-04"],
    ["number", "Count", "12", "12"],
    ["decimal", "Ratio", "1.5", "1.5"],
  ])("edits a %s field as text-like input", (type, label, typed, sent) => {
    inProviders(<Harness f={field({ field_type: type, label, options: [] })} />);
    fireEvent.change(screen.getByLabelText(label), { target: { value: typed } });
    expect(shown()).toBe(JSON.stringify(sent));
  });

  it("edits a long text in a text area and shows the help text", () => {
    inProviders(
      <Harness
        f={field({ field_type: "long_text", label: "Address", help_text: "Street and city" })}
      />,
    );
    const box = screen.getByLabelText("Address");
    expect(box.tagName).toBe("TEXTAREA");
    expect(screen.getByText("Street and city")).toBeTruthy();
    fireEvent.change(box, { target: { value: "1 Main St" } });
    expect(shown()).toBe('"1 Main St"');
  });

  it("answers yes or no with radios and clears an optional answer", () => {
    inProviders(<Harness f={field({ field_type: "yes_no", label: "Has car", required: false })} />);
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(shown()).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "No" }));
    expect(shown()).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: named("Clear Has car") }));
    expect(shown()).toBe("null");
  });

  it("shows up to seven choices as radios", () => {
    inProviders(<Harness f={field({ options: many(7), label: "Pick" })} />);
    expect(screen.getAllByRole("radio")).toHaveLength(7);
    fireEvent.click(screen.getByRole("radio", { name: "Option 3" }));
    expect(shown()).toBe('"o3"');
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("shows more than seven choices as a searchable list", () => {
    inProviders(<Harness f={field({ options: many(9), label: "Pick" })} />);
    const box = screen.getByRole("combobox", { name: "Pick" });
    fireEvent.click(box);
    fireEvent.change(box, { target: { value: "Option 8" } });
    fireEvent.click(screen.getByRole("option", { name: "Option 8" }));
    expect(shown()).toBe('"o8"');
  });

  it("keeps a retired choice offered only to the person who already has it", () => {
    const f = field({
      options: [...BLOOD, { value: "o_neg", label: "O-", retired: true }],
    });
    inProviders(<Harness f={f} start="o_neg" />);
    expect(screen.getByRole("radio", { name: "O-" })).toHaveProperty("checked", true);
  });

  it("hides a retired choice from everyone else", () => {
    const f = field({ options: [...BLOOD, { value: "o_neg", label: "O-", retired: true }] });
    inProviders(<Harness f={f} />);
    expect(screen.queryByRole("radio", { name: "O-" })).toBeNull();
  });

  it("picks several choices from a checkbox list", () => {
    inProviders(
      <Harness
        f={field({ field_type: "multi_choice", label: "Languages", options: many(3) })}
        start={[]}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Option 0" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Option 2" }));
    expect(shown()).toBe('["o0","o2"]');
    fireEvent.click(screen.getByRole("checkbox", { name: "Option 0" }));
    expect(shown()).toBe('["o2"]');
  });

  it("adds a search box to a long checkbox list", () => {
    inProviders(
      <Harness
        f={field({ field_type: "multi_choice", label: "Skills", options: many(9) })}
        start={[]}
      />,
    );
    expect(screen.getAllByRole("checkbox")).toHaveLength(9);
    fireEvent.change(screen.getByRole("searchbox", { name: /Search choices/ }), {
      target: { value: "Option 7" },
    });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("chooses a country from the reference data", async () => {
    inProviders(
      <Harness f={field({ field_type: "country", label: "Nationality", options: [] })} />,
    );
    const box = screen.getByRole("combobox", { name: "Nationality" });
    fireEvent.click(box);
    fireEvent.click(await screen.findByRole("option", { name: "India" }));
    expect(shown()).toBe('"IN"');
  });

  it("enters a phone number with a country code as E.164", async () => {
    inProviders(
      <Harness f={field({ field_type: "phone", label: "Emergency phone", options: [] })} />,
      hrMe([], { permissions: { "organization.profile.view": ALL } }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Country code for Emergency phone" }),
      ).toHaveProperty("value", "+880"),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Emergency phone" }), {
      target: { value: "01712 345678" },
    });
    expect(shown()).toBe('"+8801712345678"');
  });

  it("uploads a file through the files service and holds the stored file", async () => {
    let purpose = "";
    server.use(
      http.post("*/api/v1/files", async ({ request }) => {
        purpose = request.headers.get("content-type") ?? "";
        return HttpResponse.json(
          {
            id: "file1",
            name: "id.pdf",
            content_type: "application/pdf",
            size: 2048,
            purpose: "hr.field_file",
          },
          { status: 201 },
        );
      }),
    );
    inProviders(<Harness f={field({ field_type: "file", label: "ID scan", options: [] })} />);
    const input = screen.getByLabelText("ID scan") as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(["x"], "id.pdf", { type: "application/pdf" })] },
    });
    await waitFor(() => expect(shown()).toContain("file1"));
    expect(purpose).toContain("multipart/form-data");
    expect(screen.getAllByText("id.pdf").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Remove file/ }));
    expect(shown()).toBe("null");
  });

  it("shows the message of a field", () => {
    const Wrapper = () => (
      <DynamicField
        field={field({ field_type: "text", label: "Code", options: [] })}
        value=""
        onChange={() => undefined}
        error="Too long"
      />
    );
    inProviders(<Wrapper />);
    expect(screen.getByText("Too long")).toBeTruthy();
    expect(screen.getByLabelText("Code").getAttribute("aria-invalid")).toBe("true");
  });
});

// --- navigation and settings ----------------------------------------------------------------------

const TYPES = [
  { type: "text", label: "Short text", has_options: false, limits: ["min_length", "max_length"] },
  { type: "date", label: "Date", has_options: false, limits: [] },
  { type: "single_choice", label: "One choice", has_options: true, limits: [] },
  { type: "multi_choice", label: "Several choices", has_options: true, limits: [] },
];

function settingsHandlers(fields: HrFieldDef[], sections = [SECTION, EMPLOYMENT]) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  server.use(
    csrf,
    http.get("*/api/v1/hr/fields/types", () => HttpResponse.json(TYPES)),
    http.get("*/api/v1/hr/fields", () => HttpResponse.json({ sections, fields })),
    http.post("*/api/v1/hr/fields/reorder", async ({ request }) => {
      calls.push({ method: "POST", path: "fields/reorder", body: await request.json() });
      return HttpResponse.json([]);
    }),
    http.post("*/api/v1/hr/sections/reorder", async ({ request }) => {
      calls.push({ method: "POST", path: "sections/reorder", body: await request.json() });
      return HttpResponse.json([]);
    }),
    http.post("*/api/v1/hr/fields", async ({ request }) => {
      calls.push({ method: "POST", path: "fields", body: await request.json() });
      return HttpResponse.json(field({ id: "f9" }), { status: 201 });
    }),
    http.patch("*/api/v1/hr/fields/:id", async ({ request, params }) => {
      calls.push({
        method: "PATCH",
        path: `fields/${String(params.id)}`,
        body: await request.json(),
      });
      return HttpResponse.json(field());
    }),
    http.post("*/api/v1/hr/sections", async ({ request }) => {
      calls.push({ method: "POST", path: "sections", body: await request.json() });
      return HttpResponse.json({ ...SECTION, id: "s9", name: "Health" }, { status: 201 });
    }),
  );
  return calls;
}

describe("navigation", () => {
  it("offers HR settings; a linked person reaches their HR record through My profile, not the menu", async () => {
    server.use(
      meHandler(reaching(hrMe(["hr.field.manage"]))),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "HR settings" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "My HR record" })).toBeNull();
  });

  it("shows neither when the HR module is off", async () => {
    const me = hrMe(["hr.field.manage"]);
    me.modules = me.modules.filter((m) => m.key !== "hr");
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "HR settings" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "My HR record" })).toBeNull();
  });

  it("hides HR settings from someone without hr.field.manage and answers a direct URL with not found", async () => {
    server.use(
      meHandler(hrMe(["hr.profile.view"])),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/settings/hr");
    expect(
      await screen.findByRole("heading", { name: /not found|no access|nothing here/i }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("navigation", { name: "Main navigation" })).queryByRole("link", {
        name: "HR settings",
      }),
    ).toBeNull();
  });
});

describe("HR field settings", () => {
  const admin = hrMe(["hr.field.manage"]);

  it("lists sections and fields with their switches and marks built-in fields", async () => {
    settingsHandlers([
      field({
        id: "f1",
        label: "Date of birth",
        key: "date_of_birth",
        field_type: "date",
        options: [],
        is_system: true,
        private: true,
        required: false,
      }),
      field({ id: "f2", label: "Blood group", required: true }),
    ]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    const list = await screen.findByRole("list", { name: "Personal" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0] as HTMLElement).getByText("Built in")).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText("Private")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("Required")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("Onboarding")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("One choice")).toBeTruthy();
  });

  it("reorders a field with the up and down buttons", async () => {
    const calls = settingsHandlers([
      field({ id: "f1", label: "First", key: "first", order: 0 }),
      field({ id: "f2", label: "Second", key: "second", order: 1 }),
    ]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: "Move Second up" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "fields/reorder",
      body: { section_id: "s1", ids: ["f2", "f1"] },
    });
    expect(screen.getByRole("button", { name: "Move First up" })).toHaveProperty("disabled", true);
  });

  it("reorders sections", async () => {
    const calls = settingsHandlers([field()]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: "Move Employment up" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ ids: ["s2", "s1"] });
  });

  it("adds a section", async () => {
    const calls = settingsHandlers([field()]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: "Add section" }));
    const dialog = await screen.findByRole("dialog", { name: "Add section" });
    fireEvent.change(within(dialog).getByLabelText("Section name"), {
      target: { value: "Health" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ method: "POST", path: "sections", body: { name: "Health" } });
  });

  it("creates a required single-choice onboarding field with choices and a live preview", async () => {
    const calls = settingsHandlers([]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: "Add field to Personal" }));
    const dialog = await screen.findByRole("dialog", { name: "Add field" });
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Blood group" } });
    fireEvent.change(within(dialog).getByLabelText("Field type"), {
      target: { value: "single_choice" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add choice" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add choice" }));
    fireEvent.change(within(dialog).getByLabelText("Choice 1"), { target: { value: "A+" } });
    fireEvent.change(within(dialog).getByLabelText("Choice 2"), { target: { value: "B+" } });
    // The preview shows the field as people will fill it in.
    const preview = within(dialog).getByRole("region", { name: "Preview" });
    expect(within(preview).getByRole("radio", { name: "A+" })).toBeTruthy();
    expect(within(preview).getByRole("radio", { name: "B+" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("switch", { name: "Required" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Show when adding an employee" }));
    fireEvent.click(
      within(dialog).getByRole("switch", { name: "The employee can change this at any time" }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({
      label: "Blood group",
      field_type: "single_choice",
      section_id: "s1",
      required: true,
      on_onboarding: true,
      private: false,
      employee_can_edit: true,
      options: [
        { value: "a", label: "A+", retired: false },
        { value: "b", label: "B+", retired: false },
      ],
    });
  });

  it("asks for at least one choice before saving a choice field", async () => {
    const calls = settingsHandlers([]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: "Add field to Personal" }));
    const dialog = await screen.findByRole("dialog", { name: "Add field" });
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Pet" } });
    fireEvent.change(within(dialog).getByLabelText("Field type"), {
      target: { value: "single_choice" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Give at least one choice.")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("locks the type of a built-in field and retires a choice instead of removing it", async () => {
    const calls = settingsHandlers([
      field({ id: "f5", key: "gender", label: "Gender", is_system: true, required: false }),
    ]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Gender") }));
    const dialog = await screen.findByRole("dialog", { name: "Edit field" });
    expect(within(dialog).getByLabelText("Field type")).toHaveProperty("disabled", true);
    expect(within(dialog).getByLabelText("Key")).toHaveProperty("value", "gender");
    expect(within(dialog).getAllByText("Built in").length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Retire B+" }));
    expect(within(dialog).getByRole("button", { name: "Restore B+" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0]?.body as Record<string, unknown>;
    expect(body.field_type).toBeUndefined();
    expect(body.options).toEqual([
      { value: "a_pos", label: "A+", retired: false },
      { value: "b_pos", label: "B+", retired: true },
    ]);
  });

  it("deactivates a field from its edit dialog", async () => {
    const calls = settingsHandlers([field({ required: false })]);
    server.use(meHandler(admin));
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Blood group") }));
    const dialog = await screen.findByRole("dialog", { name: "Edit field" });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Active" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({ is_active: false });
  });

  it("shows the server's message when a type cannot change", async () => {
    settingsHandlers([field({ required: false })]);
    server.use(
      meHandler(admin),
      http.patch("*/api/v1/hr/fields/:id", () =>
        failure("field_type", "The type cannot change once values exist.", "IN_USE"),
      ),
    );
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Blood group") }));
    const dialog = await screen.findByRole("dialog", { name: "Edit field" });
    fireEvent.change(within(dialog).getByLabelText("Field type"), { target: { value: "date" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("The type cannot change once values exist."),
    ).toBeTruthy();
  });
});

describe("document types and onboarding templates", () => {
  const admin = hrMe(["hr.field.manage", "hr.onboarding.view"]);
  const openTab = async (name: string) => {
    renderApp("/settings/hr");
    fireEvent.click(await screen.findByRole("tab", { name }));
  };

  it("adds a private document type that needs an expiry date", async () => {
    const calls: unknown[] = [];
    settingsHandlers([]);
    server.use(
      meHandler(admin),
      http.get("*/api/v1/hr/document-types", () =>
        HttpResponse.json([
          {
            id: "t1",
            name: "Certificate",
            private: false,
            requires_expiry: false,
            is_active: true,
          },
        ]),
      ),
      http.post("*/api/v1/hr/document-types", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json({ id: "t2" }, { status: 201 });
      }),
    );
    await openTab("Document types");
    expect(await screen.findByRole("cell", { name: "Certificate" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add document type" }));
    const dialog = await screen.findByRole("dialog", { name: "Add document type" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Contract" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Private" }));
    fireEvent.click(within(dialog).getByRole("switch", { name: "Needs an expiry date" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      name: "Contract",
      private: true,
      requires_expiry: true,
      required: false,
    });
  });

  it("marks a document type as required of every employee", async () => {
    const calls: unknown[] = [];
    settingsHandlers([]);
    server.use(
      meHandler(admin),
      http.get("*/api/v1/hr/document-types", () => HttpResponse.json([])),
      http.post("*/api/v1/hr/document-types", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json({ id: "t2" }, { status: 201 });
      }),
    );
    await openTab("Document types");
    fireEvent.click(await screen.findByRole("button", { name: "Add document type" }));
    const dialog = await screen.findByRole("dialog", { name: "Add document type" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Education" } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "Required of every employee" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      name: "Education",
      private: false,
      requires_expiry: false,
      required: true,
    });
  });

  it("builds an onboarding template with an assignee rule and a due offset", async () => {
    const calls: unknown[] = [];
    settingsHandlers([]);
    server.use(
      meHandler(admin),
      http.get("*/api/v1/users", () => page([])),
      http.get("*/api/v1/hr/onboarding/templates", () =>
        HttpResponse.json([
          {
            id: "tp1",
            name: "Standard",
            is_active: true,
            is_default: true,
            tasks: [
              {
                title: "Order laptop",
                description: "",
                assignee_rule: "hr",
                assignee_user: null,
                due_offset_days: 0,
              },
              {
                title: "Welcome lunch",
                description: "",
                assignee_rule: "line_manager",
                assignee_user: null,
                due_offset_days: 7,
              },
            ],
          },
        ]),
      ),
      http.post("*/api/v1/hr/onboarding/templates", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json({ id: "tp2" }, { status: 201 });
      }),
    );
    await openTab("Onboarding templates");
    const existing = await screen.findByRole("list", { name: "Standard" });
    expect(within(existing).getByText(/Due on the first day/)).toBeTruthy();
    expect(within(existing).getByText(/The line manager/)).toBeTruthy();
    expect(within(existing).getByText(/Due after 7 days/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add template" }));
    const dialog = await screen.findByRole("dialog", { name: "Add template" });
    fireEvent.change(within(dialog).getByLabelText("Template name"), {
      target: { value: "Managers" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    expect(within(dialog).getByRole("button", { name: "Bold" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Bulleted list" })).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Task 1 title"), {
      target: { value: "Set goals" },
    });
    fireEvent.change(within(dialog).getByLabelText("Who does task 1"), {
      target: { value: "line_manager" },
    });
    fireEvent.change(within(dialog).getByLabelText("Days after the start for task 1"), {
      target: { value: "14" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      name: "Managers",
      purpose: "onboarding",
      is_default: false,
      tasks: [
        {
          title: "Set goals",
          description: "",
          assignee_rule: "line_manager",
          due_offset_days: 14,
          kind: "manual",
        },
      ],
    });
  });

  it("asks for a title on every task and at least one task", async () => {
    settingsHandlers([]);
    server.use(
      meHandler(admin),
      http.get("*/api/v1/users", () => page([])),
      http.get("*/api/v1/hr/onboarding/templates", () => HttpResponse.json([])),
    );
    await openTab("Onboarding templates");
    fireEvent.click(await screen.findByRole("button", { name: "Add template" }));
    const dialog = await screen.findByRole("dialog", { name: "Add template" });
    fireEvent.change(within(dialog).getByLabelText("Template name"), { target: { value: "X" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Add at least one task.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add task" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Give every task a title.")).toBeTruthy();
  });
});

// --- add employee ---------------------------------------------------------------------------------

describe("add employee with HR fields", () => {
  const creator = hrMe(["people.employee.view", "people.employee.create", "hr.profile.update"]);
  const personalFields = [
    field({ id: "f1", key: "blood_group", label: "Blood group" }),
    field({
      id: "f2",
      key: "hobby",
      label: "Hobby",
      field_type: "text",
      options: [],
      required: false,
    }),
  ];
  const employmentFields = [
    field({
      id: "f3",
      key: "probation_end_date",
      label: "Probation end date",
      section_id: "s2",
      field_type: "date",
      options: [],
      required: false,
    }),
  ];
  const extraSection = { id: "s3", key: "health", name: "Health", order: 2, is_active: true };
  const extraField = field({
    id: "f4",
    key: "allergies",
    label: "Allergies",
    section_id: "s3",
    field_type: "long_text",
    options: [],
    required: false,
  });

  function arrange(
    opts: {
      validate?: () => Response;
      save?: () => Response;
      more?: boolean;
    } = {},
  ) {
    const calls: { path: string; body: unknown }[] = [];
    const sections = opts.more ? [SECTION, EMPLOYMENT, extraSection] : [SECTION, EMPLOYMENT];
    const fields = [...personalFields, ...employmentFields, ...(opts.more ? [extraField] : [])];
    server.use(
      meHandler(creator),
      csrf,
      http.get("*/api/v1/hr/fields", () => HttpResponse.json({ sections, fields })),
      http.get("*/api/v1/departments", () =>
        page([
          {
            id: "d1",
            name: "Engineering",
            code: "",
            description: "",
            parent_id: null,
            head_id: null,
            is_active: true,
          },
        ]),
      ),
      http.get("*/api/v1/branches", () =>
        page([
          {
            id: "b1",
            name: "Dhaka HQ",
            code: "",
            city: "Dhaka",
            country: "BD",
            address: "",
            phone: "",
            is_active: true,
          },
        ]),
      ),
      http.get("*/api/v1/employees", () => page([])),
      http.post("*/api/v1/hr/values/validate", async ({ request }) => {
        calls.push({ path: "validate", body: await request.json() });
        return opts.validate ? opts.validate() : HttpResponse.json({ ok: true });
      }),
      http.post("*/api/v1/employees", async ({ request }) => {
        calls.push({ path: "employees", body: await request.json() });
        return HttpResponse.json(employee({ id: "e9" }), { status: 201 });
      }),
      http.put("*/api/v1/hr/employees/:id/values", async ({ request }) => {
        calls.push({ path: "values", body: await request.json() });
        return opts.save ? opts.save() : HttpResponse.json(profile([]));
      }),
    );
    return calls;
  }
  async function toFirstStep() {
    renderApp("/employees/new");
    fireEvent.change(await screen.findByLabelText("First name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Last name"), { target: { value: "Rahman" } });
  }
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  /** Step 2 needs a department and a branch (the server requires both). */
  async function place() {
    fireEvent.click(await screen.findByRole("combobox", { name: "Department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Engineering" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Branch" }));
    fireEvent.click(await screen.findByRole("option", { name: /Dhaka HQ/ }));
  }

  it("asks the personal fields in step 1 and the employment fields in step 2", async () => {
    arrange();
    await toFirstStep();
    expect(await screen.findByRole("group", { name: "Blood group" })).toBeTruthy();
    expect(screen.getByLabelText("Hobby")).toBeTruthy();
    expect(screen.queryByLabelText("Probation end date")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "A+" }));
    next();
    expect(await screen.findByLabelText("Probation end date")).toBeTruthy();
    expect(screen.queryByLabelText("Hobby")).toBeNull();
  });

  it("does not move on while a required field is empty", async () => {
    arrange();
    await toFirstStep();
    await screen.findByRole("group", { name: "Blood group" });
    next();
    expect(await screen.findByText("This field is required.")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Blood group" })).toBeTruthy();
    expect(screen.queryByLabelText("Probation end date")).toBeNull();
  });

  it("adds a More details step for other sections, before access", async () => {
    arrange({ more: true });
    await toFirstStep();
    await screen.findByRole("group", { name: "Blood group" });
    fireEvent.click(screen.getByRole("radio", { name: "A+" }));
    expect(
      within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem"),
    ).toHaveLength(3);
    next();
    await screen.findByLabelText("Probation end date");
    await place();
    next();
    expect(await screen.findByLabelText("Allergies")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Health/ })).toBeTruthy();
  });

  it("checks the values with the dry run, creates the employee, then saves the values", async () => {
    const calls = arrange();
    await toFirstStep();
    fireEvent.click(await screen.findByRole("radio", { name: "A+" }));
    fireEvent.change(screen.getByLabelText("Hobby"), { target: { value: "Chess" } });
    next();
    await screen.findByLabelText("Probation end date");
    await place();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Asha Rahman was added")).toBeTruthy();
    expect(calls.map((c) => c.path)).toEqual(["validate", "employees", "values"]);
    expect(calls[0]?.body).toEqual({
      values: { blood_group: "a_pos", hobby: "Chess" },
      onboarding: true,
    });
    expect(calls[2]?.body).toEqual({
      values: { blood_group: "a_pos", hobby: "Chess" },
      onboarding: true,
    });
    expect(screen.getByText("HR details saved")).toBeTruthy();
  });

  it("stops before creating anything when the dry run rejects a value, and shows it on the step", async () => {
    const calls = arrange({
      validate: () =>
        failure("values.blood_group", "Choose one of the options.", "INVALID_CHOICE") as never,
    });
    await toFirstStep();
    fireEvent.click(await screen.findByRole("radio", { name: "A+" }));
    next();
    await screen.findByLabelText("Probation end date");
    await place();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Choose one of the options.")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Blood group" })).toBeTruthy();
    expect(calls.map((c) => c.path)).toEqual(["validate"]);
  });

  it("keeps the employee and points to the profile when the values cannot be saved", async () => {
    arrange({ save: () => failure("values.hobby", "Use at most 200 characters.") as never });
    await toFirstStep();
    fireEvent.click(await screen.findByRole("radio", { name: "A+" }));
    next();
    await screen.findByLabelText("Probation end date");
    await place();
    fireEvent.click(screen.getByRole("button", { name: "Add employee" }));
    expect(await screen.findByText("Asha Rahman was added")).toBeTruthy();
    expect(screen.getByText(/HR details not saved/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open profile" })).toBeTruthy();
  });

  it("asks nothing extra when the person may not fill HR fields", async () => {
    server.use(
      meHandler(hrMe(["people.employee.view", "people.employee.create"])),
      csrf,
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/employees/new");
    await screen.findByLabelText("First name");
    expect(screen.queryByRole("group", { name: "Blood group" })).toBeNull();
  });
});

// --- profile --------------------------------------------------------------------------------------

describe("employee profile", () => {
  const viewer = hrMe([
    "people.employee.view",
    "hr.profile.view",
    "hr.profile.update",
    "hr.document.view",
    "hr.document.manage",
    "hr.history.view",
    "hr.history.manage",
    "hr.onboarding.view",
    "hr.onboarding.manage",
  ]);
  const dob = field({
    id: "f6",
    key: "date_of_birth",
    label: "Date of birth",
    field_type: "date",
    options: [],
    private: true,
    required: false,
  });
  const blood = field();

  function arrange(data: ReturnType<typeof profile>, me: Me = viewer) {
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/employees/e1/profile", () => HttpResponse.json(data)),
    );
  }

  it("shows HR sections on the Personal tab with a lock on private values and the missing count", async () => {
    arrange(
      profile(
        [
          { section: SECTION, fields: [item(dob, "1990-05-01"), item(blood, null)] },
          {
            section: EMPLOYMENT,
            fields: [
              item(
                field({
                  id: "f3",
                  key: "probation",
                  label: "Probation end date",
                  field_type: "date",
                  options: [],
                  required: false,
                  section_id: "s2",
                }),
                "2027-01-15",
              ),
            ],
          },
        ],
        ["blood_group"],
      ),
    );
    renderApp("/employees/e1");
    expect(await screen.findByText("Date of birth")).toBeTruthy();
    expect(screen.getByText("1 required field missing")).toBeTruthy();
    // The private field has a lock with a text for screen readers.
    const row = screen.getByText("Date of birth").closest(".detail-row") as HTMLElement;
    expect(within(row).getByText("Private")).toBeTruthy();
    // An empty required field says so instead of showing a dash.
    expect(screen.getAllByText("Not entered").length).toBeGreaterThan(0);
    // Employment fields belong to the Job tab.
    expect(screen.queryByText("Probation end date")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Job" }));
    expect(await screen.findByText("Probation end date")).toBeTruthy();
  });

  it("does not show a private field the response left out", async () => {
    arrange(profile([{ section: SECTION, fields: [item(blood, "a_pos")] }]));
    renderApp("/employees/e1");
    expect(await screen.findByText("Blood group")).toBeTruthy();
    expect(screen.getByText("A+")).toBeTruthy();
    expect(screen.queryByText("Date of birth")).toBeNull();
    expect(screen.queryByText(/required field/)).toBeNull();
  });

  it("edits one section and sends only the values that changed", async () => {
    const bodies: unknown[] = [];
    arrange(
      profile(
        [{ section: SECTION, fields: [item(blood, null), item(dob, "1990-05-01")] }],
        ["blood_group"],
      ),
    );
    server.use(
      http.put("*/api/v1/hr/employees/e1/values", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          profile([{ section: SECTION, fields: [item(blood, "a_pos"), item(dob, "1990-05-01")] }]),
        );
      }),
    );
    renderApp("/employees/e1");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Personal") }));
    fireEvent.click(screen.getByRole("radio", { name: "A+" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ values: { blood_group: "a_pos" } });
    expect(await screen.findByText("Personal saved")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/required field/)).toBeNull());
  });

  it("shows the server's message on the field it belongs to", async () => {
    arrange(
      profile([
        {
          section: SECTION,
          fields: [
            item(
              field({
                field_type: "text",
                key: "hobby",
                label: "Hobby",
                options: [],
                required: false,
              }),
              "",
            ),
          ],
        },
      ]),
    );
    server.use(
      http.put("*/api/v1/hr/employees/e1/values", () =>
        failure("values.hobby", "Use at most 200 characters.", "TOO_LONG"),
      ),
    );
    renderApp("/employees/e1");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Personal") }));
    fireEvent.change(screen.getByLabelText("Hobby"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Use at most 200 characters.")).toBeTruthy();
  });

  it("offers no Edit button for a section without editable fields", async () => {
    arrange(profile([{ section: SECTION, fields: [item(blood, "a_pos", { editable: false })] }]));
    renderApp("/employees/e1");
    await screen.findByText("Blood group");
    expect(screen.queryByRole("button", { name: named("Edit Personal") })).toBeNull();
  });

  it("shows no HR sections or tabs when the module is off", async () => {
    const me = hrMe(["people.employee.view", "hr.profile.view", "hr.document.view"]);
    me.modules = me.modules.filter((m) => m.key !== "hr");
    server.use(
      meHandler(me),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/employees/e1");
    await screen.findByRole("heading", { name: "Asha Rahman" });
    expect(screen.queryByRole("tab", { name: "Documents" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Onboarding" })).toBeNull();
  });

  it("hides a tab whose feature is off even when the permission is held", async () => {
    const me = hrMe(["people.employee.view", "hr.document.view", "hr.history.view"]);
    me.modules = me.modules.map((m) => (m.key === "hr" ? { ...m, features: ["hr.documents"] } : m));
    server.use(
      meHandler(me),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
    );
    renderApp("/employees/e1");
    await screen.findByRole("heading", { name: "Asha Rahman" });
    expect(screen.getByRole("tab", { name: "Documents" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "History" })).toBeNull();
  });
});

// --- documents ------------------------------------------------------------------------------------

describe("documents tab", () => {
  const me = hrMe(["people.employee.view", "hr.document.view", "hr.document.manage"]);
  const inDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return isoDate(d);
  };
  const doc = (over: Record<string, unknown>) => ({
    id: "d1",
    title: "Passport copy",
    document_type: { id: "t1", name: "National ID copy", private: true },
    issued_on: "2024-01-01",
    expires_on: null,
    expired: false,
    file: { id: "file1", name: "passport.pdf", size: 2048 },
    created_at: "2026-12-01T08:00:00Z",
    ...over,
  });
  function arrange(rows: unknown[]) {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/employees/e1/documents", () => page(rows)),
      http.get("*/api/v1/hr/document-types", () =>
        HttpResponse.json([
          {
            id: "t1",
            name: "National ID copy",
            private: true,
            requires_expiry: false,
            is_active: true,
          },
          { id: "t2", name: "Contract", private: false, requires_expiry: true, is_active: true },
        ]),
      ),
      http.post("*/api/v1/hr/employees/e1/documents", async ({ request }) => {
        calls.push({ method: "POST", path: "documents", body: await request.json() });
        return HttpResponse.json(doc({ id: "d9" }), { status: 201 });
      }),
      http.delete("*/api/v1/hr/documents/:id", ({ params }) => {
        calls.push({ method: "DELETE", path: String(params.id) });
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/files", () =>
        HttpResponse.json(
          {
            id: "file9",
            name: "contract.pdf",
            content_type: "application/pdf",
            size: 4096,
            purpose: "hr.document",
          },
          { status: 201 },
        ),
      ),
    );
    return calls;
  }

  it("lists documents with private badge, expiry state and a download", async () => {
    arrange([
      doc({}),
      doc({
        id: "d2",
        title: "Old contract",
        document_type: { id: "t2", name: "Contract", private: false },
        expires_on: "2020-01-01",
        expired: true,
      }),
      doc({
        id: "d3",
        title: "Visa",
        document_type: { id: "t2", name: "Contract", private: false },
        expires_on: inDays(10),
      }),
      doc({
        id: "d4",
        title: "Licence",
        document_type: { id: "t2", name: "Contract", private: false },
        expires_on: inDays(200),
      }),
    ]);
    renderApp("/employees/e1?tab=documents");
    const list = await screen.findByRole("list", { name: "Documents" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(rows[0] as HTMLElement).getByText("Private")).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).getByRole("button", { name: /passport\.pdf/ }),
    ).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getByText("Expired")).toBeTruthy();
    expect(within(rows[2] as HTMLElement).getByText("Expires soon")).toBeTruthy();
    expect(within(rows[3] as HTMLElement).queryByText("Expires soon")).toBeNull();
    expect(within(rows[3] as HTMLElement).queryByText("Expired")).toBeNull();
  });

  it("explains an empty list", async () => {
    arrange([]);
    renderApp("/employees/e1?tab=documents");
    expect(await screen.findByText("No documents yet")).toBeTruthy();
  });

  it("uploads a document with its type and dates", async () => {
    const calls = arrange([]);
    renderApp("/employees/e1?tab=documents");
    fireEvent.click(await screen.findByRole("button", { name: "Add document" }));
    const dialog = await screen.findByRole("dialog", { name: "Add document" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Choose a document type.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Document type" }));
    fireEvent.click(await screen.findByRole("option", { name: /Contract/ }));
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Employment contract" },
    });
    fireEvent.change(within(dialog).getByLabelText("File"), {
      target: { files: [new File(["x"], "contract.pdf", { type: "application/pdf" })] },
    });
    await within(dialog).findAllByText("contract.pdf");
    fireEvent.change(within(dialog).getByLabelText("Issued on"), {
      target: { value: "2026-12-01" },
    });
    // This type needs an expiry date.
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("This type of document needs an expiry date."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Expires on"), {
      target: { value: "2028-12-01" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({
      document_type_id: "t2",
      title: "Employment contract",
      file_id: "file9",
      issued_on: "2026-12-01",
      expires_on: "2028-12-01",
    });
  });

  it("removes a document after a confirmation", async () => {
    const calls = arrange([doc({})]);
    renderApp("/employees/e1?tab=documents");
    fireEvent.click(await screen.findByRole("button", { name: named("Delete Passport copy") }));
    const dialog = await screen.findByRole("dialog", { name: "Remove this document?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls).toEqual([{ method: "DELETE", path: "d1" }]));
  });

  it("offers no add or delete without hr.document.manage", async () => {
    arrange([doc({})]);
    server.use(meHandler(hrMe(["people.employee.view", "hr.document.view"])));
    renderApp("/employees/e1?tab=documents");
    await screen.findByRole("list", { name: "Documents" });
    expect(screen.queryByRole("button", { name: "Add document" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete\s*Passport/ })).toBeNull();
  });
});

// --- history --------------------------------------------------------------------------------------

describe("history tab", () => {
  const me = hrMe(["people.employee.view", "hr.history.view", "hr.history.manage"]);
  const event = (over: Record<string, unknown>) => ({
    id: "h1",
    kind: "joined",
    effective_date: "2024-03-01",
    details: { job_title: "Engineer", department: "Platform", branch: "Dhaka HQ", manager: "" },
    created_by: null,
    created_at: "2024-03-01T08:00:00Z",
    ...over,
  });
  function arrange(rows: unknown[]) {
    const calls: unknown[] = [];
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/employees/e1/history", () => page(rows)),
      http.post("*/api/v1/hr/employees/e1/history", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json(event({ id: "h9", kind: "note" }), { status: 201 });
      }),
    );
    return calls;
  }

  it("shows each kind of event as a sentence in a timeline", async () => {
    arrange([
      event({
        id: "h6",
        kind: "note",
        details: { text: "Great first month" },
        created_by: { id: "u2", display_name: "Hana HR" },
      }),
      event({
        id: "h5",
        kind: "job_title_change",
        details: { from: "Engineer", to: "Senior engineer" },
      }),
      event({
        id: "h4",
        kind: "manager_change",
        details: { from: "Tariq", to: "Mina", reason: "" },
      }),
      event({
        id: "h3",
        kind: "transfer",
        details: {
          from_department: "Platform",
          to_department: "Sales",
          from_branch: "Dhaka HQ",
          to_branch: "Chittagong",
        },
      }),
      event({ id: "h2", kind: "status_change", details: { from: "active", to: "inactive" } }),
      event({ id: "h1" }),
    ]);
    renderApp("/employees/e1?tab=history");
    const list = await screen.findByRole("list", { name: "Employment history" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
    expect(within(list).getByText("Great first month")).toBeTruthy();
    expect(within(list).getByText("by Hana HR")).toBeTruthy();
    expect(within(list).getByText("Senior engineer", { exact: false })).toBeTruthy();
    expect(within(list).getByText(/Reports to Mina \(was Tariq\)/)).toBeTruthy();
    expect(
      within(list).getByText(/Moved from Platform, Dhaka HQ to Sales, Chittagong/),
    ).toBeTruthy();
    expect(within(list).getByText("Left the organization")).toBeTruthy();
    expect(within(list).getByText(/Joined as Engineer/)).toBeTruthy();
  });

  it("adds a note", async () => {
    const calls = arrange([event({})]);
    renderApp("/employees/e1?tab=history");
    fireEvent.click(await screen.findByRole("button", { name: "Add note" }));
    const dialog = await screen.findByRole("dialog", { name: "Add an entry" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Write the note.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Text"), {
      target: { value: "Passed probation" },
    });
    fireEvent.change(within(dialog).getByLabelText("Date"), { target: { value: "2026-12-01" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      kind: "note",
      effective_date: "2026-12-01",
      text: "Passed probation",
    });
  });

  it("does not offer notes without hr.history.manage", async () => {
    arrange([event({})]);
    server.use(meHandler(hrMe(["people.employee.view", "hr.history.view"])));
    renderApp("/employees/e1?tab=history");
    await screen.findByRole("list", { name: "Employment history" });
    expect(screen.queryByRole("button", { name: "Add note" })).toBeNull();
  });
});

// --- onboarding -----------------------------------------------------------------------------------

describe("onboarding tab", () => {
  const me = hrMe(["people.employee.view", "hr.onboarding.view", "hr.onboarding.manage"]);
  const task = (over: Record<string, unknown>) => ({
    id: "k1",
    checklist_id: "c1",
    title: "Order laptop",
    description: "",
    assignee_rule: "hr",
    assignee: null,
    due_on: "2099-01-10",
    overdue: false,
    done_at: null,
    done_by: null,
    note: "",
    ...over,
  });
  const checklist = (tasks: unknown[], over: Record<string, unknown> = {}) => ({
    id: "c1",
    employee: { id: "e1", employee_code: "E100", full_name: "Asha Rahman" },
    template_name: "Standard onboarding",
    status: "active",
    started_on: "2026-12-01",
    progress: { done: 0, total: tasks.length },
    tasks,
    ...over,
  });
  function arrange(lists: unknown[]) {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/employees/e1/onboarding", () => HttpResponse.json(lists)),
      http.get("*/api/v1/hr/onboarding/templates", () =>
        HttpResponse.json([
          { id: "tp1", name: "Standard onboarding", is_active: true, is_default: true, tasks: [] },
        ]),
      ),
      http.post("*/api/v1/hr/employees/e1/onboarding", async ({ request }) => {
        calls.push({ method: "POST", path: "start", body: await request.json() });
        return HttpResponse.json(checklist([]), { status: 201 });
      }),
      http.patch("*/api/v1/hr/onboarding/tasks/:id", async ({ request, params }) => {
        calls.push({ method: "PATCH", path: String(params.id), body: await request.json() });
        return HttpResponse.json(task({ done_at: "2026-12-14T08:00:00Z" }));
      }),
      http.post("*/api/v1/hr/onboarding/checklists/:id/cancel", ({ params }) => {
        calls.push({ method: "POST", path: `cancel ${String(params.id)}` });
        return HttpResponse.json(checklist([], { status: "cancelled" }));
      }),
    );
    return calls;
  }

  it("shows the checklist with progress, assignees and due dates", async () => {
    arrange([
      checklist(
        [
          task({}),
          task({
            id: "k2",
            title: "Welcome lunch",
            assignee_rule: "line_manager",
            assignee: { id: "u3", display_name: "Mina Chowdhury" },
            overdue: true,
          }),
          task({
            id: "k3",
            title: "Sign contract",
            done_at: "2026-12-02T08:00:00Z",
            done_by: { id: "u2", display_name: "Hana HR" },
            assignee_rule: "employee",
          }),
        ],
        { progress: { done: 1, total: 3 } },
      ),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    const section = await screen.findByRole("region", { name: "Standard onboarding" });
    expect(within(section).getByText(/1 of 3 done/)).toBeTruthy();
    expect(within(section).getByText("Assigned to Mina Chowdhury")).toBeTruthy();
    expect(within(section).getByText("Overdue")).toBeTruthy();
    expect(within(section).getByText("Done by Hana HR")).toBeTruthy();
    expect(within(section).getByText("HR team")).toBeTruthy();
  });

  it("shows a formatted task description and keeps HTML-looking text literal", async () => {
    arrange([
      checklist([
        task({ description: "Collect the **signed** form\n\n- ID copy\n- Photo" }),
        task({ id: "k2", title: "Second", description: "<b>not bold</b>" }),
      ]),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    const section = await screen.findByRole("region", { name: "Standard onboarding" });
    expect(section.querySelector("strong")?.textContent).toBe("Order laptop");
    expect(within(section).getByText("signed").tagName).toBe("STRONG");
    expect(
      within(section)
        .getAllByRole("listitem")
        .some((li) => li.textContent === "Photo"),
    ).toBe(true);
    expect(within(section).getByText("<b>not bold</b>")).toBeTruthy();
    expect(section.querySelector("b")).toBeNull();
  });

  it("marks a task done", async () => {
    const calls = arrange([checklist([task({})])]);
    renderApp("/employees/e1?tab=onboarding");
    fireEvent.click(await screen.findByRole("button", { name: "Mark Order laptop done" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark Order laptop done" });
    // A plain task needs a short note: nothing is sent without one.
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark done" }));
    expect(await within(dialog).findByText("Say briefly what was done.")).toBeTruthy();
    expect(calls).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText("What was done"), {
      target: { value: "Laptop handed over" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark done" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      method: "PATCH",
      path: "k1",
      body: { done: true, note: "Laptop handed over" },
    });
    expect(await screen.findByText("Task updated")).toBeTruthy();
  });

  it("reopens a finished task", async () => {
    const calls = arrange([
      checklist([
        task({ done_at: "2026-12-02T08:00:00Z", done_by: { id: "u2", display_name: "Hana HR" } }),
      ]),
    ]);
    renderApp("/employees/e1?tab=onboarding");
    fireEvent.click(await screen.findByRole("button", { name: "Reopen Order laptop" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({ done: false });
  });

  it("starts a checklist from a template", async () => {
    const calls = arrange([]);
    renderApp("/employees/e1?tab=onboarding");
    expect(await screen.findByText("No onboarding checklist")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start checklist" }));
    const dialog = await screen.findByRole("dialog", { name: "Start from template" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Template" }));
    fireEvent.click(await screen.findByRole("option", { name: "Standard onboarding" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start checklist" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ method: "POST", path: "start", body: { template_id: "tp1" } });
  });

  it("cancels a checklist after a confirmation", async () => {
    const calls = arrange([checklist([task({})])]);
    renderApp("/employees/e1?tab=onboarding");
    fireEvent.click(
      await screen.findByRole("button", { name: named("Cancel checklist Standard onboarding") }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Cancel this checklist?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel checklist" }));
    await waitFor(() => expect(calls).toEqual([{ method: "POST", path: "cancel c1" }]));
  });

  it("lets someone without manage rights act only on their own tasks", async () => {
    arrange([
      checklist([
        task({}),
        task({
          id: "k2",
          title: "Welcome lunch",
          assignee_rule: "line_manager",
          assignee: { id: "u1", display_name: "Asha Rahman" },
        }),
      ]),
    ]);
    server.use(meHandler(hrMe(["people.employee.view", "hr.onboarding.view"])));
    renderApp("/employees/e1?tab=onboarding");
    await screen.findByRole("region", { name: "Standard onboarding" });
    expect(screen.queryByRole("button", { name: "Mark Order laptop done" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mark Welcome lunch done" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start checklist" })).toBeNull();
  });
});

// --- my HR record ---------------------------------------------------------------------------------

describe("My HR record", () => {
  const me = hrMe([]);
  const ownContact = http.get("*/api/v1/me/contact", () =>
    HttpResponse.json({ personal_email: "a@home.test", personal_phone: "" }),
  );
  beforeEach(() => server.use(ownContact));

  it("lets the person change their own personal email and phone", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/me/profile", () => HttpResponse.json(profile([]))),
      http.patch("*/api/v1/me/contact", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ personal_email: "b@home.test", personal_phone: "" });
      }),
    );
    renderMyHr("/my-hr");
    await screen.findByText("a@home.test");
    fireEvent.click(await screen.findByRole("button", { name: /Edit\s*Personal contact/ }));
    const email = screen.getByLabelText("Personal email");
    fireEvent.change(email, { target: { value: "b@home.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ personal_email: "b@home.test", personal_phone: "" });
    await screen.findByText("Saved.");
  });

  const mine = (fields: ReturnType<typeof item>[]) => profile([{ section: SECTION, fields }]);

  it("shows the person's own private values and lets them edit only what is allowed", async () => {
    const bodies: unknown[] = [];
    const locked = field({
      id: "f7",
      key: "national_id",
      label: "National ID number",
      field_type: "text",
      options: [],
      private: true,
      required: false,
      employee_can_edit: false,
      editable: false,
    });
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/hr/me/profile", () =>
        HttpResponse.json(
          mine([item(field({ required: false }), "a_pos"), item(locked, "1234567890")]),
        ),
      ),
      http.put("*/api/v1/hr/me/values", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          mine([item(field({ required: false }), "b_pos"), item(locked, "1234567890")]),
        );
      }),
    );
    renderMyHr("/my-hr");
    expect(await screen.findByRole("heading", { name: "My HR record" })).toBeTruthy();
    const nid = (await screen.findByText("National ID number")).closest(
      ".detail-row",
    ) as HTMLElement;
    expect(within(nid).getByText("1234567890")).toBeTruthy();
    expect(within(nid).getByText("Private")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: named("Edit Personal") }));
    // Only the field the employee may edit is in the form.
    expect(screen.getByRole("group", { name: "Blood group" })).toBeTruthy();
    expect(screen.queryByLabelText("National ID number")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "B+" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ values: { blood_group: "b_pos" } });
  });

  it("lists the person's own documents and their tasks", async () => {
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/hr/me/profile", () =>
        HttpResponse.json(mine([item(field({ required: false }), null)])),
      ),
      http.get("*/api/v1/hr/me/documents", () =>
        page([
          {
            id: "d1",
            title: "Offer letter",
            document_type: { id: "t1", name: "Contract", private: true },
            issued_on: null,
            expires_on: null,
            expired: false,
            file: { id: "f1", name: "offer.pdf", size: 10 },
            created_at: "2026-12-01T08:00:00Z",
          },
        ]),
      ),
      http.get("*/api/v1/hr/me/onboarding/tasks", () =>
        HttpResponse.json([
          {
            id: "k1",
            checklist_id: "c1",
            title: "Upload your photo",
            description: "",
            assignee_rule: "employee",
            assignee: null,
            due_on: null,
            overdue: false,
            done_at: null,
            done_by: null,
            note: "",
            employee: { id: "e1", employee_code: "E100", full_name: "Asha Rahman" },
          },
        ]),
      ),
      http.patch("*/api/v1/hr/onboarding/tasks/:id", () =>
        HttpResponse.json({ id: "k1", done_at: "2026-12-14T08:00:00Z" }),
      ),
    );
    renderMyHr("/my-hr");
    fireEvent.click(await screen.findByRole("tab", { name: "Documents" }));
    expect(await screen.findByText("Offer letter")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add document" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "My tasks" }));
    expect(await screen.findByText("Upload your photo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark Upload your photo done" })).toBeTruthy();
  });

  it("is not found for an account that has no employee and no onboarding feature", async () => {
    const noTasks = hrMe([], { employee: null });
    noTasks.modules = noTasks.modules.map((m) =>
      m.key === "hr" ? { ...m, features: ["hr.profiles", "hr.documents", "hr.history"] } : m,
    );
    server.use(
      meHandler(noTasks),
      http.get("*/api/v1/employees", () => page([])),
    );
    renderMyHr("/my-hr");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "My HR record" })).toBeNull());
  });

  const task = {
    id: "k1",
    checklist_id: "c1",
    title: "Prepare laptop",
    description: "",
    assignee_rule: "specific_user",
    assignee: null,
    due_on: null,
    overdue: false,
    done_at: null,
    done_by: null,
    note: "",
    employee: { id: "e2", employee_code: "E200", full_name: "Dina" },
  };

  it("shows only My tasks to an account without an employee, and the nav link", async () => {
    server.use(
      meHandler(hrMe([], { employee: null })),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/me/onboarding/tasks", () => HttpResponse.json([task])),
    );
    renderApp("/my-hr?tab=tasks");
    expect(await screen.findByText("Prepare laptop")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "My tasks" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Documents" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Details" })).toBeNull();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "My HR record" })).toBeTruthy();
  });

  it("opens the tab named in the address (the notification link)", async () => {
    server.use(
      meHandler(me),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/hr/me/profile", () =>
        HttpResponse.json(mine([item(field({ required: false }), null)])),
      ),
      http.get("*/api/v1/hr/me/onboarding/tasks", () => HttpResponse.json([task])),
    );
    renderMyHr("/my-hr?tab=tasks");
    expect(await screen.findByText("Prepare laptop")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "My tasks", selected: true })).toBeTruthy();
  });
});

describe("saving without the right to view", () => {
  it("reads the profile again when the server answers with a count only", async () => {
    let reads = 0;
    const blood = field({ required: false });
    server.use(
      meHandler(hrMe(["people.employee.view", "hr.profile.view", "hr.profile.update"])),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json(employee())),
      http.get("*/api/v1/hr/employees/e1/profile", () => {
        reads += 1;
        return HttpResponse.json(
          profile([{ section: SECTION, fields: [item(blood, reads > 1 ? "b_pos" : "a_pos")] }]),
        );
      }),
      http.put("*/api/v1/hr/employees/e1/values", () => HttpResponse.json({ changed: 1 })),
    );
    renderApp("/employees/e1");
    fireEvent.click(await screen.findByRole("button", { name: named("Edit Personal") }));
    fireEvent.click(screen.getByRole("radio", { name: "B+" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});

describe("expiring documents on Home", () => {
  const expiring = {
    id: "d9",
    title: "Work permit",
    document_type: { id: "t1", name: "Permit", private: false },
    issued_on: null,
    expires_on: "2026-12-20",
    expired: false,
    file: null,
    created_at: "2026-12-01T08:00:00Z",
    employee: { id: "e2", employee_code: "E200", full_name: "Dina Rahman" },
  };

  it("lists documents that expire soon for people who may view documents", async () => {
    server.use(
      meHandler(hrMe(["hr.document.view"])),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/documents/expiring", () => page([expiring])),
    );
    renderApp("/");
    expect(await screen.findByText("Documents expiring soon")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Dina Rahman" }).getAttribute("href")).toBe(
      "/employees/e2?tab=documents",
    );
  });

  it("shows nothing without the permission or when nothing expires", async () => {
    let asked = 0;
    server.use(
      meHandler(hrMe([])),
      csrf,
      http.get("*/api/v1/employees", () => page([])),
      http.get("*/api/v1/hr/documents/expiring", () => {
        asked += 1;
        return page([]);
      }),
    );
    renderApp("/");
    await findNav();
    expect(screen.queryByText("Documents expiring soon")).toBeNull();
    expect(asked).toBe(0);
  });
});

describe("one profile", () => {
  it("sends /my-hr to the own profile and keeps the tasks tab", async () => {
    server.use(meHandler(hrMe(["hr.profile.view"])), csrf);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Where() {
      const loc = useLocation();
      return <p>{`at ${loc.pathname}${loc.search}`}</p>;
    }
    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <MemoryRouter initialEntries={["/my-hr?tab=tasks"]}>
            <Routes>
              <Route path="/my-hr" element={<MyHrRoute />} />
              <Route path="/employees/:id" element={<Where />} />
            </Routes>
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("at /employees/e1?tab=mytasks")).toBeTruthy();
  });
});
