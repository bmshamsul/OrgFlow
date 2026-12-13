import {
  expect,
  goTo,
  expectAccessible,
  PASSWORD,
  chooseAction,
  pick,
  signedInPage,
  signIn,
  signOut,
  signInOk,
  test,
  watch,
} from "./fixtures";

const OPERATOR = "operator@example.invalid";
const run = Date.now().toString(36);

test.describe.configure({ mode: "serial" });

test("served build carries a strict CSP, keeps no tokens in web storage, and the login page is accessible", async ({
  page,
}) => {
  const response = await page.goto("/");
  const header = response?.headers()["content-security-policy"] ?? "";
  expect(header).toContain("default-src 'self'");
  expect(header).toContain("frame-ancestors 'none'");
  expect(header).not.toContain("unsafe-inline");
  expect(header).not.toContain("unsafe-eval");
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await expectAccessible(page);
  await signInOk(page, OPERATOR);
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  const storage = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  expect(storage).toEqual({ local: {}, session: {} });
  expect(await page.evaluate(() => document.cookie)).not.toContain("orgflow_session");
});

test("login, wrong password, logout", async ({ page }) => {
  await signIn(page, OPERATOR, "not the password at all");
  await expect(page.getByRole("alert")).toContainText("not correct");
  await signIn(page, OPERATOR);
  await expect(page.getByRole("heading", { name: /Welcome, E2E/ })).toBeVisible();
  await signOut(page);
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await page.goto("/employees");
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
});

test("forced password change before anything else", async ({ page }) => {
  await signIn(page, "forced@example.invalid");
  await expect(page.getByText("You must choose a new password")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await page.getByLabel("Current password").fill(PASSWORD);
  await page
    .getByLabel("New password (at least 12 characters)")
    .fill(`brand new ${run} passphrase`);
  await page.getByLabel("Repeat the new password").fill(`brand new ${run} passphrase`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
});

test("directory search, filters and detail", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "People");
  await expect(page.getByRole("heading", { name: "People", exact: true })).toBeVisible();
  await expect(page.getByRole("table").getByRole("row")).not.toHaveCount(1);
  const first = await page
    .getByRole("table")
    .getByRole("row")
    .nth(1)
    .getByRole("link")
    .first()
    .textContent();
  await page.getByLabel("Search", { exact: true }).fill(first ?? "");
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(2);
  await expectAccessible(page);
  await page.getByRole("link", { name: first ?? "" }).click();
  await expect(page.getByRole("heading", { name: first ?? "" })).toBeVisible();
  await page.goBack();
  await page.getByLabel("Search", { exact: true }).fill("zzzz-no-such-person");
  await expect(page.getByText("Nothing to show.")).toBeVisible();
});

