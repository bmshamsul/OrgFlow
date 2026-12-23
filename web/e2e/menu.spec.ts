import { type Browser, type Page } from "@playwright/test";

import { enableAllModules, expect, signInOk, test, watch } from "./fixtures";

// Permission consistency (polish round): for one account per working role, every link of the main
// navigation and of the account menu must open a real page: not "Page not found", no error banner,
// no horizontal scroll at 375 px, and no search field taller than a control. A mismatch means the
// menu shows something the page or the API refuses (the backend permission is the truth).
// This file runs after journeys.spec.ts: it switches every module on, which would disturb the
// journeys that switch modules on through the screen.

const ROLES = [
  "role-staff",
  "role-linemanager",
  "role-head",
  "role-branch",
  "role-hr",
  "role-payroll",
  "role-finance",
  "role-sales",
  "role-management",
  "role-admin",
] as const;

// Some pages are long lists; the wide check also runs at desktop width for two roles.
const WIDE = new Set<string>(["role-linemanager", "role-admin"]);

test.beforeAll(() => {
  const out = enableAllModules();
  expect(out).toContain("LEFT=\n");
});

async function settle(page: Page): Promise<void> {
  await expect(page.locator("#main")).toBeVisible();
  // Skeletons and "Loading" statuses end when the data has arrived.
  await expect(page.locator("#main .skeleton, #main .skeleton-row")).toHaveCount(0, {
    timeout: 20_000,
  });
  await page.waitForLoadState("networkidle");
}

