import { execFileSync } from "node:child_process";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test as base, type Browser, type Locator, type Page } from "@playwright/test";

export const PASSWORD = process.env.E2E_PASSWORD ?? "";

// Chromium logs every non-2xx API answer as a console error ("Failed to load resource"). The
// journeys provoke 401/403/404/409 on purpose, so those lines are expected; anything else is not.
const EXPECTED =
  /Failed to load resource: the server responded with a status of (400|401|403|404|409)/;

export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      watch(page, problems);
      await use(problems);
      expect(problems, "console errors, page errors or CSP violations").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export function watch(page: Page, problems: string[]): void {
  page.on("console", (message) => {
    if (message.type() === "error" && !EXPECTED.test(message.text())) problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(String(error)));
}

export async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Opens every collapsed menu group (they start closed; the menu tests cover the closing). */
export async function expandNav(page: Page): Promise<void> {
  await page.evaluate(() =>
    document
      .querySelectorAll<HTMLElement>(
        'nav[aria-label="Main navigation"] button[aria-expanded="false"]',
      )
      .forEach((button) => button.click()),
  );
}

export async function signInOk(page: Page, email: string, expand = true): Promise<void> {
  await signIn(page, email);
  // Below 960px the navigation is an off-canvas drawer: present in the page, not on screen.
  // (A closed drawer is hidden from assistive technology, so look for the element itself.)
  await expect(page.locator('nav[aria-label="Main navigation"]')).toBeAttached();
  await expect(page.locator("#main")).toBeVisible();
  if (expand) await expandNav(page);
}

export async function signedInPage(
  browser: Browser,
  email: string,
  problems: string[],
): Promise<Page> {
  // Location is allowed and fixed (the check-in area of the attendance journey), so a check-in
  // sends a position instead of waiting for a permission question nobody answers in a test.
  const context = await browser.newContext({
    permissions: ["geolocation"],
    geolocation: { latitude: 23.8103, longitude: 90.4125, accuracy: 20 },
  });
  const page = await context.newPage();
  watch(page, problems);
  await signInOk(page, email);
  return page;
}

export async function expectAccessible(page: Page): Promise<void> {
  // Playwright's Firefox build (159.0, Playwright 1.65.2) cannot run axe on every state of the app:
  // its content process dies with SIGSEGV ("Page crashed") once a key was typed into a search field
  // of the page and axe runs afterwards (People search; the two-step set-up page crashes on the next
  // fill). Not a rule, a viewport, a CSS or a DOM problem; a reload of the page clears it. Details
  // and the 2026-12-25 investigation: docs/planning/ui-review-2026-12-24.md (M15). The checks run in
  // Chromium and WebKit instead.
  if (page.context().browser()?.browserType().name() === "firefox") return;
  // A toast fades in over 200 ms and axe would measure its colours mid-fade: let finite animations end.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .every((a) => a.playState !== "running"),
  );
  // The target-size rule counts a control as "obscured" when the page is scrolled so that the sticky
  // top bar covers part of it; that is scrolling, not a small target. Check from the top of the page
  // (axe still reads everything below the fold).
  await page.evaluate(() => window.scrollTo(0, 0));
  // WCAG 2.2 AA is always on (UI review M15; it adds the 24 px target size rule). E2E_AXE_STRICT=1
  // adds the best-practice rules on top.
  const strict = process.env.E2E_AXE_STRICT === "1" ? ["best-practice"] : [];
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", ...strict])
    .analyze();
  const found = results.violations.map(
    (v) =>
      `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} (${n.failureSummary ?? ""})`).join(", ")}`,
  );
  // E2E_AXE_COLLECT=<file> writes every finding there and does not fail: used once to list what a
  // new rule set reports across all journeys before fixing it.
  const collect = process.env.E2E_AXE_COLLECT;
  if (collect) {
    const { appendFileSync } = await import("node:fs");
    for (const v of results.violations)
      for (const n of v.nodes)
        appendFileSync(
          collect,
          `${JSON.stringify({ url: new URL(page.url()).pathname, id: v.id, target: n.target.join(" "), html: n.html.slice(0, 160), why: n.failureSummary })}\n`,
        );
    return;
  }
  expect(found).toEqual([]);
}

/** Opens the drawer first when the layout is narrow. */
export async function openNavigation(page: Page): Promise<void> {
  const open = page.getByRole("button", { name: "Open menu" });
  if (await open.isVisible()) await open.click();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
}

/** Opens the "More actions" menu of a record page and picks one item. */
export async function chooseAction(page: Page, item: string): Promise<void> {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** The three pages one "Organization" menu entry gathers (it opens the first the person may). */
const ORGANIZATION_TABS: Record<string, string> = {
  "Org chart": "/org-chart",
  Departments: "/departments",
  Branches: "/branches",
};

/** The menu link of an entry; "Organization" alone is the settings page under Settings. */
function navLink(page: Page, name: string): Locator {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  if (name in ORGANIZATION_TABS)
    return nav.locator('a[href="/org-chart"], a[href="/departments"], a[href="/branches"]').first();
  if (name === "Organization") return nav.locator('a[href="/organization"]');
  return nav.getByRole("link", { name, exact: true });
}

/** Opens the menu group of an entry when the group is collapsed (groups start closed). */
export async function revealNav(page: Page, name: string): Promise<void> {
  await openNavigation(page);
  const link = navLink(page, name);
  const toggle = page
    .locator('nav[aria-label="Main navigation"] .nav-group')
    .filter({
      has: page.locator("a", {
        hasText: new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\d*$`),
      }),
    })
    .locator('button[aria-expanded="false"]')
    .first();
  // The entry shows in an open group, or its closed group shows a button (a module that has just
  // been switched on appears only after the session reloads).
  await expect(link.or(toggle)).toBeVisible();
  if (!(await link.isVisible())) await toggle.click();
}

