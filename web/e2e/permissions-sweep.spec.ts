import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { enableAllModules, signInOk } from "./fixtures";

// Permission sweep (PO 2026-12-22 21:25, kept as a permanent journey after the fixes). For one
// account per role it visits every menu entry, the first detail page and the first "new" page
// found on each list, and records
//  (a) every GET answered 401/403/404/500 while that page was open (a page must not fetch what
//      the person may not see), and
//  (b) the visible action controls (buttons, links that look like buttons, items of menus, tabs).
// It never clicks a mutating control. The test FAILS when
//  - any such GET failed on a reachable page, for any role, or
//  - a role shows an action whose label is on its deny list (derived from what the role's
//    permissions do not include), or the role's menu offers a page it must not reach.
// The record is written to PERM_SWEEP_OUT (default /tmp/perm-sweep.json) for the audit report.

const OUT = process.env.PERM_SWEEP_OUT ?? "/tmp/perm-sweep.json";

const ACCOUNTS: Array<[string, string]> = [
  ["staff", "role-staff"],
  ["line manager", "role-linemanager"],
  ["department head", "role-head"],
  ["branch manager", "role-branch"],
  ["hr", "role-hr"],
  ["payroll", "role-payroll"],
  ["finance", "role-finance"],
  ["sales", "role-sales"],
  ["management", "role-management"],
  ["administrator", "role-admin"],
  ["auditor", "audit.user"],
  ["owner", "owner"],
];

/** Actions a role must never see, by label (start of the control's name). The roles are the demo
 * levels of scripts/e2e-web.sh; a level that does not hold the permission never gets the control. */
const DENY: Record<string, RegExp> = {
  // Reads everything, changes nothing.
  auditor:
    /^(Edit|Delete|Approve|Reject|Pay\b|Transfer|Deactivate|Reactivate|Give access|Reset password|Sign out everywhere|Finalize|Publish|Calculate|Adjust|Assign|Change salary|Unlink|Link\b|Add |New |Create|Upload|Request)/,
  // Own-record work only.
  staff:
    /^(Transfer|Deactivate|Reactivate|Give access|Reset password|Sign out everywhere|Approve|Reject|Pay\b|Finalize|Publish|Calculate|Adjust|Change salary|Assign a salary|Unlink|Add employee|New user|Add level|Copy this level|Add department|Add branch|New department|New branch)/,
  // Installation management only: no business action (Administrator is not a data viewer).
  administrator:
    /^(Approve|Reject|Pay\b|Finalize|Publish|Calculate|Adjust|Change salary|Assign a salary|Request leave|New claim|New requisition|New quotation|New invoice|New customer)/,
};
/** Everybody who does not run payroll: nobody else changes a salary or closes a run. */
const NO_PAYROLL = /^(Change salary|Assign a salary|Finalize|Publish payslips|Calculate)/;
const NOT_PAYROLL = [
  "line manager",
  "department head",
  "branch manager",
  "hr",
  "finance",
  "sales",
  "auditor",
  "administrator",
  "staff",
];
/** Pages a role's menu must not offer. */
const NO_PAGES: Record<string, RegExp> = {
  staff:
    /^\/(employees|users|roles|organization|departments|branches|org-chart|audit|modules|reports|settings|login-history)(\/|$)|\/(team|report)(\/|$)/,
  administrator: /^\/(payroll\/(runs|inputs|imports|settings)|finance|sales|settings\/hr)(\/|$)/,
};

type Failure = { status: number; url: string };
type PageRecord = {
  role: string;
  path: string;
  title: string;
  actions: string[];
  menuItems: string[];
  tabs: string[];
  failures: Failure[];
};

const records: PageRecord[] = [];

function save(): void {
  fs.writeFileSync(OUT, JSON.stringify(records, null, 1));
}