async function check(page: Page, where: string, narrow: boolean): Promise<string[]> {
  const problems: string[] = [];
  await settle(page);
  const title = await page
    .locator("#main h1")
    .first()
    .textContent({ timeout: 5000 })
    .catch(() => null);
  if (!title) problems.push(`${where}: no page title`);
  if (title?.trim() === "Page not found") problems.push(`${where}: Page not found`);
  const banners = await page.locator("#main .banner-error, #main [role=alert]").allTextContents();
  for (const text of banners)
    problems.push(`${where}: error banner "${text.trim().slice(0, 100)}"`);
  if (narrow) {
    const over = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    if (over > 0) {
      const wide = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("#main *")]
          .filter(
            (el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1,
          )
          .slice(0, 3)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0] ?? ""}`),
      );
      problems.push(`${where}: scrolls sideways by ${over}px (${wide.join(", ")})`);
    }
  }
  const tall = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".search-field")]
      .filter((el) => el.offsetParent !== null)
      .map((el) => Math.round(el.getBoundingClientRect().height))
      .filter((h) => h > 48),
  );
  if (tall.length) problems.push(`${where}: search field is ${tall.join(", ")}px tall`);
  return problems;
}

async function title(page: Page): Promise<string> {
  return (
    (await page
      .locator("#main h1")
      .first()
      .textContent()
      .catch(() => "")) ?? ""
  ).trim();
}

/** Waits until the page title differs from the previous page's (the router renders after the URL changes). */
async function newPage(page: Page, before: string): Promise<void> {
  await expect
    .poll(() => title(page), { timeout: 5000 })
    .not.toBe(before)
    .catch(() => undefined); // the same title twice in a row is possible; the settle that follows covers it
}

/** Opens the drawer of a narrow layout unless it is open already. */
async function openDrawer(page: Page): Promise<void> {
  const open = page.locator('button.topbar-menu[aria-expanded="false"]');
  if (await open.isVisible()) {
    await open.click();
    await expect(page.locator("button.topbar-menu")).toHaveAttribute("aria-expanded", "true");
    await page.waitForTimeout(300); // the drawer slides in
  }
}

/** Opens the group of a menu entry when its group is collapsed (groups start closed). */
async function revealLink(page: Page, href: string): Promise<void> {
  const link = page.locator(`nav[aria-label="Main navigation"] a[href="${href}"]`);
  if (await link.isVisible()) return;
  await page
    .locator(`.nav-group:has(a[href="${href}"]) button.nav-group-toggle[aria-expanded="false"]`)
    .click();
  await expect(link).toBeVisible();
}

async function closedDrawer(page: Page): Promise<void> {
  const menu = page.locator("button.topbar-menu");
  if (await menu.isVisible()) await expect(menu).toHaveAttribute("aria-expanded", "false");
}

/** Opens every tab of the page in turn and checks each one like a page of its own. */
async function tabs(page: Page, where: string, narrow: boolean): Promise<string[]> {
  const problems: string[] = [];
  await settle(page);
  const names = (await page.locator('#main [role="tab"]').allTextContents())
    .map((name) => name.trim())
    .filter(Boolean)
    .slice(0, 12);
  for (const name of names) {
    const tab = page.locator("#main").getByRole("tab", { name, exact: true });
    if (!(await tab.isVisible().catch(() => false))) continue;
    await tab.scrollIntoViewIfNeeded().catch(() => undefined);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    problems.push(...(await check(page, `${where} [${name}]`, narrow)));
  }
  return problems;
}

async function hrefs(page: Page, selector: string): Promise<string[]> {
  return page
    .locator(selector)
    .evaluateAll((links) =>
      links.map((a) => a.getAttribute("href") ?? "").filter((href) => href.startsWith("/")),
    );
}

async function walk(browser: Browser, role: string, width: number): Promise<void> {
  const context = await browser.newContext({ viewport: { width, height: 812 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const consoleProblems: string[] = [];
  watch(page, consoleProblems);
  await signInOk(page, `${role}@example.invalid`, false);
  await settle(page);
  const found: string[] = [];
  const narrow = width <= 480;
  await openDrawer(page);
  const nav = await hrefs(page, 'nav[aria-label="Main navigation"] a');
  const problems: string[] = [];
  expect(nav.length, `${role} has a navigation`).toBeGreaterThan(0);
  for (const href of nav) {
    await openDrawer(page);
    const before = await title(page);
    await revealLink(page, href);
    await page.locator(`nav[aria-label="Main navigation"] a[href="${href}"]`).click();
    await expect(page).toHaveURL(
      new RegExp(`${href === "/" ? "/$" : href.replace(/\//g, "\\/")}(\\?.*)?$`),
    );
    await closedDrawer(page);
    await newPage(page, before);
    found.push(href);
    problems.push(...(await check(page, `${role} ${width}px ${href}`, narrow)));
    problems.push(...(await tabs(page, `${role} ${width}px ${href}`, narrow)));
    if (href === "/employees") {
      // The first profile of the list, with all of its tabs (the tabs depend on rights too).
      const first = page.locator("#main table a[href^='/employees/']").first();
      if (await first.count()) {
        const beforeProfile = await title(page);
        await first.click();
        await newPage(page, beforeProfile);
        problems.push(...(await check(page, `${role} ${width}px profile`, narrow)));
        problems.push(...(await tabs(page, `${role} ${width}px profile`, narrow)));
      }
    }
  }
  // The account menu (and the notification bell, a link of the top bar).
  const bell = page.locator('.topbar a[href="/notifications"]');
  if (await bell.count()) {
    await bell.first().click();
    problems.push(...(await check(page, `${role} ${width}px /notifications`, narrow)));
  }
  await page.getByRole("button", { name: "Account menu" }).click();
  const account = await hrefs(page, '[role="menu"] a[role="menuitem"]');
  await page.keyboard.press("Escape");
  expect(account, `${role} account menu`).toContain("/account");
  for (const href of account) {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.locator(`[role="menu"] a[href="${href}"]`).click();
    problems.push(...(await check(page, `${role} ${width}px ${href}`, narrow)));
  }
  expect(problems, `${role} at ${width}px opened ${found.length} entries`).toEqual([]);
  expect(consoleProblems, "console errors").toEqual([]);
  await context.close();
}

/** The Org chart, Departments and Branches pages share one "Organization" menu entry. */
function expectOneOrganizationEntry(links: string[]) {
  const entries = links.filter((h) => ["/org-chart", "/departments", "/branches"].includes(h));
  expect(entries, "one Organization entry").toHaveLength(1);
}

test.describe("every menu entry opens a page", () => {
  test.setTimeout(300_000);
  for (const role of ROLES) {
    test(`${role} at 375px`, async ({ browser }) => {
      await walk(browser, role, 375);
    });
    if (WIDE.has(role)) {
      test(`${role} at 1366px`, async ({ browser }) => {
        await walk(browser, role, 1366);
      });
    }
  }
});