export async function goTo(page: Page, name: string): Promise<void> {
  const tab = ORGANIZATION_TABS[name];
  if (tab && new URL(page.url()).pathname === tab) return;
  await revealNav(page, name);
  await navLink(page, name).click();
  if (tab) {
    // The merged entry opens one of the three pages; its tab bar leads to the one asked for.
    const bar = page.getByRole("navigation", { name: "Organization", exact: true });
    await expect(bar).toBeVisible();
    if (new URL(page.url()).pathname !== tab)
      await bar.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${tab}$`));
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
  }
}

/** Chooses an option of a searchable list: open it, optionally type to filter, click the option. */
export async function pick(
  scope: Page | Locator,
  label: string,
  option?: string | RegExp,
  search?: string,
): Promise<void> {
  const page = "page" in scope ? scope.page() : scope;
  const box = scope.getByRole("combobox", { name: label, exact: true });
  await box.click();
  if (search !== undefined) await box.fill(search);
  const options = page.getByRole("listbox", { name: label, exact: true }).getByRole("option");
  await (option ? options.filter({ hasText: option }) : options).first().click();
}

/**
 * Runs the queued background jobs once. The journeys start no worker (so a seeded failed job stays
 * put); a journey that needs a job done (publishing payslips) calls this. The database role is the
 * runtime one, like the production worker; the rest of the environment comes from scripts/e2e-web.sh.
 */
export function runQueuedJobs(): string {
  return execFileSync("uv", ["run", "python", "manage.py", "jobs_worker", "--once"], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
}

/**
 * Issues a DRAFT invoice as if it had been issued ``daysAgo`` days ago (number, issue and due date in
 * one UPDATE, the way the demo seed does). The screens cannot do this: they always issue today, and
 * the database refuses any change to an invoice once it is issued. Returns the invoice number.
 */
export function issueInThePast(invoiceId: string, daysAgo: number): string {
  const code = [
    "import os, datetime as dt",
    "from django.db import transaction",
    "from orgflow.common import clock",
    "from orgflow.modules.sales import base",
    "from orgflow.modules.sales.models import Invoice, SalesSettings",
    "with transaction.atomic():",
    "    inv = Invoice.objects.select_for_update().get(pk=os.environ['E2E_INVOICE_ID'])",
    "    assert inv.status == 'draft', inv.status",
    "    issued = base.today() - dt.timedelta(days=int(os.environ['E2E_DAYS_AGO']))",
    "    row = SalesSettings.objects.get(key='default')",
    "    number = base.formatted(row.invoice_prefix, issued.year, base.next_sequence('INV', issued.year), row.number_width)",
    "    Invoice.objects.filter(pk=inv.pk).update(number=number, status='issued', issue_date=issued, due_date=issued + dt.timedelta(days=inv.payment_terms_days), issued_at=clock.now(), issued_by=inv.created_by)",
    "    print('NUMBER=' + number)",
  ].join("\n");
  const out = execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: {
      ...process.env,
      ORGFLOW_DB_USER: "orgflow_app",
      E2E_INVOICE_ID: invoiceId,
      E2E_DAYS_AGO: String(daysAgo),
    },
    encoding: "utf8",
  });
  const match = /NUMBER=(\S+)/.exec(out);
  if (!match?.[1]) throw new Error(`no invoice number in: ${out}`);
  return match[1];
}

/**
 * Switches every available optional module on (the journeys that need a module do it through the
 * screen; the menu journey needs all of them at once, so it runs after those and does this directly).
 */
export function enableAllModules(): string {
  const code = [
    "from orgflow.modules.audit.interface import SYSTEM_ACTOR",
    "from orgflow.modules.modules import interface as registry",
    "from orgflow.modules.modules import services",
    "pending = [m.key for m in registry.current().registry if m.kind == 'optional' and m.available]",
    "for _ in range(5):",
    "    left = []",
    "    for key in pending:",
    "        try:",
    "            services.set_module(key, True, actor=SYSTEM_ACTOR)",
    "        except Exception as error:",
    "            if 'already enabled' not in str(error):",
    "                left.append(key)",
    "    pending = left",
    "print('LEFT=' + ','.join(pending))",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
}

/**
 * A finalized payroll run of THIS month for four people of one department, written directly (the
 * payroll screens cannot finalize without the second person and a worker, and the overview journey
 * only needs the totals). Idempotent. Runs after the payroll journeys, so it cannot disturb them.
 */
export function seedPayrollCost(): string {
  const python = [
    "from decimal import Decimal",
    "from django.db import transaction",
    "from orgflow.modules.organization.interface import organization_today",
    "from orgflow.modules.payroll.models import EmployeeSalary, PayrollPeriod, PayrollRun, RunLine, SalaryStructure",
    "from orgflow.modules.people.models import Employee",
    "today = organization_today()",
    "with transaction.atomic():",
    "    period, _ = PayrollPeriod.objects.get_or_create(year=today.year, month=today.month)",
    "    if not PayrollRun.objects.filter(period=period).exists():",
    "        structure, _ = SalaryStructure.objects.get_or_create(name='E2E overview')",
    "        run = PayrollRun.objects.create(period=period, status='draft', currency='USD')",
    "        people = list(Employee.objects.filter(status='active', department__isnull=False).order_by('employee_code')[:4])",
    "        assert len(people) == 4, len(people)",
    "        for person in people:",
    "            salary = EmployeeSalary.objects.filter(employee=person, effective_to__isnull=True).first()",
    "            if salary is None:",
    "                salary = EmployeeSalary.objects.create(employee=person, structure=structure, basic=Decimal('50000'), effective_from=today.replace(day=1))",
    "            RunLine.objects.create(run=run, employee=person, salary=salary, gross=Decimal('60000'), deductions=Decimal('5000'), net=Decimal('55000'), employee_code=person.employee_code, employee_name=person.full_name, department_id=person.department_id, department_name=person.department.name, branch_id=person.branch_id, branch_name=person.branch.name if person.branch_id else '')",
    "        PayrollRun.objects.filter(pk=run.pk).update(status='finalized', employee_count=4, total_gross=Decimal('240000'), total_deductions=Decimal('20000'), total_net=Decimal('220000'))",
    "        PayrollPeriod.objects.filter(pk=period.pk).update(status='finalized')",
    "print('SEEDED')",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", python], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
}

/**
 * Records a payment method for two people, written directly (the screens ask for a second person's
 * approval and the journeys only need the result): ``wallet`` is paid through the bKash provider,
 * ``bank`` through a bank. Both providers are made by the journey through the settings screen.
 */
export function seedPaymentMethods(walletEmployeeId: string, bankEmployeeId: string): string {
  const python = [
    "import os, datetime as dt",
    "from orgflow.modules.payroll.models import EmployeePaymentMethod, PaymentInstitution",
    "wallet = PaymentInstitution.objects.get(kind='wallet', name='bKash')",
    "bank, _ = PaymentInstitution.objects.get_or_create(kind='bank', name='E2E Bank')",
    "start = dt.date(2020, 1, 1)",
    "EmployeePaymentMethod.objects.get_or_create(employee_id=os.environ['E2E_WALLET'], defaults=dict(kind='mobile_wallet', institution=wallet, wallet_number='+8801700000001', account_name='E2E Wallet', effective_from=start))",
    "EmployeePaymentMethod.objects.get_or_create(employee_id=os.environ['E2E_BANK'], defaults=dict(kind='bank', institution=bank, account_name='E2E Bank holder', account_number='0000-DEMO-2222', effective_from=start))",
    "print('SEEDED')",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", python], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: {
      ...process.env,
      ORGFLOW_DB_USER: "orgflow_app",
      E2E_WALLET: walletEmployeeId,
      E2E_BANK: bankEmployeeId,
    },
    encoding: "utf8",
  });
}

/**
 * A very late day of one person, written directly: a shift of 09:00 to 18:00 for the days before
 * today (the journey assigns the person a shift from today on) and a record that starts at 10:45
 * and ends at 18:00 on ``day`` (YYYY-MM-DD, a weekday in the past). Idempotent.
 */
export function seedVeryLateDay(email: string, day: string): string {
  const code = [
    "import os, datetime as dt",
    "from orgflow.modules.accounts.models import User",
    "from orgflow.modules.attendance import config, timeutil",
    "from orgflow.modules.attendance.models import AttendanceRecord, Shift",
    "from orgflow.modules.audit.interface import SYSTEM_ACTOR",
    "person = User.objects.get(email=os.environ['E2E_EMAIL']).employee",
    "day = dt.date.fromisoformat(os.environ['E2E_DAY'])",
    "shift = Shift.objects.filter(name='E2E policy').first() or config.create_shift({'name': 'E2E policy', 'start_time': '09:00', 'end_time': '18:00', 'break_minutes': 60}, actor=SYSTEM_ACTOR)",
    "try:",
    "    config.assign_shift({'employee_id': str(person.pk), 'shift_id': str(shift.pk), 'valid_from': '2000-01-01', 'valid_to': (timeutil.today() - dt.timedelta(days=1)).isoformat()}, actor=SYSTEM_ACTOR)",
    "except Exception as error:",
    "    print('ASSIGN=' + type(error).__name__)",
    "start = timeutil.at_local(day, dt.time(10, 45))",
    "end = timeutil.at_local(day, dt.time(18, 0))",
    "if not AttendanceRecord.objects.filter(employee=person, work_date=day).exists():",
    "    AttendanceRecord.objects.create(employee=person, work_date=day, check_in_at=start, check_out_at=end, source='mobile', received_at=start, out_received_at=end, late=True)",
    "print('SEEDED')",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app", E2E_EMAIL: email, E2E_DAY: day },
    encoding: "utf8",
  });
}

/**
 * A person who is about to leave, written directly: an active employee with a salary (the first
 * active structure) and a laptop on loan, no sign-in account and nobody reporting to them. The
 * screens would need a second person for the salary and several steps for the laptop; the journey
 * is about the exit and the final settlement. Returns ``{id, name, code}``.
 */
export function seedLeaver(suffix: string): { id: string; name: string; code: string } {
  const code = [
    "import os, json, datetime as dt",
    "from orgflow.modules.people.interface import create_employee, employees",
    "from orgflow.modules.payroll.models import EmployeeSalary, SalaryStructure",
    "from orgflow.modules.hr.models import EmployeeEquipment",
    "base = next(e for e in employees() if e.department_id and e.branch_id)",
    "person = create_employee({'first_name': 'Leaver', 'last_name': os.environ['E2E_SUFFIX'], 'job_title': 'Analyst', 'department_id': base.department_id, 'branch_id': base.branch_id, 'joined_on': '2020-01-01'})",
    "structure = SalaryStructure.objects.filter(is_active=True).order_by('created_at').first()",
    "EmployeeSalary.objects.create(employee=person, structure=structure, basic='30000.00', effective_from=dt.date(2020, 1, 1))",
    "EmployeeEquipment.objects.create(employee=person, kind='laptop', make_model='Dell Latitude 5440', serial_or_tag='LV-' + os.environ['E2E_SUFFIX'], issued_on=dt.date(2020, 1, 2), condition='good')",
    "print('LEAVER=' + json.dumps({'id': str(person.pk), 'name': person.full_name, 'code': person.employee_code}))",
  ].join("\n");
  const out = execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app", E2E_SUFFIX: suffix },
    encoding: "utf8",
  });
  const match = /LEAVER=(\{.*\})/.exec(out);
  if (!match?.[1]) throw new Error(`no leaver in: ${out}`);
  return JSON.parse(match[1]) as { id: string; name: string; code: string };
}

/**
 * Recruitment journeys: switches every module on, makes a default onboarding checklist and a
 * published opening in an existing department and office, and returns its link name (slug). Idempotent: a second call returns the same opening.
 */
export function seedRecruitment(): string {
  const code = [
    "from orgflow.modules.audit.interface import SYSTEM_ACTOR",
    "from orgflow.modules.accounts.models import User",
    "from orgflow.modules.hr import onboarding",
    "from orgflow.modules.hr.models import OnboardingTemplate",
    "from orgflow.modules.modules import interface as registry, services",
    "from orgflow.modules.organization.models import Branch, Department",
    "from orgflow.modules.recruitment import openings",
    "from orgflow.modules.recruitment.models import JobOpening",
    "for m in [m.key for m in registry.current().registry if m.kind == 'optional' and m.available]:",
    "    try:",
    "        services.set_module(m, True, actor=SYSTEM_ACTOR)",
    "    except Exception:",
    "        pass",
    "if not OnboardingTemplate.objects.filter(name='E2E welcome').exists():",
    "    onboarding.create_template({'name': 'E2E welcome', 'is_default': True, 'tasks': [{'title': 'Prepare the laptop', 'assignee_rule': 'hr', 'due_offset_days': 0}]})",
    "found = JobOpening.objects.filter(title='E2E Service Engineer').first()",
    "if found is None:",
    "    user = User.objects.get(email='recruiter@example.invalid')",
    "    department = Department.objects.filter(is_active=True).order_by('name').first()",
    "    branch = Branch.objects.filter(is_active=True).order_by('name').first()",
    "    made = openings.create_opening({'title': 'E2E Service Engineer', 'department_id': str(department.pk), 'branch_id': str(branch.pk), 'description': 'Install and repair **machines**.', 'requirements': 'A diploma.', 'location_text': 'Dhaka', 'salary_min': '40000', 'salary_max': '60000', 'currency': 'BDT'}, user=user)",
    "    openings.publish(made.pk, user=user)",
    "    found = JobOpening.objects.get(pk=made.pk)",
    "print('SLUG=' + found.slug)",
  ].join("\n");
  const out = execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
  const match = /SLUG=(\S+)/.exec(out);
  if (!match?.[1]) throw new Error(`no opening link in: ${out}`);
  return match[1];
}

/**
 * Performance journeys: switches the Performance module on (the screens for it need nothing else)
 * and returns the name of the employee behind employee@ (the review's person). Idempotent.
 */
export function seedPerformance(): string {
  const code = [
    "from orgflow.modules.audit.interface import SYSTEM_ACTOR",
    "from orgflow.modules.accounts.models import User",
    "from orgflow.modules.modules import services",
    "try:",
    "    services.set_module('performance', True, actor=SYSTEM_ACTOR)",
    "except Exception as error:",
    "    if 'already enabled' not in str(error):",
    "        raise",
    "print('EMPLOYEE=' + User.objects.get(email='employee@example.invalid').employee.full_name)",
  ].join("\n");
  const out = execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
  const match = /EMPLOYEE=(.+)/.exec(out);
  if (!match?.[1]) throw new Error(`no employee name in: ${out}`);
  return match[1].trim();
}

/**
 * Training journeys: switches the Training module on and returns the names of the employees behind
 * employee@ and manager@ (the requester, and the person HR puts on a waiting list). Idempotent.
 */
export function seedTraining(): { employee: string; manager: string } {
  const code = [
    "from orgflow.modules.audit.interface import SYSTEM_ACTOR",
    "from orgflow.modules.accounts.models import User",
    "from orgflow.modules.modules import services",
    "try:",
    "    services.set_module('training', True, actor=SYSTEM_ACTOR)",
    "except Exception as error:",
    "    if 'already enabled' not in str(error):",
    "        raise",
    "print('EMPLOYEE=' + User.objects.get(email='employee@example.invalid').employee.full_name)",
    "print('MANAGER=' + User.objects.get(email='manager@example.invalid').employee.full_name)",
  ].join("\n");
  const out = execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app" },
    encoding: "utf8",
  });
  const employee = /EMPLOYEE=(.+)/.exec(out)?.[1]?.trim();
  const manager = /MANAGER=(.+)/.exec(out)?.[1]?.trim();
  if (!employee || !manager) throw new Error(`no names in: ${out}`);
  return { employee, manager };
}

/**
 * Moves the sessions of a course into the past (started two hours ago, ended an hour ago), written
 * directly: the screens schedule only what lies ahead, and attendance and completion can be
 * recorded only once a session has started.
 */
export function moveTrainingSessionToPast(courseTitle: string): string {
  const code = [
    "import os, datetime as dt",
    "from orgflow.common import clock",
    "from orgflow.modules.training.models import Session",
    "now = clock.now()",
    "n = Session.objects.filter(course__title=os.environ['E2E_COURSE']).update(starts_at=now - dt.timedelta(hours=2), ends_at=now - dt.timedelta(hours=1), enrol_deadline=None)",
    "print('MOVED=' + str(n))",
  ].join("\n");
  return execFileSync("uv", ["run", "python", "manage.py", "shell", "-v0", "-c", code], {
    cwd: path.resolve(process.cwd(), "../backend"),
    env: { ...process.env, ORGFLOW_DB_USER: "orgflow_app", E2E_COURSE: courseTitle },
    encoding: "utf8",
  });
}
