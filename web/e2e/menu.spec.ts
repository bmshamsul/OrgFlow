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
    const tab = page.locator('#main [role="tab"]').filter({ hasText: name }).first();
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
  await signInOk(page, `${role}@example.invalid`);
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
