import {
  expect,
  goTo,
  expectAccessible,
  PASSWORD,
  signedInPage,
  signIn,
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
  await expect(page.getByRole("heading", { name: /Welcome, E2E Operator/ })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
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
  await goTo(page, "Employees");
  await expect(page.getByRole("heading", { name: "Employees" })).toBeVisible();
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

test("create an employee", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await page.goto("/employees/new");
  await page.getByLabel("Employee code").fill(`T${run}`.toUpperCase());
  await page.getByLabel("First name").fill("Journey");
  await page.getByLabel("Last name").fill(`Tester ${run}`);
  await page.getByLabel("Job title").fill("QA");
  await page.getByLabel("Department", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Branch", { exact: true }).selectOption({ index: 1 });
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: `Journey Tester ${run}` })).toBeVisible();
  // A duplicate code is reported on the field, not as a crash.
  await page.goto("/employees/new");
  await page.getByLabel("Employee code").fill(`T${run}`.toUpperCase());
  await page.getByLabel("First name").fill("Again");
  await page.getByLabel("Last name").fill("Duplicate");
  await page.getByLabel("Department", { exact: true }).selectOption({ index: 1 });
  await page.getByLabel("Branch", { exact: true }).selectOption({ index: 1 });
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
});

test("create, rename and deactivate a department and a branch", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await goTo(page, "Departments");
  const name = `Journey dept ${run}`;
  await page.getByRole("button", { name: "New department" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Code", { exact: true }).fill(`JD${run}`.toUpperCase());
  await page.getByRole("button", { name: "Save" }).click();
  const row = () => page.locator("li").filter({ hasText: name }).last();
  await expect(row()).toBeVisible();
  await row().getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Name", { exact: true }).fill(`${name} renamed`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(`${name} renamed`)).toBeVisible();
  await expectAccessible(page);
  await page
    .locator("li")
    .filter({ hasText: `${name} renamed` })
    .last()
    .getByRole("button", { name: "Deactivate" })
    .click();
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
  await page.getByRole("button", { name: "New branch" }).click();
  await page.getByLabel("Name", { exact: true }).fill(branch);
  await page.getByLabel("Code", { exact: true }).fill(`JB${run}`.toUpperCase());
  await page.getByRole("button", { name: "Save" }).click();
  const branchRow = page.getByRole("row").filter({ hasText: branch });
  await expect(branchRow).toBeVisible();
  await expectAccessible(page);
  await branchRow.getByRole("button", { name: "Deactivate" }).click();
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
  for (const link of ["Employees", "Users", "Roles", "Modules", "Audit log"]) {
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
  // The menu is reachable by scrolling it, and a long menu does not hide the page content.
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Login history" })
    .scrollIntoViewIfNeeded();
  await goTo(page, "Login history");
  await expect(page.getByRole("heading", { name: "Login history", exact: true })).toBeVisible();
});

test("create a role and assign it with an access target", async ({ page }) => {
  await signInOk(page, OPERATOR);
  await page.goto("/roles/new");
  await page.getByLabel("Name", { exact: true }).fill(`Journey role ${run}`);
  await page.getByLabel("Scope for people.employee.view").selectOption("department");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: `Journey role ${run}` })).toBeVisible();

  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("target@");
  await page.getByRole("link", { name: "target@example.invalid" }).click();
  await page.getByLabel("Assign role").selectOption({ label: `Journey role ${run}` });
  await page.getByRole("button", { name: "Assign role" }).click();
  const row = page.getByRole("row", { name: new RegExp(`Journey role ${run}`) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Add target" }).click();
  await row.getByLabel("Department", { exact: true }).selectOption({ index: 1 });
  await row.locator('button[type="submit"]').click();
  await expect(row.getByText(/department:/)).toBeVisible();
  await page.getByLabel("Permission", { exact: true }).selectOption("people.employee.view");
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
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByText(/session\(s\) revoked/)).toBeVisible();
  await goTo(victim, "Employees");
  await expect(victim.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await expect(victim.getByText("Your session has ended")).toBeVisible();
  await victim.context().close();
});

test("a deactivated user is rejected at sign-in", async ({ page, browser, problems }) => {
  await signInOk(page, OPERATOR);
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("deactivated@");
  await page.getByRole("link", { name: "deactivated@example.invalid" }).click();
  await page.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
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
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByText(`Target ${run}`)).toBeVisible();

  // The same account is also signed in elsewhere; "all devices" ends that session too.
  const other = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/account");
  await expectAccessible(page);
  const section = page.getByRole("region", { name: "Sign out on all devices" });
  await section.getByRole("button", { name: "Sign out on all devices" }).click();
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await goTo(other, "Employees");
  await expect(other.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await other.context().close();
});

test("a module toggle changes the home page and the API answer", async ({ page }) => {
  await signInOk(page, OPERATOR);
  // The dummy module routes live outside /api; cookies are shared across ports of one host.
  const list = () => page.request.get(`${process.env.ORGFLOW_API_URL}/t/a/items`);
  const before = await list();
  expect(before.status()).toBe(403);
  expect((await before.json()).error.code).toBe("MODULE_DISABLED");
  await expect(page.getByRole("region", { name: "Modules turned on" })).not.toContainText(
    "dummy_a",
  );

  await goTo(page, "Modules");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Enable dummy_a", exact: true }).click();
  await expect(page.getByRole("button", { name: "Disable dummy_a", exact: true })).toBeVisible();
  await goTo(page, "Home");
  await expect(page.getByRole("region", { name: "Modules turned on" })).toContainText("dummy_a");
  expect((await list()).status()).toBe(200);

  await goTo(page, "Modules");
  await page.getByRole("button", { name: "Disable dummy_a", exact: true }).click();
  await expect(page.getByRole("button", { name: "Enable dummy_a", exact: true })).toBeVisible();
  await goTo(page, "Home");
  await expect(page.getByRole("region", { name: "Modules turned on" })).not.toContainText(
    "dummy_a",
  );
  expect((await list()).status()).toBe(403);
});

test("audit log and login history show the journeys, and key pages are accessible", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  for (const [link, heading] of [
    ["Audit log", "Audit log"],
    ["Login history", "Login history"],
    ["Roles", "Roles"],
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
  await expect(page.getByText("employee.create").first()).toBeVisible();
});

test("a user without permission sees no admin navigation and gets the no-access page on a direct URL", async ({
  browser,
  problems,
}) => {
  const reader = await signedInPage(browser, "target@example.invalid", problems);
  const nav = reader.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Roles" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await reader.goto("/audit");
  await expect(reader.getByRole("heading", { name: "No access" })).toBeVisible();
  await reader.goto("/nothing-here");
  await expect(reader.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await reader.context().close();
});
