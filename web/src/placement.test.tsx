import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import { ManagerPicker } from "./components/ManagerPicker";
import { PhoneField } from "./components/PhoneField";
import { callingCountries, formatPhone, splitPhone, toE164 } from "./phone";
import { SessionProvider } from "./session";
import { ADMIN, REFERENCE, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

function inProviders(node: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

function PhoneHarness({ start = "", defaultCountry }: { start?: string; defaultCountry?: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <PhoneField
        label="Work phone"
        value={value}
        onChange={setValue}
        defaultCountry={defaultCountry}
      />
      <output data-testid="value">{value}</output>
      <button type="button" onClick={() => setValue("")}>
        reset
      </button>
    </>
  );
}

const codeBox = () => screen.getByRole("combobox", { name: "Country code for Work phone" });
const numberBox = () => screen.getByRole("textbox", { name: "Work phone" });
const sent = () => screen.getByTestId("value").textContent;

describe("phone helpers", () => {
  const countries = callingCountries(REFERENCE as never);

  it("builds E.164 from the code and the typed number", () => {
    expect(toE164("+880", "01712 345678")).toBe("+8801712345678");
    expect(toE164("+880", "(1712)-345-678")).toBe("+8801712345678");
    expect(toE164("+880", "  ")).toBe("");
  });

  it("splits by the longest calling code and formats with a space after it", () => {
    expect(splitPhone("+8801712345678", countries)).toEqual({
      country: "BD",
      national: "1712345678",
    });
    expect(splitPhone("+14155550100", countries, "CA")?.country).toBe("CA");
    expect(formatPhone("+8801712345678", countries)).toBe("+880 1712345678");
    expect(formatPhone("", countries)).toBe("");
  });

  it("leaves out territories that have no calling code", () => {
    expect(countries.map((c) => c.code)).not.toContain("AQ");
  });
});

describe("PhoneField", () => {
  it("starts with the code of the organization's country and sends E.164", async () => {
    server.use(meHandler(ADMIN));
    inProviders(<PhoneHarness />);
    await waitFor(() => expect(codeBox()).toHaveProperty("value", "+880"));
    fireEvent.change(numberBox(), { target: { value: "01712 345678" } });
    expect(sent()).toBe("+8801712345678");
  });

  it("splits an existing number into the code and the rest", async () => {
    server.use(meHandler(ADMIN));
    inProviders(<PhoneHarness start="+14155550100" />);
    await waitFor(() => expect(codeBox()).toHaveProperty("value", "+1"));
    expect(numberBox()).toHaveProperty("value", "4155550100");
    expect(sent()).toBe("+14155550100");
  });

  it("changes the code from a searchable list and sends an empty value when cleared", async () => {
    server.use(meHandler(ADMIN));
    inProviders(<PhoneHarness />);
    await waitFor(() => expect(codeBox()).toHaveProperty("value", "+880"));
    fireEvent.change(numberBox(), { target: { value: "98765 43210" } });
    fireEvent.focus(codeBox());
    fireEvent.change(codeBox(), { target: { value: "india" } });
    fireEvent.click(await screen.findByRole("option", { name: /India/ }));
    expect(sent()).toBe("+919876543210");
    fireEvent.change(numberBox(), { target: { value: "" } });
    expect(sent()).toBe("");
  });

  it("follows the default country until a code is picked, and starts again on reset", async () => {
    server.use(meHandler(ADMIN));
    const view = inProviders(<PhoneHarness defaultCountry="IN" />);
    await waitFor(() => expect(codeBox()).toHaveProperty("value", "+91"));
    fireEvent.change(numberBox(), { target: { value: "98765 43210" } });
    expect(sent()).toBe("+919876543210");
    fireEvent.click(within(view.container).getByRole("button", { name: "reset" }));
    await waitFor(() => expect(numberBox()).toHaveProperty("value", ""));
    expect(sent()).toBe("");
  });

  it("accepts a full international number typed in the number box", async () => {
    server.use(meHandler(ADMIN));
    inProviders(<PhoneHarness />);
    await waitFor(() => expect(codeBox()).toHaveProperty("value", "+880"));
    fireEvent.change(numberBox(), { target: { value: "+91 98765 43210" } });
    expect(sent()).toBe("+919876543210");
    expect(codeBox()).toHaveProperty("value", "+91");
    expect(numberBox()).toHaveProperty("value", "9876543210");
  });
});

// --- add department -------------------------------------------------------------------------------

const person = (id: string, name: string, branch = "b1", over: Record<string, unknown> = {}) => ({
  id,
  employee_code: id.toUpperCase(),
  first_name: name.split(" ")[0],
  last_name: name.split(" ")[1] ?? "",
  full_name: name,
  job_title: "Engineer",
  work_email: "",
  work_phone: "",
  department: { id: "d1", name: "Engineering" },
  branch: { id: branch, name: branch === "b1" ? "Dhaka HQ" : "Chattogram" },
  manager: null,
  status: "active",
  joined_on: null,
  left_on: null,
  reports_count: 0,
  ...over,
});
const department = {
  id: "d1",
  name: "Engineering",
  code: "ENG",
  description: "",
  parent_id: null,
  head_id: null,
  is_active: true,
};
const listOf = (results: unknown[]) =>
  HttpResponse.json({ count: results.length, page: 1, page_size: 50, results });

describe("add department", () => {
  const manager = {
    ...ADMIN,
    modules: [...ADMIN.modules, { key: "people", features: [] }],
    permissions: {
      ...ADMIN.permissions,
      "organization.department.manage": ["organization"],
      "people.employee.view": ["organization"],
    },
  };

  it("takes the name, the place and the head in three steps and creates the department", async () => {
    const bodies: unknown[] = [];
    const asked: string[] = [];
    server.use(
      meHandler(manager),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/departments", () => listOf([department])),
      http.get("*/api/v1/employees", ({ request }) => {
        asked.push(new URL(request.url).search);
        return listOf([person("e1", "Asha Rahman"), person("e2", "Bilal Khan")]);
      }),
      http.post("*/api/v1/departments", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...department, id: "d2", name: "Platform" }, { status: 201 });
      }),
    );
    renderApp("/departments/new");
    const steps = await screen.findByRole("list", { name: "Steps" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(3);

    // Step 1: the name is required.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Enter a name for the department.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Platform" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "PLT" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Core services" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 2: the parent, with a top-level option for people who may create top-level departments.
    const parent = await screen.findByRole("combobox", { name: "Parent department" });
    fireEvent.focus(parent);
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual(["Top level", "Engineering"]);
    fireEvent.click(screen.getByRole("option", { name: "Engineering" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Step 3: people of the parent department come first; the choice is reviewed before saving.
    const head = await screen.findByRole("combobox", { name: "Department head" });
    fireEvent.focus(head);
    expect(await screen.findByText("People in the parent department")).toBeTruthy();
    expect(
      asked.some((q) => q.includes("department=d1") && q.includes("include_sub_departments=true")),
    ).toBe(true);
    fireEvent.click(await screen.findByRole("option", { name: /Asha Rahman/ }));
    const review = screen.getByRole("region", { name: "Review" });
    expect(within(review).getByText("Platform")).toBeTruthy();
    expect(within(review).getByText("Engineering")).toBeTruthy();
    expect(within(review).getByText("Asha Rahman")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create department" }));

    expect(await screen.findByRole("heading", { name: "Department created" })).toBeTruthy();
    expect(bodies).toEqual([
      {
        name: "Platform",
        code: "PLT",
        description: "Core services",
        parent_id: "d1",
        head_id: "e1",
      },
    ]);
    expect(screen.getByRole("link", { name: "Open department" }).getAttribute("href")).toBe(
      "/departments/d2",
    );
    expect(screen.getByRole("link", { name: "Back to departments" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add another department" }));
    expect(await screen.findByLabelText("Name")).toHaveProperty("value", "");
  });

  it("creates a top-level department when the user may", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(manager),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/departments", () => listOf([department])),
      http.post("*/api/v1/departments", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...department, id: "d3" }, { status: 201 });
      }),
    );
    renderApp("/departments/new");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Finance" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.focus(await screen.findByRole("combobox", { name: "Parent department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Top level" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("No head yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create department" }));
    await screen.findByRole("heading", { name: "Department created" });
    expect(bodies[0]).toMatchObject({ name: "Finance", parent_id: null, head_id: null });
  });

  it("requires a parent and offers no top-level option without organization-wide rights", async () => {
    server.use(
      meHandler({
        ...manager,
        permissions: { ...manager.permissions, "organization.department.manage": ["department"] },
      }),
      http.get("*/api/v1/departments", () => listOf([department])),
    );
    renderApp("/departments/new");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Finance" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Choose the parent department.")).toBeTruthy();
    fireEvent.focus(screen.getByRole("combobox", { name: "Parent department" }));
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual(["Engineering"]);
  });

  it("returns to the step of the field the server rejects", async () => {
    server.use(
      meHandler(manager),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/departments", () => listOf([department])),
      http.post("*/api/v1/departments", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [{ field: "code", code: "unique", message: "This code is already used." }],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/departments/new");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Finance" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.focus(await screen.findByRole("combobox", { name: "Parent department" }));
    fireEvent.click(await screen.findByRole("option", { name: "Top level" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Create department" }));
    expect(await screen.findByText("This code is already used.")).toBeTruthy();
    expect(screen.getByLabelText("Code")).toBeTruthy();
  });
});

// --- manager suggestions --------------------------------------------------------------------------

describe("manager suggestions", () => {
  it("lists the department head, then the department and branch, then the rest of the department", async () => {
    const asked: string[] = [];
    const head = person("h1", "Hana Head", "b2");
    server.use(
      http.get("*/api/v1/departments/d1", () =>
        HttpResponse.json({ ...department, head_id: "h1" }),
      ),
      http.get("*/api/v1/employees/h1", () => HttpResponse.json(head)),
      http.get("*/api/v1/employees", ({ request }) => {
        const url = new URL(request.url);
        asked.push(url.search);
        if (url.searchParams.get("branch"))
          return listOf([person("self", "Sam Self"), person("e1", "Asha Rahman")]);
        if (url.searchParams.get("department"))
          return listOf([
            head,
            person("e1", "Asha Rahman"),
            person("e2", "Bilal Khan", "b2"),
            person("self", "Sam Self"),
          ]);
        return listOf([person("e1", "Asha Rahman"), person("e9", "Zed Outsider", "b2")]);
      }),
    );
    inProviders(
      <ManagerPicker
        label="Manager"
        value={null}
        onChange={() => undefined}
        departmentId="d1"
        branchId="b1"
        exclude="self"
      />,
    );
    expect(screen.getByText("Suggested from the branch and department you chose.")).toBeTruthy();
    fireEvent.focus(screen.getByRole("combobox", { name: "Manager" }));
    await screen.findByRole("option", { name: /Hana Head/ });
    await screen.findByRole("option", { name: /Zed Outsider/ });
    const list = screen.getByRole("listbox", { name: "Manager" });
    const order = Array.from(list.querySelectorAll(".combo-group, .combo-label")).map(
      (node) => node.textContent,
    );
    expect(order).toEqual([
      "Suggested",
      "Hana Head",
      "Asha Rahman",
      "Same department, other branches",
      "Bilal Khan",
      "Everyone else",
      "Zed Outsider",
    ]);
    expect(within(list).getByText("Department head")).toBeTruthy();
    expect(
      asked.some(
        (q) => q.includes("department=d1") && q.includes("branch=b1") && q.includes("page_size=50"),
      ),
    ).toBe(true);
  });

  it("offers no suggestions until a branch and a department are chosen", async () => {
    server.use(http.get("*/api/v1/employees", () => listOf([person("e1", "Asha Rahman")])));
    inProviders(
      <ManagerPicker
        label="Manager"
        value={null}
        onChange={() => undefined}
        departmentId="d1"
        branchId=""
      />,
    );
    expect(screen.queryByText("Suggested from the branch and department you chose.")).toBeNull();
    fireEvent.focus(screen.getByRole("combobox", { name: "Manager" }));
    await screen.findByRole("option", { name: /Asha Rahman/ });
    expect(screen.queryByText("Suggested")).toBeNull();
  });
});