// Menus by need (PO plan 2026-12-19): a person whose rights stop at their own record has a short
// menu; managers and administrators keep the full one. Menus only hide: the server decides.
const HIDDEN_FROM_STAFF = [
  "/employees",
  "/org-chart",
  "/departments",
  "/branches",
  "/reports",
  "/leave/team",
  "/leave/report",
  "/leave/settings",
  "/attendance/team",
  "/attendance/report",
  "/attendance/settings",
  "/payroll/runs",
  "/payroll/settings",
  "/requisitions/team",
  "/tasks/team",
  "/forms/manage",
  "/finance/expenses/team",
  "/finance/budgets",
  "/finance/settings",
  "/sales/settings",
  "/organization",
  "/users",
  "/roles",
  "/modules",
  "/audit",
  "/login-history",
  "/settings/hr",
  "/settings/approvals",
  "/settings/jobs",
];

test.describe("the menu by need", () => {
  async function menu(browser: Browser, role: string): Promise<{ links: string[]; page: Page }> {
    const context = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const page = await context.newPage();
    watch(page, []);
    await signInOk(page, `${role}@example.invalid`, false);
    await settle(page);
    return { links: await hrefs(page, 'nav[aria-label="Main navigation"] a'), page };
  }

  test("an ordinary employee has the short menu", async ({ browser }) => {
    const { links, page } = await menu(browser, "role-staff");
    for (const href of HIDDEN_FROM_STAFF) expect(links, href).not.toContain(href);
    for (const href of ["/", "/leave", "/attendance", "/messaging", "/announcements"])
      expect(links, href).toContain(href);
    // The own HR record is in My profile (account menu), not in the sidebar.
    expect(links, "/my-hr").not.toContain("/my-hr");
    await expect(page.getByRole("button", { name: "Settings" })).toHaveCount(0);
    // The top bar shortcuts and the bell stand beside the account menu.
    await expect(page.locator('.topbar a[href="/messaging"]')).toBeVisible();
    // Announcements are in the bell now, not a separate top-bar link.
    await expect(page.locator('.topbar a[href="/announcements"]')).toHaveCount(0);
    // A hidden page still opens when the server allows it (the menu only hides).
    await page.goto("/departments");
    await expect(page.locator("#main h1").first()).toBeVisible();
    await page.context().close();
  });

  for (const role of ["role-linemanager", "role-head", "role-hr", "role-admin"]) {
    test(`${role} keeps the full menu`, async ({ browser }) => {
      const { links, page } = await menu(browser, role);
      if (role === "role-admin") {
        for (const href of ["/users", "/roles", "/modules", "/audit"])
          expect(links, href).toContain(href);
        expectOneOrganizationEntry(links);
        await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
      } else {
        for (const href of ["/employees", "/leave/team"]) expect(links, href).toContain(href);
        expectOneOrganizationEntry(links);
      }
      await page.context().close();
    });
  }

  test("groups open and close with their buttons and are remembered", async ({ browser }) => {
    const { page } = await menu(browser, "role-linemanager");
    const group = page.getByRole("button", { name: "Time off", exact: true });
    await expect(group).toHaveAttribute("aria-expanded", "false");
    await group.click();
    await expect(group).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("link", { name: "My leave", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Time off", exact: true })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.context().close();
  });

  test("the sidebar closes from the top button, opens a flyout on hover, stays closed and opens with the shortcut", async ({
    browser,
  }) => {
    const { page } = await menu(browser, "role-linemanager");
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.getByRole("button", { name: "Close sidebar" }).click();
    const rail = page.getByRole("button", { name: "Time off", exact: true });
    await expect(page.getByRole("button", { name: "Open sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(rail).toBeVisible();
    await expect(page.locator(".sidebar")).toHaveCSS("width", "60px");
    await rail.hover();
    await expect(rail).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("link", { name: "My leave", exact: true }).click();
    await expect(page).toHaveURL(/\/leave$/);
    await expect(page.locator("#main h1").first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Open sidebar" })).toBeVisible();
    await expect(page.locator(".sidebar")).toHaveCSS("width", "60px");
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await expect(page.getByRole("button", { name: "Close sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(page.locator(".sidebar")).toHaveCSS("width", "240px");
    await page.context().close();
  });
});

// Access step 3: a ready-made level from the template list, copying a level, and who holds it.
// Modules are all on here (the beforeAll above), so "payroll is not in the menu" means the
// Auditor level really holds no payroll right.
test("an Owner adds the Auditor level, gives it away, and the person can read but not change", async ({
  browser,
}) => {
  const run = Date.now().toString(36);
  const name = `Auditor ${run}`;
  const owner = await browser.newContext();
  const ownerPage = await owner.newPage();
  await signInOk(ownerPage, "owner@example.invalid");
  await ownerPage.goto("/roles");
  await ownerPage.getByRole("button", { name: "Add a ready-made level" }).click();
  const dialog = ownerPage.getByRole("dialog");
  await expect(dialog.getByText("Payroll Officer")).toBeVisible();
  await dialog.getByRole("button", { name: "Add this level: Auditor" }).click();
  await dialog.getByLabel("Name of the new level").fill(name);
  await dialog.getByRole("button", { name: "Add this level", exact: true }).click();
  await expect(ownerPage.getByRole("heading", { name, level: 1 })).toBeVisible();

  // Give it to an account (the whole company: the Auditor reads everywhere).
  await ownerPage.goto("/users");
  await ownerPage.getByLabel("Search", { exact: true }).fill("audit.user@");
  await ownerPage.getByRole("link", { name: "audit.user@example.invalid" }).click();
  await ownerPage.getByRole("combobox", { name: "Access level", exact: true }).click();
  await ownerPage
    .getByRole("listbox", { name: "Access level", exact: true })
    .getByRole("option", { name })
    .click();
  const whole = ownerPage.getByRole("radio", { name: "The whole company" });
  if (await whole.count()) await whole.check();
  await ownerPage.getByRole("button", { name: "Give access level" }).click();
  await expect(ownerPage.getByRole("row", { name: new RegExp(name) })).toBeVisible();
  // Everything this person can do, listed with the level each right comes from.
  await expect(ownerPage.getByRole("heading", { name: "Everything they can do" })).toBeVisible();
  await expect(ownerPage.getByText(`From: ${name} (organization)`).first()).toBeVisible();

  // The level lists its holder.
  await ownerPage.goto("/roles");
  await ownerPage.getByRole("link", { name: new RegExp(name) }).click();
  await ownerPage.getByRole("tab", { name: "People with this level" }).click();
  await expect(ownerPage.getByText("audit.user@example.invalid")).toBeVisible();
  await owner.close();

  // The Auditor reads reports and people, and finds nothing to change or approve.
  const auditor = await browser.newContext();
  const page = await auditor.newPage();
  await signInOk(page, "audit.user@example.invalid");
  const nav = page.locator('nav[aria-label="Main navigation"]');
  await expect(nav.getByRole("link", { name: "Reports", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: /payroll/i })).toHaveCount(0);
  await page.goto("/reports");
  await expect(page.locator("#main h1").first()).toBeVisible();
  await expect(page.getByText("Page not found")).toHaveCount(0);
  await page.goto("/employees");
  await expect(page.locator("#main table tbody tr").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Add employee/ })).toHaveCount(0);
  await page.locator("#main table a[href^='/employees/']").first().click();
  await expect(page.locator("#main h1").first()).toBeVisible();
  for (const label of ["Edit", "Transfer", "Deactivate", "Approve", "Reject"])
    await expect(page.getByRole("button", { name: label, exact: true })).toHaveCount(0);
  await page.goto("/payroll");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await auditor.close();
});

test("an Owner copies a level and sees who holds the original", async ({ browser }) => {
  const run = Date.now().toString(36);
  const copy = `Line Manager CTG ${run}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInOk(page, "owner@example.invalid");
  await page.goto("/roles");
  await page.getByRole("link", { name: /Level Line Manager/ }).click();
  await expect(page.getByRole("heading", { name: "Level Line Manager", level: 1 })).toBeVisible();

  // Who holds the original: the seeded account, with a link to its access.
  await page.getByRole("tab", { name: "People with this level" }).click();
  await expect(page.getByText(/role-linemanager@example\.invalid/)).toBeVisible();
  await expect(page.locator("#main table tbody a[href*='tab=access']").first()).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Copy this level" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Name of the copy")).toHaveValue("Copy of Level Line Manager");
  await dialog.getByLabel("Name of the copy").fill(copy);
  await dialog.getByRole("button", { name: "Make a copy" }).click();
  await expect(page.getByRole("heading", { name: copy, level: 1 })).toBeVisible();
  // Same rights, nobody holds the copy yet.
  await page.locator('details[data-module="people"] > summary').click();
  await expect(page.getByRole("combobox", { name: "Reach of See employees" })).toHaveValue(
    "reports",
  );
  await page.getByRole("tab", { name: "People with this level" }).click();
  await expect(page.getByText("Nobody holds this level yet.")).toBeVisible();
  await context.close();
});
