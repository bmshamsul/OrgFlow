import type { Page } from "@playwright/test";

import {
  enableAllModules,
  expect,
  expectAccessible,
  goTo,
  seedPayrollCost,
  signInOk,
  test,
  watch,
} from "./fixtures";

// The company overview on the Reports page. Runs after journeys.spec.ts and menu.spec.ts (the
// payroll journeys have finished, every module is on). A finalized payroll run of this month is
// written directly so the Payroll cost card has a figure.

test.beforeAll(() => {
  expect(enableAllModules()).toContain("LEFT=\n");
  expect(seedPayrollCost()).toContain("SEEDED");
});

const MANAGEMENT = "role-management@example.invalid";
const HEAD = "role-head@example.invalid";

async function openOverview(page: Page): Promise<void> {
  await goTo(page, "Reports");
  await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Company overview", selected: true })).toBeVisible();
  await expect(page.locator("#main .skeleton")).toHaveCount(0);
  await expect(page.getByTestId("ov-card-headcount")).toBeVisible();
}

async function noOverflow(page: Page, where: string): Promise<void> {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, `${where} overflows the page`).toBeLessThanOrEqual(0);
}

test("the management account sees the key figures and the People chart, and the office filter reaches the request", async ({
  browser,
  problems,
}) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  watch(page, problems);
  await signInOk(page, MANAGEMENT);
  await openOverview(page);

  const headcount = page.getByTestId("ov-card-headcount");
  await expect(headcount).toContainText("People");
  await expect(headcount.getByRole("img", { name: /last 12 months/ })).toBeVisible();
  const pay = page.getByTestId("ov-card-payroll_cost");
  await expect(pay).toContainText("Payroll cost");
  await expect(pay).toContainText("USD");
  // The People section: a sentence and a chart that names its values.
  const people = page.getByTestId("ov-section-people-headcount");
  await expect(
    people.getByRole("img", { name: /^People by office and department\./ }),
  ).toBeVisible();
  await expect(people.locator(".ov-sentence")).not.toBeEmpty();
  await expect(people.getByRole("link", { name: /See the full report/ })).toHaveAttribute(
    "href",
    /^\/reports\/employees\?/,
  );
  // The money right is totals only: no page of people and pay is offered from the overview.
  await expect(pay.getByRole("link")).toHaveAttribute("href", /^\/payroll\/reports/);

  // The office filter changes the request.
  const office = page.getByRole("combobox", { name: "Office" });
  await office.click();
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  const name = (await options.first().textContent()) ?? "";
  const asked = page.waitForRequest(
    (request) =>
      request.url().includes("/api/v1/reports/overview") && request.url().includes("branch="),
  );
  await options.first().click();
  await asked;
  await expect(page).toHaveURL(/branch=/);
  await expect(page.getByText(`Showing This month`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
  expect(name.length).toBeGreaterThan(0);

  // The quarter and a custom range.
  const quarter = page.waitForRequest(
    (request) =>
      request.url().includes("/api/v1/reports/overview") &&
      request.url().includes("period=quarter"),
  );
  await page.getByRole("radio", { name: "This quarter" }).check();
  await quarter;
  await expect(page.locator("#main .ov-note")).toContainText("This quarter");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("radio", { name: "Custom" }).check();
  await expect(page.getByText("Choose both dates to see this period.")).toBeVisible();
  await page.getByRole("textbox", { name: "From" }).fill("2020-01-01");
  await page.getByRole("textbox", { name: "To", exact: true }).fill("2020-01-31");
  await expect(page.locator("#main .ov-note")).toContainText("Chosen dates");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByTestId("ov-card-headcount")).toBeVisible();

  // A card opens its report with the dates in the address.
  await page.getByTestId("ov-card-headcount").getByRole("link").click();
  await expect(page).toHaveURL(/\/reports\/employees\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
  await context.close();
});

test("a department head sees only their department and no payroll card", async ({
  browser,
  problems,
}) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  watch(page, problems);
  await signInOk(page, HEAD);
  await openOverview(page);
  await expect(page.getByTestId("ov-card-payroll_cost")).toHaveCount(0);
  await expect(page.getByTestId("ov-section-money-payroll")).toHaveCount(0);
  await expect(page.getByTestId("ov-section-people-headcount")).toBeVisible();

  // The department choice holds their department (and below), not the whole company.
  const department = page.getByRole("combobox", { name: "Department" });
  await department.click();
  const mine = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  expect(mine.length).toBeGreaterThan(0);
  const all = await page.request.get("/api/v1/departments?page_size=100");
  const total = ((await all.json()) as { count: number }).count;
  expect(mine.length).toBeLessThan(total);
  const offices = page.getByRole("combobox", { name: "Office" });
  if (await offices.count()) {
    await offices.click();
    const reach = await page.getByRole("option").count();
    const branches = (await (await page.request.get("/api/v1/branches?page_size=100")).json()) as {
      count: number;
    };
    expect(reach).toBeLessThanOrEqual(branches.count);
    await page.keyboard.press("Escape");
  }
  await context.close();
});

for (const scheme of ["light", "dark"] as const) {
  for (const size of [
    { name: "1366", width: 1366, height: 900 },
    { name: "375", width: 375, height: 812 },
  ]) {
    test(`the overview is accessible and fits at ${size.name} in ${scheme}`, async ({
      browser,
      problems,
    }) => {
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        colorScheme: scheme,
      });
      const page = await context.newPage();
      watch(page, problems);
      await signInOk(page, MANAGEMENT, false);
      await openOverview(page);
      await expect(page.getByTestId("ov-section-people-headcount")).toBeVisible();
      await noOverflow(page, `overview at ${size.name}`);
      await expectAccessible(page);
      await context.close();
    });
  }
}