/** The e2e world creates audit.user without a level; the ready-made Auditor level is given here. */
function giveAuditorLevel(): string {
  const code = [
    "from orgflow.modules.accounts.models import Role, User, UserRole",
    "from orgflow.modules.accounts import roles",
    "owner = User.objects.get(email='owner@example.invalid')",
    "role = Role.objects.filter(name='Auditor').first() or roles.create_from_template({'template': 'auditor'}, actor=owner)",
    "UserRole.objects.get_or_create(user=User.objects.get(email='audit.user@example.invalid'), role=role)",
    "print('AUDITOR=ok')",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
}

test.beforeAll(() => {
  fs.writeFileSync(OUT, "[]");
  records.length = 0;
  expect(enableAllModules()).toContain("LEFT=\n");
  expect(giveAuditorLevel()).toContain("AUDITOR=ok");
});

async function settle(page: Page): Promise<void> {
  await expect(page.locator("#main")).toBeVisible();
  await expect(page.locator("#main .skeleton, #main .skeleton-row")).toHaveCount(0, {
    timeout: 20_000,
  });
  await page.waitForLoadState("networkidle");
}

async function visibleTexts(page: Page, selector: string): Promise<string[]> {
  return page.locator(selector).evaluateAll((nodes) =>
    nodes
      .filter((n) => (n as HTMLElement).offsetParent !== null)
      .map((n) => {
        const el = n as HTMLElement;
        const label = el.getAttribute("aria-label") ?? el.textContent ?? "";
        return label.replace(/\s+/g, " ").trim();
      })
      .filter(Boolean),
  );
}

/** Opens "More actions" style menus (without choosing anything) and lists their items. */
async function menuItems(page: Page): Promise<string[]> {
  const items: string[] = [];
  const triggers = page.locator("#main button[aria-haspopup]");
  const count = Math.min(await triggers.count(), 6);
  for (let i = 0; i < count; i++) {
    const trigger = triggers.nth(i);
    if (!(await trigger.isVisible().catch(() => false))) continue;
    await trigger.click({ timeout: 3000 }).catch(() => undefined);
    items.push(...(await visibleTexts(page, '[role="menu"] [role="menuitem"]')));
    await page.keyboard.press("Escape");
  }
  return [...new Set(items)];
}

async function record(
  page: Page,
  role: string,
  path: string,
  failures: Failure[],
): Promise<PageRecord> {
  await settle(page).catch(() => undefined);
  const title =
    (await page
      .locator("#main h1")
      .first()
      .textContent({ timeout: 3000 })
      .catch(() => "")) ?? "";
  const entry: PageRecord = {
    role,
    path,
    title: title.trim(),
    actions: [
      ...new Set([
        ...(await visibleTexts(page, "#main button:not([role=tab]):not([aria-haspopup])")),
        ...(await visibleTexts(page, "#main a.button")),
        ...(await visibleTexts(page, "#main .icon-button")),
      ]),
    ],
    menuItems: await menuItems(page),
    tabs: await visibleTexts(page, '#main [role="tab"]'),
    failures: [...failures],
  };
  records.push(entry);
  save();
  return entry;
}

async function hrefs(page: Page, selector: string): Promise<string[]> {
  return page
    .locator(selector)
    .evaluateAll((links) =>
      links.map((a) => a.getAttribute("href") ?? "").filter((href) => href.startsWith("/")),
    );
}

async function openDrawer(page: Page): Promise<void> {
  const open = page.locator('button.topbar-menu[aria-expanded="false"]');
  if (await open.isVisible()) await open.click();
}

async function sweep(browser: Browser, role: string, email: string): Promise<string[]> {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  let failures: Failure[] = [];
  let recording = false;
  page.on("response", (response) => {
    if (!recording) return;
    const url = response.url();
    if (!url.includes("/api/") || response.request().method() !== "GET") return;
    const status = response.status();
    if ([401, 403, 404, 500].includes(status) || status >= 500)
      failures.push({ status, url: url.replace(/^https?:\/\/[^/]+/, "") });
  });
  await signInOk(page, `${email}@example.invalid`, true);
  await settle(page);
  await openDrawer(page);
  const nav = [...new Set(await hrefs(page, 'nav[aria-label="Main navigation"] a'))];
  expect(nav.length, `${role} has a navigation`).toBeGreaterThan(0);
  recording = true;
  const problems: string[] = [];
  const noPages = NO_PAGES[role];
  if (noPages) {
    for (const href of nav) if (noPages.test(href)) problems.push(`menu offers ${href}`);
  }

  const visit = async (path: string): Promise<PageRecord | null> => {
    failures = [];
    await page.goto(path);
    await expect(page.locator("#main")).toBeVisible({ timeout: 15_000 });
    return record(page, role, path, failures);
  };

  const seen = new Set<string>();
  for (const href of [...nav, "/account", "/notifications"]) {
    if (seen.has(href)) continue;
    seen.add(href);
    await visit(href);
    if (href === "/") continue;
    // First detail page and first "new" page offered by this list.
    const links = [...new Set(await hrefs(page, `#main a[href^="${href}/"]`))];
    const detail = links.find((l) => !/\/(new|edit)(\/|$|\?)/.test(l));
    const create = links.find((l) => /\/new(\/|$|\?)/.test(l));
    for (const next of [detail, create]) {
      if (!next || seen.has(next)) continue;
      seen.add(next);
      await visit(next);
      // Each tab of a detail page loads its own data.
      const tabNames = await visibleTexts(page, '#main [role="tab"]');
      for (const name of tabNames.slice(0, 12)) {
        const tab = page.locator("#main").getByRole("tab", { name, exact: true });
        if (!(await tab.isVisible().catch(() => false))) continue;
        failures = [];
        await tab.click().catch(() => undefined);
        await record(page, role, `${next} [tab ${name}]`, failures);
      }
    }
  }
  await context.close();
  const deny = [DENY[role], NOT_PAYROLL.includes(role) ? NO_PAYROLL : undefined];
  for (const entry of records.filter((r) => r.role === role)) {
    for (const f of entry.failures)
      problems.push(`${entry.path}: GET ${f.url} answered ${f.status}`);
    for (const label of [...entry.actions, ...entry.menuItems])
      for (const rule of deny)
        if (rule?.test(label)) problems.push(`${entry.path}: shows "${label}"`);
  }
  return problems;
}

test.describe("permission sweep", () => {
  test.setTimeout(900_000);
  for (const [role, email] of ACCOUNTS) {
    test(`permission sweep: ${role}`, async ({ browser }) => {
      const problems = await sweep(browser, role, email);
      expect(
        problems,
        `${role}: pages fetch only what they may and show only allowed actions`,
      ).toEqual([]);
    });
  }
});