test("create an employee in three steps", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const title = `QA lead ${run}`;
  const fillEmployee = async (first: string, last: string) => {
    await page.goto("/employees/new");
    await expect(page.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(3);
    await page.getByLabel("First name").fill(first);
    await page.getByLabel("Last name").fill(last);
    await page.getByRole("button", { name: "Continue" }).click();
    await pick(page, "Branch");
    await pick(page, "Department");
  };
  const nextCode = async () => {
    const preview = page.locator(".code-auto strong");
    await expect(preview).toHaveText(/^[A-Z]*\d+$/);
    return (await preview.textContent()) ?? "";
  };
  const save = async () => {
    await page.getByRole("button", { name: "Continue" }).click();
    // Access is optional: this journey adds only the employee record.
    await page.getByLabel("Give OrgFlow access now").uncheck();
    await page.getByRole("button", { name: "Add employee" }).click();
  };

  // First employee: the code is automatic and the job title is new to the organization.
  await fillEmployee("Journey", `Tester ${run}`);
  const first = await nextCode();
  await pick(page, "Job title", `Add "${title}" as a new job title`, title);
  await expect(page.getByRole("combobox", { name: "Job title" })).toHaveValue(title);
  await expectAccessible(page);
  await save();
  await page.getByRole("link", { name: "Open profile" }).click();
  await expect(page.getByRole("heading", { name: `Journey Tester ${run}` })).toBeVisible();
  await page.getByRole("tab", { name: "Job" }).click();
  await expect(page.getByText(first, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  await page.getByRole("tab", { name: "Access" }).click();
  await expect(page.getByText("This person cannot sign in to OrgFlow")).toBeVisible();
  await expectAccessible(page);

  // Second employee: the next code of the sequence, and the new title is now on the list.
  await fillEmployee("Second", `Tester ${run}`);
  const second = await nextCode();
  const digits = (code: string) => Number(code.replace(/\D/g, ""));
  expect(digits(second)).toBe(digits(first) + 1);
  await pick(page, "Job title", title, title.slice(0, 8));
  await expect(page.getByRole("option", { name: /as a new job title/ })).toHaveCount(0);
  await save();
  await page.getByRole("link", { name: "Open profile" }).click();
  await page.getByRole("tab", { name: "Job" }).click();
  await expect(page.getByText(second, { exact: true }).first()).toBeVisible();

  // A code typed by hand that is already taken is reported on the field, not as a crash.
  await fillEmployee("Again", "Duplicate");
  await page.getByRole("button", { name: "Enter a code myself" }).click();
  await page.getByLabel("Employee code").fill(first);
  await save();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByLabel("Employee code")).toBeVisible();
});

test("add an employee with access, then sign in as the new user", async ({
  page,
  browser,
  problems,
}) => {
  await signInOk(page, OPERATOR);
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Access");
  await page.getByLabel("Last name").fill(`Newcomer ${run}`);
  await page.getByLabel("Work email").fill(`newcomer.${run}@example.invalid`);
  // The work phone has a country code list; the number is written the local way.
  await pick(page, "Country code for Work phone", "Bangladesh", "bangla");
  await page.getByRole("textbox", { name: "Work phone" }).fill("01712 345678");
  await page.getByRole("button", { name: "Continue" }).click();
  await pick(page, "Branch");
  await pick(page, "Department");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("Give OrgFlow access now")).toBeChecked();
  await expect(page.getByLabel("Sign-in email")).toHaveValue(`newcomer.${run}@example.invalid`);
  await pick(page, "Access level", "E2E directory reader");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add employee" }).click();
  await expect(page.getByText("Sign-in account created for")).toHaveCount(0);
  await expect(
    page.getByText(`Account created for newcomer.${run}@example.invalid.`),
  ).toBeVisible();
  const password = (await page.locator("code.secret").textContent()) ?? "";
  expect(password.length).toBeGreaterThan(8);
  await expectAccessible(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  watch(other, problems);
  await signIn(other, `newcomer.${run}@example.invalid`, password);
  await expect(other.getByText("You must choose a new password")).toBeVisible();
  await expect(other.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await context.close();

  // The profile's Access tab shows the account and the access level that was given.
  await page.getByRole("link", { name: "Open profile" }).click();
  await page.getByRole("tab", { name: "Access" }).click();
  await expect(page.getByText(`newcomer.${run}@example.invalid`).first()).toBeVisible();
  await expect(page.getByRole("strong").filter({ hasText: "E2E directory reader" })).toBeVisible();
  await expectAccessible(page);
  // The phone was stored with its country code and is shown with a space after it.
  await page.getByRole("tab", { name: "Personal" }).click();
  await expect(page.getByRole("link", { name: "+880 1712345678" })).toHaveAttribute(
    "href",
    "tel:+8801712345678",
  );
});

test("create, rename and deactivate a department and a branch", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "Departments");
  const name = `Journey dept ${run}`;
  await page.getByRole("link", { name: "New department" }).click();
  await expect(page.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(3);
  // Step 1: basics. The name is required.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Enter a name for the department.")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Code", { exact: true }).fill(`JD${run}`.toUpperCase());
  await page.getByLabel("Description").fill("Made by the journey");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Continue" }).click();
  // Step 2: the operator may create top-level departments.
  await pick(page, "Parent department", "Top level");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Continue" }).click();
  // Step 3: head (optional) and review.
  await expect(page.getByRole("region", { name: "Review" })).toContainText(name);
  await expect(page.getByRole("region", { name: "Review" })).toContainText("Top level");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create department" }).click();
  await expect(page.getByRole("heading", { name: "Department created" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Back to departments" }).click();
  const row = () => page.locator("li").filter({ hasText: name }).last();
  await expect(row()).toBeVisible();
  await row()
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await page.getByLabel("Name", { exact: true }).fill(`${name} renamed`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${name} renamed`)).toBeVisible();
  await expectAccessible(page);
  await page
    .locator("li")
    .filter({ hasText: `${name} renamed` })
    .last()
    .getByRole("button", { name: /^Actions for/ })
    .click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await expect(page.locator("li").filter({ hasText: `${name} renamed` })).toHaveCount(0);
  await page.getByLabel("Show inactive").check();
  await expect(
    page
      .locator("li")
      .filter({ hasText: `${name} renamed` })
      .last()
      .getByText("Inactive"),
  ).toBeVisible();

  await goTo(page, "Branches");
  const branch = `Journey branch ${run}`;
  await page.getByRole("link", { name: "New branch" }).click();
  await expect(page.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(2);
  await page.getByLabel("Name", { exact: true }).fill(branch);
  await page.getByLabel("Code", { exact: true }).fill(`JB${run}`.toUpperCase());
  await page.getByRole("button", { name: "Continue" }).click();
  await pick(page, "Country", "Bangladesh", "bangla");
  await page.getByLabel("City").fill("Dhaka");
  // The phone starts with the code of the branch country.
  await expect(page.getByRole("combobox", { name: "Country code for Phone" })).toHaveValue("+880");
  await page.getByRole("textbox", { name: "Phone", exact: true }).fill("01912 345678");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create branch" }).click();
  await expect(page.getByRole("heading", { name: "Branch created" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Open branch" }).click();
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByRole("link", { name: "+880 1912345678" })).toBeVisible();
  await goTo(page, "Branches");
  const branchRow = page.getByRole("row").filter({ hasText: branch });
  await expect(branchRow).toBeVisible();
  await expectAccessible(page);
  await branchRow.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await expect(branchRow).toHaveCount(0);
  await page.getByLabel("Show inactive").check();
  await expect(branchRow.getByText("Inactive")).toBeVisible();
});

test("the layout works on a phone-sized screen without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const overflows = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  expect(await overflows()).toBe(false);
  await expectAccessible(page);
  await signInOk(page, OPERATOR);
  for (const link of [
    "People",
    "Org chart",
    "Departments",
    "Users",
    "Access levels",
    "Modules",
    "Audit log",
  ]) {
    await goTo(page, link);
    await expect(
      page.getByRole("heading", {
        name: link === "Modules" ? "Module and feature configuration" : link,
        exact: true,
      }),
    ).toBeVisible();
    expect(await overflows(), `${link} overflows the page`).toBe(false);
  }
  await expectAccessible(page);
  // The menu is a drawer on a phone: it opens, lists every destination and closes again.
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Login history" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  await goTo(page, "Login history");
  await expect(page.getByRole("heading", { name: "Login history", exact: true })).toBeVisible();
});

test("create an access level and give it to a user with an access target", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await page.goto("/roles/new");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(`Journey level ${run}`);
  await page.getByLabel(/^Department head/).check();
  await expect(page.getByRole("status").filter({ hasText: /their department/ })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create access level" }).click();
  await expect(page.getByRole("heading", { name: `Journey level ${run}` })).toBeVisible();

  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("target@");
  await page.getByRole("link", { name: "target@example.invalid" }).click();
  await pick(page, "Access level", `Journey level ${run}`);
  await page.getByRole("button", { name: "Give access level" }).click();
  const row = page.getByRole("row", { name: new RegExp(`Journey level ${run}`) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Add target" }).click();
  await pick(row, "Department");
  await row.locator('button[type="submit"]').click();
  await expect(row.getByText(/Department:/)).toBeVisible();
  await pick(page, "What to check", "View employees in scope");
  await expect(page.getByRole("status").filter({ hasText: /department/i })).toBeVisible();
});

test("a session ended by an administrator returns the user to sign-in", async ({
  page,
  browser,
  problems,
}) => {
  await signInOk(page, OPERATOR);
  const victim = await signedInPage(browser, "revoked@example.invalid", problems);
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("revoked@");
  await page.getByRole("link", { name: "revoked@example.invalid" }).click();
  await chooseAction(page, "Sign out everywhere");
  await expect(page.getByText(/session\(s\) revoked/)).toBeVisible();
  await goTo(victim, "People");
  await expect(victim.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await expect(victim.getByText("Your session has ended")).toBeVisible();
  await victim.context().close();
});

test("a deactivated user is rejected at sign-in", async ({ page, browser, problems }) => {
  await signInOk(page, OPERATOR);
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("deactivated@");
  await page.getByRole("link", { name: "deactivated@example.invalid" }).click();
  await chooseAction(page, "Deactivate");
  await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Account deactivated")).toBeVisible();
  const context = await browser.newContext();
  const other = await context.newPage();
  watch(other, problems);
  await signIn(other, "deactivated@example.invalid");
  await expect(other.getByRole("alert")).toContainText("not correct");
  await expect(other.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await context.close();
});

test("edit a user's display name, and sign out on all devices", async ({
  page,
  browser,
  problems,
}) => {
  await signInOk(page, OPERATOR);
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("target@");
  await page.getByRole("link", { name: "target@example.invalid" }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Display name").fill(`Target ${run}`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Display name saved")).toBeVisible();
  await expect(page.getByText(`Target ${run}`).first()).toBeVisible();

  // The same account is also signed in elsewhere; "all devices" ends that session too.
  const other = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/account");
  await expectAccessible(page);
  const section = page.getByRole("region", { name: "Sign out on all devices" });
  await section.getByRole("button", { name: "Sign out on all devices" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await goTo(other, "People");
  await expect(other.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await other.context().close();
});

test("a module toggle changes what the session sees and the API answer", async ({ page }) => {
  await signInOk(page, OPERATOR);
  // The dummy module routes live outside /api; cookies are shared across ports of one host.
  const list = () => page.request.get(`${process.env.ORGFLOW_API_URL}/t/a/items`);
  const before = await list();
  expect(before.status()).toBe(403);
  expect((await before.json()).error.code).toBe("MODULE_DISABLED");
  // What the signed-in session sees: /me lists only enabled modules (navigation is built from it).
  const enabled = async () =>
    (
      (await (await page.request.get("/api/v1/me")).json()) as { modules: { key: string }[] }
    ).modules.map((m) => m.key);
  expect(await enabled()).not.toContain("dummy_a");

  await goTo(page, "Modules");
  await expectAccessible(page);
  const toggle = page.getByRole("switch", { name: "Dummy A", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await enabled()).toContain("dummy_a");
  expect((await list()).status()).toBe(200);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Dummy A", exact: true })).toBeChecked();

  await goTo(page, "Modules");
  await page.getByRole("switch", { name: "Dummy A", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Dummy A", exact: true })).not.toBeChecked();
  expect(await enabled()).not.toContain("dummy_a");
  expect((await list()).status()).toBe(403);
});

test("audit log and login history show the journeys, and key pages are accessible", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  for (const [link, heading] of [
    ["Audit log", "Audit log"],
    ["Login history", "Login history"],
    ["Access levels", "Access levels"],
    ["Users", "Users"],
    ["Departments", "Departments"],
    ["Organization", "Organization"],
  ] as const) {
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: link, exact: true })
      .click();
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await expectAccessible(page);
  }
  await goTo(page, "Audit log");
  // Entries read as sentences, and the filters use plain words (no action codes).
  await page.getByLabel("Record").selectOption({ label: "Employees" });
  await page.getByLabel("Action").selectOption({ label: "Added" });
  await expect(page.getByText(/ added employee /).first()).toBeVisible();
  await expect(page.getByText(/ updated employee /)).toHaveCount(0);
  await page.getByRole("button", { name: "Show details" }).first().click();
  await expect(page.getByRole("button", { name: "Hide details" }).first()).toBeVisible();
});

test("a user without permission sees no admin navigation and gets the no-access page on a direct URL", async ({
  browser,
  problems,
}) => {
  const reader = await signedInPage(browser, "target@example.invalid", problems);
  const nav = reader.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Access levels" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await reader.goto("/audit");
  await expect(reader.getByRole("heading", { name: "No access" })).toBeVisible();
  await reader.goto("/nothing-here");
  await expect(reader.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await reader.context().close();
});

test("home dashboard shows the numbers and charts", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const stats = page.getByRole("group", { name: "Organization at a glance" });
  await expect(stats.getByText("Headcount")).toBeVisible();
  await expect(stats.getByText("New this month")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Headcount by department" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "By branch" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New hires" })).toBeVisible();
  await expect(page.getByRole("table", { name: /Headcount by department/ })).toBeAttached();
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expectAccessible(page);
});

test("org chart opens a team and finds a person", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "Org chart");
  await expect(page.getByRole("heading", { name: "Org chart", exact: true })).toBeVisible();
  const buttons = page.getByRole("button", { name: /^Show \d+ reports of / });
  await expect(page.locator(".oc-card").first()).toBeVisible();
  const before = await page.locator(".oc-card").count();
  if (await buttons.count()) {
    await buttons.first().click();
    await expect.poll(() => page.locator(".oc-card").count()).toBeGreaterThan(before);
  }
  await expectAccessible(page);
  await pick(page, "Find a person in the chart");
  await expect(page.getByText(/Showing the reporting line of /)).toBeVisible();
  await expect(page.locator(".oc-focused")).toHaveCount(1);
});

test("department and branch pages show their people and details", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "Departments");
  await page.locator(".tree-name").first().click();
  await expect(page.getByRole("tab", { name: "People" })).toBeVisible();
  await expect(page.getByRole("table").first()).toBeVisible();
  await page.getByRole("tab", { name: "Sub-departments" }).click();
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByRole("button", { name: "Edit details" })).toBeVisible();
  await expectAccessible(page);
  await goTo(page, "Branches");
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page.getByRole("tab", { name: "People" })).toBeVisible();
  await expect(page.getByRole("table").first()).toBeVisible();
  await expectAccessible(page);
});

test("organization settings are chosen from searchable lists", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "Organization");
  await pick(page, "Country", "Bangladesh", "bangla");
  await pick(page, "Currency", "Bangladeshi Taka (BDT)", "taka");
  await pick(page, "Time zone", "Dhaka", "dhaka");
  await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(
    /Asia \/ Dhaka \(UTC\+06:00\)/,
  );
  await pick(page, "Language", "English");
  // The phone is chosen with its country code and saved in international form.
  await expect(page.getByRole("combobox", { name: "Country code for Phone" })).toHaveValue("+880");
  await page.getByRole("textbox", { name: "Phone", exact: true }).fill("02 5551 2345");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Organization saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Country", exact: true })).toHaveValue(
    "Bangladesh",
  );
  await expect(page.getByRole("combobox", { name: "Country code for Phone" })).toHaveValue("+880");
  await expect(page.getByRole("textbox", { name: "Phone", exact: true })).toHaveValue("255512345");
  await expect(page.getByRole("combobox", { name: "Currency" })).toHaveValue(
    "Bangladeshi Taka (BDT)",
  );
});
