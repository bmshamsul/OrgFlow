import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";
import {
  expect,
  goTo,
  expectAccessible,
  revealNav,
  PASSWORD,
  chooseAction,
  issueInThePast,
  pick,
  runQueuedJobs,
  seedLeaver,
  seedPaymentMethods,
  seedVeryLateDay,
  signedInPage,
  openNavigation,
  signIn,
  signOut,
  signInOk,
  test,
  watch,
} from "./fixtures";

const OPERATOR = "operator@example.invalid";
const OWNER = "owner@example.invalid";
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
  // The menu remembers a group a person opens by hand; signing in alone stores nothing.
  await signInOk(page, OPERATOR, false);
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  const storage = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  expect(storage).toEqual({ local: {}, session: {} });
  expect(await page.evaluate(() => document.cookie)).not.toContain("orgflow_session");
  // A group opened by hand is the only thing stored: one key per person holding booleans.
  await openNavigation(page);
  const toggle = page
    .getByRole("navigation", { name: "Main navigation" })
    .locator("button[aria-expanded]")
    .first();
  await toggle.click();
  const kept = await page.evaluate(() => ({ ...localStorage, session: { ...sessionStorage } }));
  const { session, ...local } = kept as Record<string, unknown>;
  expect(session).toEqual({});
  expect(Object.keys(local)).toHaveLength(1);
  const [key, value] = Object.entries(local)[0]!;
  expect(key).toMatch(/^orgflow\.nav\./);
  const parsed = JSON.parse(value as string) as Record<string, unknown>;
  expect(Object.values(parsed).every((v) => typeof v === "boolean")).toBe(true);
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
  const fillEmployee = async (first: string, last: string, checkSteps = false) => {
    await page.goto("/employees/new");
    await expect(page.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(3);
    if (checkSteps) {
      // Step 1 is empty: Continue names what is missing, stays and focuses the first field.
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByText("Enter a first name.")).toBeVisible();
      await expect(page.getByText("Step 1 of 3")).toBeVisible();
      await expect(page.getByLabel("First name")).toBeFocused();
      await expect(page.getByLabel("First name")).toHaveAttribute("aria-required", "true");
    }
    await page.getByLabel("First name").fill(first);
    await page.getByLabel("Last name").fill(last);
    await page.getByRole("button", { name: "Continue" }).click();
    if (checkSteps) {
      // Step 2 needs a branch and a department.
      await expect(page.getByText("Step 2 of 3")).toBeVisible();
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByText("Choose a branch.")).toBeVisible();
      await expect(page.getByText("Choose a department.")).toBeVisible();
      await expect(page.getByText("Step 2 of 3")).toBeVisible();
    }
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
  await fillEmployee("Journey", `Tester ${run}`, true);
  const first = await nextCode();
  await pick(page, "Job title", `Add "${title}" as a new job title`, title);
  await expect(page.getByRole("combobox", { name: "Job title" })).toHaveValue(title);
  await expectAccessible(page);
  await save();
  // The save succeeds without any error after the steps were checked one by one.
  await expect(page.getByText(`Journey Tester ${run} was added`)).toBeVisible();
  await expect(page.locator(".banner-error")).toHaveCount(0);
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
  // Continue looks the code up: step 2 stays open and names the field.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("This employee code is already in use.")).toBeVisible();
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await expect(page.getByLabel("Employee code")).toBeFocused();
});

test("add an employee with access, then sign in as the new user", async ({
  page,
  browser,
  problems,
}) => {
  // Only an Owner sees the one-time password of an account that belongs to a person (F3); anybody
  // else gets a mailed link, or is refused while the server has no email set up.
  await signInOk(page, OWNER);
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Access");
  await page.getByLabel("Last name").fill(`Newcomer ${run}`);
  // Step 1 holds the person's own contact details; work contact is assigned in step 2.
  await expect(page.getByLabel("Work email")).toHaveCount(0);
  await page.getByLabel("Personal email").fill(`home.${run}@example.invalid`);
  await pick(page, "Country code for Personal phone", "Bangladesh", "bangla");
  await page.getByRole("textbox", { name: "Personal phone" }).fill("01811 111111");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Work email").fill(`newcomer.${run}@example.invalid`);
  // The work phone has a country code list; the number is written the local way.
  await pick(page, "Country code for Work phone", "Bangladesh", "bangla");
  await page.getByRole("textbox", { name: "Work phone" }).fill("01712 345678");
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
  // The Owner may see personal contact details: they are in their own section.
  const personal = page.getByRole("region", { name: "Personal contact" });
  await expect(personal.getByRole("link", { name: `home.${run}@example.invalid` })).toBeVisible();
  await expect(personal.getByRole("link", { name: "+880 1811111111" })).toBeVisible();
  await expectAccessible(page);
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
  // A toast from the step before may still cover the row's menu button (the tab bar moved the
  // table down); wait for it to go so the menu opens and stays open.
  await expect(
    page.getByRole("region", { name: "Notifications" }).getByText(/created/),
  ).toHaveCount(0, { timeout: 15_000 });
  await branchRow.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await expect(branchRow).toHaveCount(0);
  await page.getByLabel("Show inactive").check();
  await expect(branchRow.getByText("Inactive")).toBeVisible();
});

test("a branch head and a department head give a new employee a line and a dotted line", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  const dept = `Journey HQ ${run}`;
  const branch = `Journey Chittagong ${run}`;
  const hana = `Head ${run}`;
  const noAccess = async () => {
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Give OrgFlow access now").uncheck();
    await page.getByRole("button", { name: "Add employee" }).click();
  };

  // A new top-level department; its head is set after someone works in it.
  await page.goto("/departments/new");
  await page.getByLabel("Name", { exact: true }).fill(dept);
  await page.getByRole("button", { name: "Continue" }).click();
  await pick(page, "Parent department", "Top level");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Create department" }).click();
  await page.getByRole("link", { name: "Open department" }).click();
  await expect(page.getByRole("heading", { name: dept })).toBeVisible();
  const departmentUrl = page.url();

  // The department head works at head office (an existing branch) in that department.
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Hana");
  await page.getByLabel("Last name").fill(hana);
  await page.getByRole("button", { name: "Continue" }).click();
  await pick(page, "Branch");
  await pick(page, "Department", dept);
  await noAccess();
  await expect(page.getByRole("link", { name: "Open profile" })).toBeVisible();
  await page.goto(`${departmentUrl.split("?")[0]}?tab=details`);
  await page.getByRole("button", { name: "Edit details" }).click();
  await pick(page, "Department head", new RegExp(`Hana ${hana}`), `Hana ${hana}`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("link", { name: `Hana ${hana}` })).toBeVisible();

  // A branch whose head is somebody from another department.
  await page.goto("/branches/new");
  await page.getByLabel("Name", { exact: true }).fill(branch);
  await page.getByRole("button", { name: "Continue" }).click();
  const headBox = page.getByRole("combobox", { name: "Branch head", exact: true });
  await headBox.click();
  await page
    .getByRole("listbox", { name: "Branch head", exact: true })
    .getByRole("option")
    .filter({ hasNotText: "Hana" })
    .first()
    .click();
  const branchHead = await headBox.inputValue();
  expect(branchHead).not.toBe("");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create branch" }).click();
  await expect(page.getByRole("heading", { name: "Branch created" })).toBeVisible();

  // Onboarding into that department at that branch: the branch head, with a dotted line to the
  // department head, is preselected and explained.
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Nila");
  await page.getByLabel("Last name").fill(`Newcomer ${run}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await pick(page, "Branch", branch);
  await pick(page, "Department", dept);
  await expect(page.getByRole("combobox", { name: "Reports to", exact: true })).toHaveValue(
    branchHead,
  );
  await expect(
    page.getByRole("combobox", { name: "Dotted-line manager (optional)", exact: true }),
  ).toHaveValue(`Hana ${hana}`);
  await expect(page.getByText("Suggested from the organization's hierarchy")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Reports to", exact: true }).click();
  await expect(
    page.getByRole("listbox", { name: "Reports to", exact: true }).getByText(/^Branch head, /),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expectAccessible(page);
  await noAccess();
  await page.getByRole("link", { name: "Open profile" }).click();
  await expect(page.getByRole("link", { name: `Dotted line to Hana ${hana}` })).toBeVisible();
  await expect(page.getByRole("link", { name: `Reports to ${branchHead}` })).toBeVisible();
  await page.getByRole("tab", { name: "Job" }).click();
  await expect(page.getByRole("heading", { name: "Dotted-line manager" })).toBeVisible();
  await expectAccessible(page);
});

test("a department and a branch can be added while onboarding", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const dept = `Inline dept ${run}`;
  const branch = `Inline branch ${run}`;
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Inline");
  await page.getByLabel("Last name").fill(`Adder ${run}`);
  await page.getByRole("button", { name: "Continue" }).click();

  // Department: type a new name, add it in the small form, it is selected.
  await pick(page, "Department", `Add "${dept}" as a new department`, dept);
  const deptDialog = page.getByRole("dialog", { name: "New department" });
  await expect(deptDialog.getByLabel("Name")).toHaveValue(dept);
  await expectAccessible(page);
  await deptDialog.getByRole("button", { name: "Add and use" }).click();
  await expect(deptDialog).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Department", exact: true })).toHaveValue(dept);

  // Branch: name, city and the organization's country (preselected).
  await pick(page, "Branch", `Add "${branch}" as a new branch`, branch);
  const branchDialog = page.getByRole("dialog", { name: "New branch" });
  await branchDialog.getByLabel("City").fill("Sylhet");
  // The country starts as the organization's when it has one; here it is chosen from the list.
  await pick(branchDialog, "Country", "Bangladesh", "bangla");
  await expectAccessible(page);
  await branchDialog.getByRole("button", { name: "Add and use" }).click();
  await expect(branchDialog).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Branch", exact: true })).toHaveValue(branch);

  // The page form was not submitted by the dialogs: still on step 2, and the new items exist.
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await noAccessSave(page);
  await goTo(page, "Departments");
  await expect(page.getByText(dept).first()).toBeVisible();
});

async function noAccessSave(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Give OrgFlow access now").uncheck();
  await page.getByRole("button", { name: "Add employee" }).click();
  await expect(page.getByRole("link", { name: "Open profile" })).toBeVisible();
}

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
  await pick(page, "What to check", "See employees", "See employees");
  await expect(page.getByRole("status").filter({ hasText: /department/i })).toBeVisible();
});

test("an Owner gives HR rights for one office, and the person sees only that office", async ({
  page,
  browser,
  problems,
}) => {
  await signInOk(page, OWNER);
  await page.goto("/roles/new");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(`HR Manager CTG ${run}`);
  // Every right the server knows is listed, grouped by module, each with its own reach.
  await expect(page.locator(".perm-group-title", { hasText: "Payroll" })).toBeVisible();
  await expect(page.locator(".perm-group-title", { hasText: "Leave" })).toBeVisible();
  await page.locator('details[data-module="people"] > summary').click();
  await page
    .getByLabel("Select every right of People at one reach")
    .selectOption({ label: "Select all at: Their office (branch)" });
  await expect(page.getByRole("combobox", { name: "Reach of See employees" })).toHaveValue(
    "branch",
  );
  await expectAccessible(page);
  await page.getByRole("button", { name: "Create access level" }).click();
  await expect(page.getByRole("heading", { name: `HR Manager CTG ${run}` })).toBeVisible();
  // The saved level opens on its Rights tab with the groups closed (the page has tabs now).
  await page.locator('details[data-module="people"] > summary').click();
  await expect(page.getByRole("combobox", { name: "Reach of See employees" })).toHaveValue(
    "branch",
  );

  // Give it to the HR officer, limited to one office.
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("hr.officer@");
  await page.getByRole("link", { name: "hr.officer@example.invalid" }).click();
  await pick(page, "Access level", `HR Manager CTG ${run}`);
  await page.getByRole("radio", { name: "These offices" }).check();
  // The button stays enabled; pressing it names what is missing and puts focus on the message.
  await expect(page.getByRole("button", { name: "Give access level" })).toBeEnabled();
  await page.getByRole("button", { name: "Give access level" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Choose at least one office or department" }),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: "Chittagong Sales Office" }).check();
  await expect(
    page.getByText(`HR Manager CTG ${run} for Chittagong Sales Office only`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Give access level" }).click();
  const row = page.getByRole("row", { name: new RegExp(`HR Manager CTG ${run}`) });
  await expect(row.getByText(/Branch: Chittagong Sales Office/)).toBeVisible();

  // The officer sees the people of that office only.
  const officer = await signedInPage(browser, "hr.officer@example.invalid", problems);
  await officer.goto("/employees");
  const body = officer.getByRole("table").locator("tbody tr");
  await expect(body.first()).toBeVisible();
  // Earlier journeys also put people into this office (it sorts first), so count what is shown:
  // every row belongs to the office, and nobody of another office appears.
  await expect(officer.getByText("Chitra Sarker")).toBeVisible();
  await officer.waitForLoadState("networkidle");
  const shown = await body.count();
  expect(shown).toBeGreaterThanOrEqual(3);
  await expect(body.filter({ hasText: "Chittagong Sales Office" })).toHaveCount(shown);
  await expect(body).toHaveCount(shown);
  for (const other of ["Head Office", "North Office", "South Office", "Warehouse"])
    await expect(officer.getByRole("table").getByText(other, { exact: true })).toHaveCount(0);
  await expect(officer.getByText("Chitra Sarker")).toBeVisible();
  await officer.context().close();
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
  // The next call of the signed-out browser ends in the sign-in page (the bell asks the server).
  await victim.getByRole("button", { name: /^Notifications/ }).click();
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
    await goTo(page, link);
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

// --- Phase 2, P2-A: notifications, approvals and Leave ------------------------------------------

const EMPLOYEE = "employee@example.invalid";
const MANAGER = "manager@example.invalid";
const JUNIOR = "deep@example.invalid"; // reports to EMPLOYEE, who reports to MANAGER
const HR = "hr@example.invalid";

const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** A Tuesday and the Wednesday after it, `weeksAhead` weeks from about a month out. */
/** Holidays the demo leave seed creates (backend seed_demo_leave: fixed days every year plus the
 * approximate Eid days), so a chosen pair of working days never falls on one. */
const FIXED_HOLIDAYS = ["1-1", "2-21", "3-26", "4-14", "5-1", "12-16", "12-25", "12-26"];
const MOVABLE_HOLIDAYS = [
  "2026-03-21",
  "2026-05-27",
  "2027-03-10",
  "2027-05-17",
  "2028-02-27",
  "2028-05-05",
];

function isHoliday(date: Date): boolean {
  return (
    FIXED_HOLIDAYS.includes(`${date.getMonth() + 1}-${date.getDate()}`) ||
    MOVABLE_HOLIDAYS.includes(isoDay(date))
  );
}

function workdays(weeksAhead: number): { start: string; end: string; year: number } {
  const date = new Date();
  date.setDate(date.getDate() + 28 + weeksAhead * 7);
  const next = () => {
    const day = new Date(date);
    day.setDate(day.getDate() + 1);
    return day;
  };
  while (date.getDay() !== 2 || isHoliday(date) || isHoliday(next()))
    date.setDate(date.getDate() + (date.getDay() === 2 ? 7 : 1));
  return { start: isoDay(date), end: isoDay(next()), year: date.getFullYear() };
}

/** Shows the month of `day` in the leave request calendar. */
async function showMonth(page: Page, day: string): Promise<void> {
  const want = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(
    new Date(`${day}T00:00:00`),
  );
  const title = page.locator("#day-picker-title");
  for (let guard = 0; guard < 24 && (await title.innerText()) !== want; guard += 1) {
    const target = new Date(`${day}T00:00:00`);
    const now = new Date();
    const later = target > new Date(now.getFullYear(), now.getMonth() + 1, 0);
    await page.getByRole("button", { name: later ? "Next month" : "Previous month" }).click();
  }
  await expect(title).toHaveText(want);
}

/** Chooses the days of a leave request in the one calendar: a tap on the first, a tap on the last. */
async function pickDays(page: Page, start: string, end: string): Promise<void> {
  await showMonth(page, start);
  await page.getByTestId(`leave-day-${start}`).click();
  if (end !== start) {
    await showMonth(page, end);
    await page.getByTestId(`leave-day-${end}`).click();
  }
}

async function whoAmI(page: Page): Promise<string> {
  const me = (await (await page.request.get("/api/v1/me")).json()) as {
    employee: { full_name: string };
  };
  return me.employee.full_name;
}

/** Shows the leave year in the year switch (it starts on this year). */
async function showYear(page: Page, year: number): Promise<void> {
  const value = page.locator(".year-value").first();
  for (let guard = 0; guard < 10 && (await value.innerText()) !== String(year); guard += 1)
    await page.getByRole("button", { name: "Next year" }).first().click();
  await expect(value).toHaveText(String(year));
}

const annualBalance = (page: Page) =>
  page.getByRole("listitem", { name: "Annual" }).locator(".balance-number");

async function balanceOf(page: Page, year: number): Promise<number> {
  await showYear(page, year);
  await expect(annualBalance(page)).toHaveText(/\d/);
  return Number(await annualBalance(page).innerText());
}

/** The balance settles on a value once the page has refetched. */
async function expectBalance(page: Page, year: number, value: number): Promise<void> {
  await showYear(page, year);
  await expect(annualBalance(page)).toHaveText(String(value));
}

test("an administrator turns Leave on through the Modules page and its areas appear", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "Approvals", exact: true })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "My leave", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Leave", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openNavigation(page);
  for (const link of ["Approvals", "My leave", "Team leave", "Leave report", "Leave settings"]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }
  await goTo(page, "Approval workflows");
  await expect(
    page.getByRole("heading", { name: "Approval workflows", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leave applications" })).toBeVisible();
  await expectAccessible(page);
});

test("the leave request has one calendar: tap, drag and keyboard choose the days", async ({
  browser,
  problems,
}) => {
  const { start, end } = workdays(7);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await goTo(employee, "My leave");
  await employee.getByRole("link", { name: "Request leave" }).first().click();
  await expect(employee.getByLabel("First day")).toHaveCount(0);
  await pick(employee, "Leave type", "Annual");
  await showMonth(employee, start);
  await expectAccessible(employee);

  // One tap is one day, and the half day option appears.
  await employee.getByTestId(`leave-day-${start}`).click();
  await expect(employee.getByText("1 working day", { exact: true })).toBeVisible();
  await expect(employee.getByLabel("Half day")).toBeEnabled();
  // A second tap makes the range; a third starts again.
  await employee.getByTestId(`leave-day-${end}`).click();
  await expect(employee.getByText("2 working days")).toBeVisible();
  await expect(employee.getByLabel("Half day")).toHaveCount(0);
  await employee.getByTestId(`leave-day-${start}`).click();
  await expect(employee.getByText("1 working day", { exact: true })).toBeVisible();

  // Dragging across days selects the range.
  const from = await employee.getByTestId(`leave-day-${start}`).boundingBox();
  const to = await employee.getByTestId(`leave-day-${end}`).boundingBox();
  if (!from || !to) throw new Error("calendar days are not visible");
  await employee.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await employee.mouse.down();
  await employee.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await employee.mouse.up();
  await expect(employee.getByText("2 working days")).toBeVisible();
  await expect(employee.getByTestId(`leave-day-${end}`)).toHaveAttribute("aria-selected", "true");

  // Keyboard: Enter selects the focused day, Shift + arrow extends.
  await employee.getByTestId(`leave-day-${start}`).focus();
  await employee.keyboard.press("Enter");
  await expect(employee.getByText("1 working day", { exact: true })).toBeVisible();
  await employee.keyboard.press("Shift+ArrowRight");
  await expect(employee.getByText("2 working days")).toBeVisible();
  await expect(employee.getByTestId(`leave-day-${end}`)).toHaveAttribute("aria-selected", "true");

  // Phone width and dark mode stay readable and accessible.
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);
  const box = await employee.locator(".day-picker").boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 375).toBe(true);
  await employee.context().close();
});

test("an employee requests leave, the manager approves it, and the employee sees the result", async ({
  browser,
  problems,
}) => {
  const { start, end, year } = workdays(0);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const employeeName = await whoAmI(employee);

  await goTo(employee, "My leave");
  await expect(employee.getByRole("heading", { name: "My leave", exact: true })).toBeVisible();
  await expect(employee.getByRole("listitem", { name: "Annual" })).toBeVisible();
  await expectAccessible(employee);
  const before = await balanceOf(employee, new Date().getFullYear());
  const beforeRequestYear = await balanceOf(employee, year);

  await employee.getByRole("link", { name: "Request leave" }).first().click();
  await pick(employee, "Leave type", "Annual");
  await pickDays(employee, start, end);
  await expect(employee.getByText("2 working days")).toBeVisible();
  await expect(employee.getByText(/Balance after, \d{4}:/)).toBeVisible();
  await employee.getByLabel("Reason").fill("Family event");
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Leave request sent")).toBeVisible();
  await expect(employee.getByRole("heading", { name: "My leave", exact: true })).toBeVisible();
  await expect(employee.locator(".pill", { hasText: "Pending" })).toBeVisible();
  await expectBalance(employee, year, beforeRequestYear - 2);
  expect(before).toBeGreaterThan(0);

  // The manager sees the waiting count, opens the request and approves it.
  await manager.reload();
  await expect(manager.getByText("1 waiting for your decision")).toBeAttached();
  await goTo(manager, "Approvals");
  await expectAccessible(manager);
  await manager.getByRole("link", { name: `Leave request from ${employeeName}` }).click();
  await expect(manager.getByText("Balance after this request")).toBeVisible();
  await expect(manager.getByText("Family event")).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = manager.getByRole("dialog");
  await dialog.getByLabel("Comment (optional)").fill("Enjoy");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText("Request approved")).toBeVisible();
  await expect(manager.locator(".pill", { hasText: "Approved" })).toBeVisible();
  await expect(manager.getByText("“Enjoy”")).toBeVisible();

  // The employee sees the approved status, the reduced balance and a notification.
  await employee.reload();
  await goTo(employee, "My leave");
  await expect(employee.locator(".pill", { hasText: "Approved" })).toBeVisible();
  await expectBalance(employee, year, beforeRequestYear - 2);
  await employee.getByRole("button", { name: /^Notifications, \d+ unread$/ }).click();
  const panel = employee.getByRole("region", { name: "Latest notifications" });
  await expect(panel.getByText("Request approved").first()).toBeVisible();
  await expectAccessible(employee);
  await panel.getByRole("link", { name: "See all notifications" }).click();
  await expect(employee.getByRole("heading", { name: "Notifications", exact: true })).toBeVisible();
  await expect(employee.getByText("Request approved").first()).toBeVisible();
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Mark all as read" }).click();
  await expect(employee.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();

  // The manager sees who is away on the team calendar.
  await goTo(manager, "Team leave");
  await expect(manager.getByRole("heading", { name: "Away this month" })).toBeVisible();
  await expectAccessible(manager);
  await employee.context().close();
  await manager.context().close();
});

test("a superior two levels up approves a request from the team tab", async ({
  browser,
  problems,
}) => {
  const { start, end } = workdays(4);
  const junior = await signedInPage(browser, JUNIOR, problems);
  const superior = await signedInPage(browser, MANAGER, problems);
  const juniorName = await whoAmI(junior);

  await goTo(junior, "My leave");
  await junior.getByRole("link", { name: "Request leave" }).first().click();
  await pick(junior, "Leave type", "Annual");
  await pickDays(junior, start, end);
  await expect(junior.getByText("2 working days")).toBeVisible();
  await expect(junior.getByText(/no approval is needed/)).toHaveCount(0);
  await junior.getByRole("button", { name: "Send request" }).click();
  await expect(junior.getByText("Leave request sent")).toBeVisible();

  // The request is assigned to the junior's line manager; the manager's manager sees it as a
  // team request, not as an item assigned to them.
  await goTo(superior, "Approvals");
  await expect(superior.getByRole("tab", { name: "Assigned to me" })).toBeVisible();
  await superior.getByRole("tab", { name: "My team's requests" }).click();
  await expectAccessible(superior);
  await superior.getByRole("link", { name: `Leave request from ${juniorName}` }).click();
  await expect(superior.getByText(/You are not the assigned approver/)).toBeVisible();
  await superior.getByRole("button", { name: "Approve", exact: true }).click();
  const dialog = superior.getByRole("dialog");
  await expect(dialog.getByText(`You are deciding as ${juniorName}'s superior.`)).toBeVisible();
  await dialog.getByLabel("Comment (optional)").fill("Approved from above");
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(superior.getByText("Request approved")).toBeVisible();
  await expect(superior.getByText(/approved as .+'s superior/)).toBeVisible();
  await expect(superior.getByText("“Approved from above”")).toBeVisible();
  await expectAccessible(superior);

  // The junior sees the result.
  await junior.reload();
  await goTo(junior, "My leave");
  await expect(junior.locator(".pill", { hasText: "Approved" })).toBeVisible();
  await junior.context().close();
  await superior.context().close();
});

test("a manager rejects a request with a comment and the employee gets the days back", async ({
  browser,
  problems,
}) => {
  const { start, end, year } = workdays(2);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const employeeName = await whoAmI(employee);

  await goTo(employee, "My leave");
  const before = await balanceOf(employee, year);
  await employee.getByRole("link", { name: "Request leave" }).first().click();
  await pick(employee, "Leave type", "Annual");
  await pickDays(employee, start, end);
  await expect(employee.getByText("2 working days")).toBeVisible();
  await employee.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Leave request sent")).toBeVisible();
  await expectBalance(employee, year, before - 2);

  await goTo(manager, "Approvals");
  await manager.getByRole("link", { name: `Leave request from ${employeeName}` }).click();
  await manager.getByRole("button", { name: "Reject", exact: true }).click();
  const dialog = manager.getByRole("dialog");
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(dialog.getByText("Write a comment to reject.")).toBeVisible();
  await dialog.getByLabel(/Why are you rejecting it/).fill("The team is short that week");
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(manager.getByText("Request rejected")).toBeVisible();
  await expect(manager.getByText("“The team is short that week”")).toBeVisible();

  await employee.reload();
  await goTo(employee, "My leave");
  await expect(employee.locator(".pill", { hasText: "Rejected" })).toBeVisible();
  await expectBalance(employee, year, before);
  await employee.getByRole("table").getByRole("link").first().click();
  await employee.getByRole("link", { name: "See approval progress" }).click();
  await expect(employee.getByText("“The team is short that week”")).toBeVisible();
  await expectAccessible(employee);
  await employee.context().close();
  await manager.context().close();
});

test("an employee applies again after a rejection, once", async ({ browser, problems }) => {
  const { start, end, year } = workdays(5);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const employeeName = await whoAmI(employee);

  await goTo(employee, "My leave");
  await employee.getByRole("link", { name: "Request leave" }).first().click();
  await pick(employee, "Leave type", "Annual");
  await pickDays(employee, start, end);
  await expect(employee.getByText("2 working days")).toBeVisible();
  await employee.getByLabel("Reason").fill("Conference");
  await employee.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Leave request sent")).toBeVisible();

  await goTo(manager, "Approvals");
  await manager.getByRole("link", { name: `Leave request from ${employeeName}` }).click();
  await manager.getByRole("button", { name: "Reject", exact: true }).click();
  const dialog = manager.getByRole("dialog");
  await dialog.getByLabel(/Why are you rejecting it/).fill("Please move it a week");
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(manager.getByText("Request rejected")).toBeVisible();

  // The employee opens the rejected request and applies again, starting from it.
  await employee.reload();
  await goTo(employee, "My leave");
  await employee
    .getByRole("row", { name: /Rejected/ })
    .getByRole("link")
    .first()
    .click();
  await expectAccessible(employee);
  await employee.getByRole("link", { name: "Apply again" }).click();
  await expect(employee.getByRole("heading", { name: "Apply again" })).toBeVisible();
  await expect(employee.getByLabel("Reason")).toHaveValue("Conference");
  await expect(employee.getByTestId(`leave-day-${start}`)).toHaveAttribute("aria-selected", "true");
  await expect(employee.getByText("2 working days")).toBeVisible();
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Leave request sent")).toBeVisible();
  await expect(employee.locator(".pill", { hasText: "Pending" })).toBeVisible();

  // The rejected request no longer offers it, and the manager has the new request to decide.
  await employee
    .getByRole("row", { name: /Rejected/ })
    .getByRole("link")
    .first()
    .click();
  await expect(employee.getByRole("link", { name: "Apply again" })).toHaveCount(0);
  await manager.reload();
  await goTo(manager, "Approvals");
  await expect(
    manager.getByRole("link", { name: `Leave request from ${employeeName}` }),
  ).toBeVisible();
  expect(year).toBeGreaterThan(2000);
  await employee.context().close();
  await manager.context().close();
});

test("HR adds a leave type and a holiday, adjusts a balance and downloads the report", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, HR, problems);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const employeeName = await whoAmI(employee);
  await employee.context().close();
  const year = new Date().getFullYear();

  await goTo(hr, "Leave settings");
  await expect(hr.getByRole("heading", { name: "Leave settings", exact: true })).toBeVisible();
  await hr.getByRole("button", { name: "Add leave type" }).click();
  let dialog = hr.getByRole("dialog");
  await dialog.getByLabel("Name").fill(`Study ${run}`);
  await dialog.getByLabel("Code").fill(`ST${run}`.slice(0, 20).toUpperCase());
  await dialog.getByLabel("Days per year").fill("5");
  await dialog.getByLabel("Allow half days").check();
  await dialog.getByText("Colour 6", { exact: true }).click({ force: true });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Leave type added")).toBeVisible();
  await expect(hr.getByRole("cell", { name: `Study ${run}`, exact: true })).toBeVisible();

  await hr.getByRole("button", { name: "Add holiday" }).click();
  dialog = hr.getByRole("dialog");
  await dialog.getByLabel("Date").fill(`${year}-03-17`);
  await dialog.getByLabel("Name").fill(`Founders day ${run}`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Holiday added")).toBeVisible();
  await expect(hr.getByRole("cell", { name: `Founders day ${run}`, exact: true })).toBeVisible();
  await expectAccessible(hr);

  // An adjustment from the employee's profile.
  const found = (await (
    await hr.request.get(`/api/v1/employees?q=${encodeURIComponent(employeeName)}`)
  ).json()) as { results: { id: string }[] };
  await hr.goto(`/employees/${found.results[0]?.id}?tab=leave`);
  await expect(hr.getByRole("heading", { name: "Leave balances" })).toBeVisible();
  await hr.getByRole("button", { name: "Adjust balance" }).click();
  dialog = hr.getByRole("dialog");
  // The dialog focuses its first field, which opens the list; typing avoids clicking through it.
  await dialog.getByRole("combobox", { name: "Leave type", exact: true }).fill("Annual");
  await hr
    .getByRole("listbox", { name: "Leave type", exact: true })
    .getByRole("option", { name: "Annual" })
    .click();
  await dialog.getByLabel(/Days to add or remove/).fill("1.5");
  await dialog.getByLabel("Reason").fill("Worked on a public holiday");
  await dialog.getByRole("button", { name: "Save adjustment" }).click();
  await expect(hr.getByText("Balance adjusted")).toBeVisible();
  await expect(hr.getByText("Worked on a public holiday")).toBeVisible();
  await expectAccessible(hr);

  await goTo(hr, "Leave report");
  await expect(hr.getByRole("heading", { name: "Leave report", exact: true })).toBeVisible();
  await expectAccessible(hr);
  const download = hr.waitForEvent("download");
  await hr.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^leave-report-.*\.csv$/);
  await hr.context().close();
});

test("leave and approval pages fit a phone-sized screen", async ({ browser, problems }) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await employee.setViewportSize({ width: 375, height: 800 });
  const overflows = () =>
    employee.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  for (const link of ["My leave", "Approvals"]) {
    await goTo(employee, link);
    await expect(employee.getByRole("heading", { name: link, exact: true })).toBeVisible();
    expect(await overflows(), `${link} overflows the page`).toBe(false);
    await expectAccessible(employee);
  }
  await employee.getByRole("button", { name: /^Notifications/ }).click();
  await expect(employee.getByRole("region", { name: "Latest notifications" })).toBeVisible();
  expect(await overflows(), "the notification panel overflows the page").toBe(false);
  await expectAccessible(employee);
  await employee.keyboard.press("Escape");
  await employee.goto("/leave/request");
  await expect(employee.getByRole("heading", { name: "Request leave", exact: true })).toBeVisible();
  expect(await overflows(), "Request leave overflows the page").toBe(false);
  await expectAccessible(employee);
  // Dark mode follows the system setting and keeps the same contrast.
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);
  await goTo(employee, "My leave");
  await expect(employee.getByRole("heading", { name: "My leave", exact: true })).toBeVisible();
  await expectAccessible(employee);
  await employee.getByRole("button", { name: /^Notifications/ }).click();
  await expectAccessible(employee);
  await employee.context().close();
});

// --- Phase 2, P2-B: HR records --------------------------------------------------------------------

const RECORDS = "hrrecords@example.invalid";
const PDF = {
  name: "safety.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
};
let newcomer = ""; // the employee HR adds in the second journey
let newcomerUrl = "";

test("an administrator turns HR on and adds a required onboarding field, a document type and a template", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "HR settings", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Human resources", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await goTo(page, "HR settings");
  await expect(page.getByRole("heading", { name: "HR settings", exact: true })).toBeVisible();
  // The approved personal and employment fields are there, marked as built in.
  const personal = page.getByRole("list", { name: "Personal", exact: true });
  await expect(personal.locator("strong", { hasText: "Date of birth" })).toBeVisible();
  await expect(personal.getByText("Built in").first()).toBeVisible();
  await expectAccessible(page);

  // A custom required single-choice field shown when adding an employee.
  await page.getByRole("button", { name: "Add field to Personal" }).click();
  let dialog = page.getByRole("dialog", { name: "Add field" });
  await dialog.getByLabel("Label", { exact: true }).fill("Blood group");
  await dialog.getByLabel("Field type", { exact: true }).selectOption({ label: "One choice" });
  for (const [index, name] of ["A+", "B+", "O+"].entries()) {
    await dialog.getByRole("button", { name: "Add choice" }).click();
    await dialog.getByLabel(`Choice ${index + 1}`, { exact: true }).fill(name);
  }
  const preview = dialog.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("radio", { name: "A+" })).toBeVisible();
  await dialog.getByRole("switch", { name: "Required", exact: true }).check();
  await dialog.getByRole("switch", { name: "Show when adding an employee" }).check();
  await dialog.getByRole("switch", { name: "The employee can change this at any time" }).check();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Field added")).toBeVisible();
  await expect(personal.locator("strong", { hasText: "Blood group" })).toBeVisible();

  // A built-in field keeps its type.
  await page.getByRole("button", { name: "Edit Gender" }).click();
  dialog = page.getByRole("dialog", { name: "Edit field" });
  await expect(dialog.getByLabel("Field type", { exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Fields can be moved without dragging.
  await page.getByRole("button", { name: "Move Blood group up" }).click();
  await expect(page.getByRole("button", { name: "Move Blood group down" })).toBeEnabled();

  await page.getByRole("tab", { name: "Document types" }).click();
  await page.getByRole("button", { name: "Add document type" }).click();
  dialog = page.getByRole("dialog", { name: "Add document type" });
  await dialog.getByLabel("Name", { exact: true }).fill("Certificate");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Document type added")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Certificate", exact: true })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("tab", { name: "Onboarding templates" }).click();
  await page.getByRole("button", { name: "Add template" }).click();
  dialog = page.getByRole("dialog", { name: "Add template" });
  await dialog.getByLabel("Template name", { exact: true }).fill("Standard onboarding");
  await dialog.getByRole("switch", { name: "Start automatically for every new employee" }).check();
  await dialog.getByRole("button", { name: "Add task" }).click();
  // Tasks finish by evidence: a recorded laptop, a note, an uploaded document.
  await dialog.getByLabel("Task 1 title", { exact: true }).fill("Prepare a laptop");
  await dialog
    .getByLabel("What finishes task 1", { exact: true })
    .selectOption({ label: "Equipment is recorded" });
  await dialog
    .getByLabel("Kind of equipment (task 1)", { exact: true })
    .selectOption({ label: "Laptop" });
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByLabel("Task 2 title", { exact: true }).fill("Welcome chat");
  await dialog
    .getByLabel("Who does task 2", { exact: true })
    .selectOption({ label: "The line manager" });
  await dialog.getByLabel("Days after the start for task 2", { exact: true }).fill("3");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByLabel("Task 3 title", { exact: true }).fill("Collect the signed contract");
  await dialog
    .getByLabel("What finishes task 3", { exact: true })
    .selectOption({ label: "A document is uploaded" });
  await pick(dialog, "Document type (task 3)", "Certificate");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByLabel("Task 4 title", { exact: true }).fill("Create the sign-in account");
  await dialog
    .getByLabel("What finishes task 4", { exact: true })
    .selectOption({ label: "The employee has a sign-in account" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Template added")).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Standard onboarding" }).getByText("Prepare a laptop"),
  ).toBeVisible();
  await expectAccessible(page);
});

test("HR adds an employee, must fill the new field, and the profile shows it with the onboarding tasks", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, RECORDS, problems);
  newcomer = `Hira${run} Records`;
  await hr.goto("/employees/new");
  await hr.getByLabel("First name").fill(`Hira${run}`);
  await hr.getByLabel("Last name").fill("Records");
  // The new field is asked in the first step and cannot be skipped.
  await expect(hr.getByRole("group", { name: "Blood group" })).toBeVisible();
  await hr.getByRole("button", { name: "Continue" }).click();
  await expect(hr.getByText("This field is required.")).toBeVisible();
  await expect(hr.getByLabel("First name")).toBeVisible();
  await hr.getByRole("radio", { name: "A+" }).check();
  await expectAccessible(hr);
  await hr.getByRole("button", { name: "Continue" }).click();
  await pick(hr, "Branch");
  await pick(hr, "Department");
  await hr.getByRole("button", { name: "Add employee" }).click();
  await expect(hr.getByText(`${newcomer} was added`)).toBeVisible();
  await expect(hr.getByText("HR details saved")).toBeVisible();
  await hr.getByRole("link", { name: "Open profile" }).click();
  await expect(hr.getByRole("heading", { name: newcomer })).toBeVisible();
  newcomerUrl = new URL(hr.url()).pathname;

  // The profile shows the value; nothing is missing.
  const row = hr.locator(".detail-row").filter({ hasText: "Blood group" });
  await expect(row.getByText("A+", { exact: true })).toBeVisible();
  await expect(hr.getByText(/required field/)).toHaveCount(0);
  await expectAccessible(hr);

  // History starts with the joining entry; the default template gave the first tasks.
  await hr.getByRole("tab", { name: "History" }).click();
  await expect(hr.getByText("Joined", { exact: false }).first()).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole("tab", { name: "Onboarding" }).click();
  const checklist = hr.getByRole("region", { name: "Standard onboarding" });
  await expect(checklist.locator("strong", { hasText: "Prepare a laptop" })).toBeVisible();
  await expect(checklist.getByText(/0 of 4 done/)).toBeVisible();
  // No done button for a task that finishes by evidence.
  await expect(checklist.getByRole("button", { name: /Mark Prepare a laptop done/ })).toHaveCount(
    0,
  );
  await expectAccessible(hr);

  // Recording the laptop from the task finishes it, and the task shows what was recorded.
  await checklist.getByRole("button", { name: /Record the laptop/ }).click();
  let dialog = hr.getByRole("dialog", { name: "Add equipment" });
  await expect(dialog.getByLabel("Kind", { exact: true })).toHaveValue("laptop");
  await dialog.getByLabel("Make and model", { exact: true }).fill("Dell Latitude 5440");
  await dialog.getByLabel("Serial number or asset tag", { exact: true }).fill(`DL-${run}`);
  await expectAccessible(hr);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Equipment recorded")).toBeVisible();
  await expect(checklist.getByText(`Dell Latitude 5440 · DL-${run}`)).toBeVisible();
  await expect(checklist.getByText(/1 of 4 done/)).toBeVisible();

  // The same serial cannot go to a second person while it is out.
  await hr.getByRole("tab", { name: "Equipment" }).click();
  await expect(hr.getByRole("table", { name: "Equipment of this person" })).toContainText(
    `DL-${run}`,
  );
  await hr.getByRole("button", { name: "Add equipment" }).click();
  dialog = hr.getByRole("dialog", { name: "Add equipment" });
  await dialog.getByLabel("Make and model", { exact: true }).fill("Other laptop");
  await dialog.getByLabel("Serial number or asset tag", { exact: true }).fill(`dl-${run}`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByText(/already issued to someone/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await hr.getByRole("tab", { name: "Onboarding" }).click();

  // A plain task needs a note before it is done.
  await checklist.getByRole("button", { name: "Mark Welcome chat done" }).click();
  dialog = hr.getByRole("dialog", { name: "Mark Welcome chat done" });
  await dialog.getByRole("button", { name: "Mark done" }).click();
  await expect(dialog.getByText("Say briefly what was done.")).toBeVisible();
  await expectAccessible(hr);
  await dialog.getByLabel("What was done", { exact: true }).fill("Coffee with the team lead");
  await dialog.getByRole("button", { name: "Mark done" }).click();
  await expect(hr.getByText("Task updated")).toBeVisible();
  await expect(checklist.getByText("Note: Coffee with the team lead")).toBeVisible();
  await expect(checklist.getByText(/2 of 4 done/)).toBeVisible();

  // The signed contract is uploaded from its task, with the type already chosen.
  await checklist.getByRole("button", { name: /Upload.*Collect the signed contract/ }).click();
  dialog = hr.getByRole("dialog", { name: "Add document" });
  await expect(dialog.getByRole("combobox", { name: "Document type" })).toHaveValue(/Certificate/);
  await dialog.getByLabel("Title", { exact: true }).fill(`Contract ${run}`);
  await dialog.getByLabel("File", { exact: true }).setInputFiles(PDF);
  await expect(dialog.getByText("safety.pdf").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Document added")).toBeVisible();
  await expect(checklist.getByText(/3 of 4 done/)).toBeVisible();
  await expect(checklist.getByRole("button", { name: /safety\.pdf/ }).first()).toBeVisible();
  await expectAccessible(hr);

  // A person who will not sign in: HR closes the account task as not needed, with a reason.
  await checklist
    .getByRole("button", { name: "Not needed for this employee: Create the sign-in account" })
    .click();
  dialog = hr.getByRole("dialog", {
    name: "Create the sign-in account: not needed for this employee",
  });
  await dialog.getByRole("button", { name: "Close as not needed" }).click();
  await expect(dialog.getByText("Say why it is not needed.")).toBeVisible();
  await expectAccessible(hr);
  await dialog
    .getByLabel("Why is it not needed?", { exact: true })
    .fill("Works from the shared kiosk");
  await dialog.getByRole("button", { name: "Close as not needed" }).click();
  await expect(checklist.getByText("Reason: Works from the shared kiosk")).toBeVisible();
  await expect(checklist.getByText(/4 of 4 done/)).toBeVisible();
  await expectAccessible(hr);
  await hr.context().close();
});

test("a history note is added and an employee record that lacks the field shows it as missing", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, RECORDS, problems);
  await hr.goto(newcomerUrl);
  await hr.getByRole("tab", { name: "History" }).click();
  await hr.getByRole("button", { name: "Add note" }).click();
  const dialog = hr.getByRole("dialog", { name: "Add an entry" });
  await dialog.getByLabel("Text", { exact: true }).fill(`Completed induction ${run}`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Entry added")).toBeVisible();
  await expect(hr.getByText(`Completed induction ${run}`)).toBeVisible();

  // An existing employee has no blood group yet: the profile says what is missing.
  const found = (await (
    await hr.request.get("/api/v1/employees?page_size=5&status=active")
  ).json()) as { results: { id: string; full_name: string }[] };
  const other = found.results.find((e) => e.full_name !== newcomer);
  await hr.goto(`/employees/${other?.id}`);
  await expect(hr.getByText("1 required field missing")).toBeVisible();
  await expectAccessible(hr);
  await hr.context().close();
});

test("an employee edits an allowed field on My HR record and sees the rest read-only", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  // My HR record is part of My profile now (account menu).
  await employee.getByRole("button", { name: "Account menu" }).click();
  await employee.getByRole("menuitem", { name: "My profile" }).click();
  await expect(employee).toHaveURL(/\/employees\/[^/?]+/);
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Edit Personal", exact: true }).click();
  // Only the field marked "The employee can change this at any time" is in the form.
  await expect(employee.getByRole("group", { name: "Blood group" })).toBeVisible();
  await expect(employee.getByLabel("Date of birth")).toHaveCount(0);
  await employee.getByRole("radio", { name: "B+" }).check();
  await employee.getByRole("button", { name: "Save" }).click();
  await expect(employee.getByText("Personal saved")).toBeVisible();
  const row = employee.locator(".detail-row").filter({ hasText: "Blood group" });
  await expect(row.getByText("B+", { exact: true })).toBeVisible();
  await expectAccessible(employee);
  await employee.context().close();
});

test("HR uploads a document with an expiry date, and HR and the employee can download it", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const employeeName = await whoAmI(employee);
  const hr = await signedInPage(browser, RECORDS, problems);
  const found = (await (
    await hr.request.get(`/api/v1/employees?q=${encodeURIComponent(employeeName)}`)
  ).json()) as { results: { id: string }[] };
  await hr.goto(`/employees/${found.results[0]?.id}?tab=documents`);
  await hr.getByRole("button", { name: "Add document" }).click();
  const dialog = hr.getByRole("dialog", { name: "Add document" });
  await pick(dialog, "Document type", "Certificate");
  await dialog.getByLabel("Title", { exact: true }).fill(`Safety certificate ${run}`);
  await dialog.getByLabel("File", { exact: true }).setInputFiles(PDF);
  await expect(dialog.getByText("safety.pdf").first()).toBeVisible();
  const soon = new Date();
  soon.setDate(soon.getDate() + 10);
  await dialog.getByLabel("Expires on", { exact: true }).fill(isoDay(soon));
  await expectAccessible(hr);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByText("Document added")).toBeVisible();
  const list = hr.getByRole("list", { name: "Documents", exact: true });
  const doc = list.getByRole("listitem").filter({ hasText: `Safety certificate ${run}` });
  await expect(doc).toBeVisible();
  await expect(doc.getByText("Expires soon")).toBeVisible();
  await expectAccessible(hr);
  const hrDownload = hr.waitForEvent("download");
  await doc.getByRole("button", { name: "Download safety.pdf" }).click();
  expect((await hrDownload).suggestedFilename()).toBe("safety.pdf");
  // A PDF also opens inside the application.
  await doc.getByRole("button", { name: "Open safety.pdf" }).click();
  await expect(hr.getByRole("dialog").locator('iframe[title="safety.pdf"]')).toHaveAttribute(
    "src",
    /\/api\/v1\/files\/[^/]+\/view$/,
  );
  await hr.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  // The employee sees the document on My profile and can open it.
  await employee.goto("/my-hr");
  await expect(employee).toHaveURL(/\/employees\/[^/?]+/);
  await employee.getByRole("tab", { name: "Documents" }).click();
  const mine = employee
    .getByRole("list", { name: "Documents", exact: true })
    .getByRole("listitem")
    .filter({ hasText: `Safety certificate ${run}` });
  await expect(mine).toBeVisible();
  await expect(mine.getByRole("button", { name: /Delete/ })).toHaveCount(0);
  const ownDownload = employee.waitForEvent("download");
  await mine.getByRole("button", { name: "Download safety.pdf" }).click();
  expect((await ownDownload).suggestedFilename()).toBe("safety.pdf");
  await employee.getByRole("tab", { name: "My tasks" }).click();
  await expect(employee.getByRole("heading", { name: "My tasks" })).toBeVisible();

  // HR removes it; it disappears for both.
  await doc.getByRole("button", { name: /Delete/ }).click();
  await hr
    .getByRole("dialog", { name: "Remove this document?" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(hr.getByText("Document removed")).toBeVisible();
  await expect(doc).toHaveCount(0);
  await hr.context().close();
  await employee.context().close();
});

test("HR requests a field and a document; the employee fills and uploads them and the profile becomes complete", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const employeeName = await whoAmI(employee);
  const hr = await signedInPage(browser, RECORDS, problems);
  const found = (await (
    await hr.request.get(`/api/v1/employees?q=${encodeURIComponent(employeeName)}`)
  ).json()) as { results: { id: string }[] };
  const profile = `/employees/${found.results[0]?.id}`;

  // The required Blood group is filled and the Certificate was removed: nothing is missing.
  await hr.goto(profile);
  const bar = hr.getByTestId("hr-completion");
  await expect(bar.getByText("Complete", { exact: true })).toBeVisible();
  await expectAccessible(hr);

  // HR asks for the permanent address and a certificate, with a note.
  await hr.getByRole("button", { name: "Request from employee" }).click();
  const ask = hr.getByRole("dialog", { name: /^Request from / });
  await ask.getByRole("checkbox", { name: /^Permanent address/ }).check();
  await ask.getByRole("checkbox", { name: "Certificate", exact: true }).check();
  await ask.getByLabel("Note to the employee (optional)").fill("Needed for the pension form");
  await expectAccessible(hr);
  await ask.getByRole("button", { name: "Send request" }).click();
  await expect(hr.getByText("Request sent.")).toBeVisible();
  await expect(bar.getByText("2 items missing")).toBeVisible();
  const open = hr.getByRole("region", { name: "Open requests" });
  await expect(open.getByText("Permanent address")).toBeVisible();
  await expect(open.getByText("Certificate")).toBeVisible();

  // The employee sees the banner and the count, fills the field in place and uploads the file.
  await employee.goto("/");
  await expect(employee.getByRole("link", { name: /Complete your profile \(2\)/ })).toBeVisible();
  await employee.goto("/my-hr?tab=requests");
  await expect(employee.getByTestId("requests-banner")).toContainText(
    "HR asked you to complete 2 items",
  );
  await expect(employee.getByRole("tab", { name: "Requests (2)" })).toBeVisible();
  await expect(employee.getByText("Needed for the pension form")).toBeVisible();
  await expectAccessible(employee);
  await employee.getByLabel("Permanent address").fill("House 4, Road 2, Dhaka");
  await employee.getByRole("button", { name: "Save Permanent address" }).click();
  await expect(employee.getByText("Saved.")).toBeVisible();
  await expect(employee.getByRole("tab", { name: "Requests (1)" })).toBeVisible();
  await employee.getByRole("button", { name: "Upload Certificate" }).click();
  const upload = employee.getByRole("dialog", { name: "Upload Certificate" });
  await upload.getByLabel("File", { exact: true }).setInputFiles(PDF);
  await expect(upload.getByText("safety.pdf").first()).toBeVisible();
  await upload.getByRole("button", { name: "Save" }).click();
  await expect(employee.getByText("Document uploaded.")).toBeVisible();

  // The request closed by itself and the profile is complete, for both.
  await expect(employee.getByTestId("requests-banner")).toContainText("Your profile is complete");
  await expect(employee.getByRole("tab", { name: "Requests", exact: true })).toBeVisible();
  await expectAccessible(employee);
  await hr.goto(profile);
  await expect(
    hr.getByTestId("hr-completion").getByText("Complete", { exact: true }),
  ).toBeVisible();
  await expect(hr.getByRole("region", { name: "Open requests" })).toHaveCount(0);
  await expect(
    hr.getByRole("region", { name: "Earlier requests" }).getByText("Completed"),
  ).toBeVisible();
  await hr.getByRole("tab", { name: "Documents" }).click();
  await expect(
    hr.getByRole("list", { name: "Documents", exact: true }).getByRole("listitem"),
  ).toHaveCount(1);
  await hr.context().close();
  await employee.context().close();
});

test("HR pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, RECORDS, problems);
  await hr.setViewportSize({ width: 375, height: 800 });
  const overflows = () =>
    hr.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  await hr.goto(newcomerUrl);
  for (const tab of ["Personal", "Documents", "History", "Onboarding"]) {
    await hr.getByRole("tab", { name: tab, exact: true }).click();
    expect(await overflows(), `${tab} tab overflows the page`).toBe(false);
  }
  await hr.getByRole("tab", { name: "Onboarding", exact: true }).click();
  await hr.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(hr);
  await hr.goto("/employees/new");
  await expect(hr.getByRole("group", { name: "Blood group" })).toBeVisible();
  expect(await overflows(), "add employee overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.context().close();

  const admin = await signedInPage(browser, OPERATOR, problems);
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.goto("/settings/hr");
  await expect(admin.getByRole("heading", { name: "HR settings", exact: true })).toBeVisible();
  expect(
    await admin.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
    "HR settings overflows the page",
  ).toBe(false);
  await admin.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(admin);
  await admin.getByRole("button", { name: "Add field to Personal" }).click();
  expect(
    await admin.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
    "the field dialog overflows the page",
  ).toBe(false);
  await expectAccessible(admin);
  await admin.context().close();
});

// --- Phase 2, P2-D: Attendance ---------------------------------------------------------------------

/** The most recent weekday before today (the seeded organization rests on Saturday and Sunday). */
function lastWeekday(): Date {
  const date = new Date();
  do date.setDate(date.getDate() - 1);
  while (
    date.getDay() === 0 ||
    date.getDay() === 6 ||
    // A corrected holiday is not a present day.
    FIXED_HOLIDAYS.includes(`${date.getMonth() + 1}-${date.getDate()}`) ||
    MOVABLE_HOLIDAYS.includes(isoDay(date))
  );
  return date;
}

/** "Tue, Dec 15", the way the calendar names a day. */
const dayName = (date: Date) =>
  new Intl.DateTimeFormat("en", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())));

let attendanceEmployee = ""; // the full name of the employee behind EMPLOYEE

test("an administrator turns Attendance on, allows web check-in and sets up a shift and a check-in area", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  attendanceEmployee = await whoAmI(employee);
  await employee.context().close();

  const page = await signedInPage(browser, OPERATOR, problems);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "My attendance", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Attendance", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openNavigation(page);
  for (const link of [
    "My attendance",
    "Team attendance",
    "Attendance report",
    "Attendance settings",
  ]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }

  await goTo(page, "Attendance settings");
  // The page title and the settings card share the name; once the tab has rendered both exist.
  await expect(
    page.getByRole("heading", { level: 1, name: "Attendance settings", exact: true }),
  ).toBeVisible();
  const web = page.getByRole("switch", { name: "Allow check-in on the web" });
  await expect(web).not.toBeChecked();
  await web.click();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Attendance settings saved")).toBeVisible();
  await expect(web).toBeChecked();

  // A shift, assigned to the employee.
  await page.getByRole("tab", { name: "Shifts", exact: true }).click();
  // An empty list shows the action twice (page header and empty state): either opens the form.
  await page.getByRole("button", { name: "Add a shift" }).first().click();
  const shift = page.getByRole("dialog");
  await shift.getByLabel("Name", { exact: true }).fill(`General ${run}`);
  await expectAccessible(page);
  await shift.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Shift saved")).toBeVisible();
  await expect(page.getByRole("cell", { name: `General ${run}`, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Assign a shift" }).click();
  const assign = page.getByRole("dialog");
  await pick(assign, "People", attendanceEmployee, attendanceEmployee);
  await expect(assign.getByRole("button", { name: `Remove ${attendanceEmployee}` })).toBeVisible();
  await assign.getByRole("button", { name: "Assign a shift" }).click();
  await expect(page.getByText("Shift assigned")).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(attendanceEmployee) }).first(),
  ).toBeVisible();
  await expectAccessible(page);

  // A check-in area for a branch.
  await page.getByRole("tab", { name: "Check-in areas", exact: true }).click();
  await page
    .getByRole("button", { name: /^Set the area of / })
    .first()
    .click();
  const area = page.getByRole("dialog");
  await area.getByLabel("Latitude").fill("23.8103");
  await area.getByLabel("Longitude").fill("90.4125");
  await expectAccessible(page);
  await area.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Check-in area saved")).toBeVisible();
  await expect(page.getByRole("cell", { name: "23.810300" })).toBeVisible();
  await expectAccessible(page);
  await page.context().close();
});

test("an employee checks in and out and the manager sees them on the team board", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  await goTo(employee, "My attendance");
  await expect(employee.getByRole("heading", { name: "My attendance", exact: true })).toBeVisible();
  await expect(employee.getByText("You have not checked in today.")).toBeVisible();
  await expect(employee.getByRole("list", { name: "Legend" })).toBeVisible();
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Check in" }).click();
  await expect(employee.getByText("Checked in", { exact: true })).toBeVisible();
  await expect(employee.getByText(/^Checked in at \d\d:\d\d$/)).toBeVisible();
  // The browser shared its position, so there is no "not shared" note.
  await expect(employee.getByText(/Your location was not shared/)).toHaveCount(0);
  await expect(employee.getByRole("button", { name: "Check out" })).toBeVisible();
  await expect(employee.getByRole("button", { name: "Check in" })).toHaveCount(0);
  await expectAccessible(employee);

  // The manager sees the person who is in, still without a check-out.
  await goTo(manager, "Team attendance");
  await expect(
    manager.getByRole("heading", { name: "Team attendance", exact: true }),
  ).toBeVisible();
  const row = manager.getByRole("row", { name: new RegExp(attendanceEmployee) });
  await expect(row).toBeVisible();
  await expect(row.getByText("Still in")).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("combobox", { name: "Filter by status" }).selectOption("absent");
  await expect(manager.getByRole("row", { name: new RegExp(attendanceEmployee) })).toHaveCount(0);
  await manager.getByRole("combobox", { name: "Filter by status" }).selectOption("");
  await expect(manager.getByRole("row", { name: new RegExp(attendanceEmployee) })).toBeVisible();

  // Check out a moment later; the board shows the check-out time instead.
  await employee.waitForTimeout(1200);
  await employee.getByRole("button", { name: "Check out" }).click();
  await expect(employee.getByText("Checked out", { exact: true })).toBeVisible();
  await expect(employee.getByText(/Checked in at \d\d:\d\d and out at \d\d:\d\d\./)).toBeVisible();
  await manager.reload();
  const after = manager.getByRole("row", { name: new RegExp(attendanceEmployee) });
  await expect(after).toBeVisible();
  await expect(after.getByText("Still in")).toHaveCount(0);

  // Home counts the person who is in.
  await manager.goto("/");
  await expect(manager.getByText("Present today")).toBeVisible();
  const present = Number(await manager.getByTestId("att-home-present").innerText());
  expect(present).toBeGreaterThanOrEqual(1);
  await expectAccessible(manager);
  await employee.context().close();
  await manager.context().close();
});

test("an employee requests a correction, the manager approves it in the inbox, and the report shows it", async ({
  browser,
  problems,
}) => {
  const target = lastWeekday();
  const targetDay = isoDay(target);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);

  await goTo(employee, "My attendance");
  await employee.getByRole("button", { name: "Request a correction" }).first().click();
  const form = employee.getByRole("dialog");
  await form.getByLabel("Day", { exact: true }).fill(targetDay);
  await form.getByLabel("Check-in", { exact: true }).fill("09:00");
  await form.getByLabel("Check-out", { exact: true }).fill("17:30");
  await form.getByLabel("Reason").fill(`Phone battery died ${run}`);
  await expectAccessible(employee);
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Correction request sent")).toBeVisible();
  await expect(employee.getByText(`Phone battery died ${run}`)).toBeVisible();
  await expect(employee.getByText("Waiting for approval")).toBeVisible();

  // The manager finds it in the inbox, with the recorded and requested times side by side.
  await manager.reload();
  await goTo(manager, "Approvals");
  await manager
    .getByRole("link", { name: `Attendance correction from ${attendanceEmployee}` })
    .first()
    .click();
  const compare = manager.getByRole("group", { name: "Recorded and requested" });
  await expect(compare).toBeVisible();
  await expect(compare.getByText("Nothing recorded")).toBeVisible();
  await expect(compare.getByText(/09:00/)).toBeVisible();
  await expect(compare.getByText(/17:30/)).toBeVisible();
  await expect(manager.getByText(`Phone battery died ${run}`)).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  const decision = manager.getByRole("dialog");
  await decision.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText("Request approved")).toBeVisible();

  // The employee sees the result on the day itself.
  await employee.reload();
  await goTo(employee, "My attendance");
  await expect(employee.getByText("Approved", { exact: true }).first()).toBeVisible();
  if (target.getMonth() !== new Date().getMonth())
    await employee.getByRole("button", { name: "Previous month" }).click();
  await employee.getByRole("button", { name: new RegExp(`^${dayName(target)}, `) }).click();
  const detail = employee.locator(".att-detail");
  await expect(detail.getByText("Corrected", { exact: true })).toBeVisible();
  await expect(detail.getByText("09:00", { exact: true })).toBeVisible();
  await expect(detail.getByText("17:30", { exact: true })).toBeVisible();
  await expectAccessible(employee);

  // The manager's monthly report counts the day.
  await goTo(manager, "Attendance report");
  await expect(
    manager.getByRole("heading", { name: "Attendance report", exact: true }),
  ).toBeVisible();
  if (target.getMonth() !== new Date().getMonth())
    await manager.getByRole("button", { name: "Previous month" }).click();
  const line = manager.getByRole("row", { name: new RegExp(attendanceEmployee) });
  await expect(line).toBeVisible();
  const cells = line.getByRole("cell");
  expect(Number(await cells.nth(1).innerText())).toBeGreaterThanOrEqual(1);
  expect(Number(await cells.nth(7).innerText())).toBeGreaterThanOrEqual(7.5);
  await expectAccessible(manager);
  const download = manager.waitForEvent("download");
  await manager.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^attendance-\d{4}-\d{2}\.csv$/);

  // The same person on the team board's profile tab.
  await manager.goto("/employees");
  await manager.getByRole("link", { name: attendanceEmployee }).first().click();
  await manager.getByRole("tab", { name: "Attendance" }).click();
  await expect(manager.getByRole("list", { name: "Legend" })).toBeVisible();
  await expectAccessible(manager);
  await employee.context().close();
  await manager.context().close();
});

test("an employee explains a very late arrival, the manager accepts it and the day counts as late", async ({
  browser,
  problems,
}) => {
  // Four weekdays before the correction journey's day, so no other record or request touches it.
  const target = lastWeekday();
  let back = 0;
  while (back < 4) {
    target.setDate(target.getDate() - 1);
    if (target.getDay() !== 0 && target.getDay() !== 6) back += 1;
  }
  const seeded = seedVeryLateDay(EMPLOYEE, isoDay(target));
  expect(seeded).toContain("SEEDED");
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);

  await goTo(employee, "My attendance");
  if (target.getMonth() !== new Date().getMonth())
    await employee.getByRole("button", { name: "Previous month" }).click();
  await employee
    .getByRole("button", { name: new RegExp(`^${dayName(target)}, .*Explain`) })
    .click();
  const detail = employee.locator(".att-detail");
  await expect(detail.getByText("Very late", { exact: true })).toBeVisible();
  await expect(detail.getByText("Waiting for an explanation")).toBeVisible();
  await expect(detail.getByText("Arrived 105 minutes after the shift started.")).toBeVisible();
  await expectAccessible(employee);
  await detail.getByRole("button", { name: "Explain late arrival" }).click();
  const form = employee.getByRole("dialog");
  await form.getByLabel("What happened").fill(`The road was closed ${run}`);
  await expectAccessible(employee);
  await form.getByRole("button", { name: "Send explanation" }).click();
  await expect(employee.getByText("Explanation sent")).toBeVisible();
  await expect(
    employee.getByText("Explanation of late arrival: Waiting for approval"),
  ).toBeVisible();

  // The manager decides it in the approvals inbox.
  await manager.reload();
  await goTo(manager, "Approvals");
  await manager
    .getByRole("link", { name: `Explanation of late arrival from ${attendanceEmployee}` })
    .first()
    .click();
  await expect(manager.getByText(`The road was closed ${run}`)).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  const decision = manager.getByRole("dialog");
  await decision.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText("Request approved")).toBeVisible();

  // The team view lists it as accepted.
  await goTo(manager, "Team attendance");
  await manager.getByRole("tab", { name: "Explanations", exact: true }).click();
  await manager.getByRole("combobox", { name: "Filter by status" }).selectOption("accepted");
  await expect(manager.getByText(`The road was closed ${run}`)).toBeVisible();

  // The employee's day now counts as late only.
  await employee.reload();
  await goTo(employee, "My attendance");
  if (target.getMonth() !== new Date().getMonth())
    await employee.getByRole("button", { name: "Previous month" }).click();
  await employee.getByRole("button", { name: new RegExp(`^${dayName(target)}, `) }).click();
  const after = employee.locator(".att-detail");
  await expect(after.getByText("Counts as late", { exact: true })).toBeVisible();
  await expect(after.getByText("Half day")).toHaveCount(0);
  await expect(after.getByText("Explanation of late arrival: Accepted")).toBeVisible();
  await expect(after.getByRole("button", { name: /Explain/ })).toHaveCount(0);
  await expectAccessible(employee);
  await employee.context().close();
  await manager.context().close();
});

test("attendance pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await employee.setViewportSize({ width: 375, height: 800 });
  const overflows = (page: Page) =>
    page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  await goTo(employee, "My attendance");
  await expect(employee.getByRole("heading", { name: "My attendance", exact: true })).toBeVisible();
  expect(await overflows(employee), "My attendance overflows the page").toBe(false);
  await expectAccessible(employee);
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Request a correction" }).first().click();
  expect(await overflows(employee), "the correction dialog overflows the page").toBe(false);
  await expectAccessible(employee);
  await employee.context().close();

  const manager = await signedInPage(browser, MANAGER, problems);
  await manager.setViewportSize({ width: 375, height: 800 });
  await goTo(manager, "Team attendance");
  await expect(
    manager.getByRole("heading", { name: "Team attendance", exact: true }),
  ).toBeVisible();
  expect(await overflows(manager), "the team board overflows the page").toBe(false);
  await manager.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(manager);
  await goTo(manager, "Attendance report");
  await expect(
    manager.getByRole("heading", { name: "Attendance report", exact: true }),
  ).toBeVisible();
  expect(await overflows(manager), "the report overflows the page").toBe(false);
  await expectAccessible(manager);
  await manager.context().close();

  const admin = await signedInPage(browser, OPERATOR, problems);
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  await goTo(admin, "Attendance settings");
  await expect(
    admin.getByRole("heading", { level: 1, name: "Attendance settings", exact: true }),
  ).toBeVisible();
  expect(await overflows(admin), "the settings overflow the page").toBe(false);
  await expectAccessible(admin);
  await admin.getByRole("tab", { name: "Shifts", exact: true }).click();
  await expect(admin.getByRole("heading", { name: "Shift assignments" })).toBeVisible();
  expect(await overflows(admin), "the shifts overflow the page").toBe(false);
  await expectAccessible(admin);
  await admin.getByRole("tab", { name: "Check-in areas", exact: true }).click();
  await expect(admin.getByRole("heading", { name: "Check-in areas", exact: true })).toBeVisible();
  expect(await overflows(admin), "the areas overflow the page").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();
});

test("an administrator sees a failed background job and queues it again", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await goTo(page, "Background jobs");
  await expect(page.getByRole("heading", { name: "Background jobs", level: 1 })).toBeVisible();
  const row = page.getByRole("row", { name: /Remove unattached uploads/ });
  await expect(row).toContainText("seeded failure for the journey");
  await expect(row).toContainText("2 of 2");
  await expectAccessible(page);
  await row.getByRole("button", { name: "Try Remove unattached uploads again" }).click();
  await expect(page.getByText("The job is queued again")).toBeVisible();
  await expect(page.getByText("No failed jobs")).toBeVisible();
  await expectAccessible(page);
  await page.context().close();
});

test("background jobs are not offered to someone without the permission", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, EMPLOYEE, problems);
  await openNavigation(page);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", {
      name: "Background jobs",
    }),
  ).toHaveCount(0);
  await page.goto("/settings/jobs");
  await expect(page.getByRole("heading", { name: "Background jobs" })).toHaveCount(0);
  await page.context().close();
});

// --- Payroll (Phase 3) ---------------------------------------------------------------------------
// One month is run end to end: the month before this one, so it is over and every seeded employee
// was employed in all of it. The operator holds every payroll permission (test only); the
// Administrator role never does.

type Person = { id: string; name: string; code: string };
let payA: Person = { id: "", name: "", code: "" }; // the employee behind EMPLOYEE
let payB: Person = { id: "", name: "", code: "" }; // the employee behind JUNIOR
let payRunUrl = "";
const payMonth = (() => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
})();
const payMonthTitle = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(Date.UTC(Number(payMonth.slice(0, 4)), Number(payMonth.slice(5)) - 1, 1)));

async function whoIs(page: Page): Promise<Person> {
  const me = (await (await page.request.get("/api/v1/me")).json()) as {
    employee: { id: string; full_name: string; employee_code: string };
  };
  return { id: me.employee.id, name: me.employee.full_name, code: me.employee.employee_code };
}

test("an administrator turns Payroll on and sets up components and a structure", async ({
  browser,
  problems,
}) => {
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  payA = await whoIs(employee);
  await employee.context().close();
  const junior = await signedInPage(browser, JUNIOR, problems);
  payB = await whoIs(junior);
  await junior.context().close();

  const page = await signedInPage(browser, OPERATOR, problems);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  // Payroll needs the organization's currency. Another journey sets it too; set it when it is not.
  await goTo(page, "Organization");
  const currency = page.getByRole("combobox", { name: "Currency" });
  await expect(currency).toBeVisible();
  if ((await currency.inputValue()) === "") {
    await pick(page, "Currency", "Bangladeshi Taka (BDT)", "taka");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Organization saved")).toBeVisible();
  }
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "Payroll runs", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Payroll", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openNavigation(page);
  for (const link of [
    "Payroll",
    "Payroll inputs",
    "Payroll imports",
    "Payroll runs",
    "Payroll reports",
    "Payroll settings",
  ]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }

  await goTo(page, "Payroll settings");
  await expect(page.getByRole("heading", { name: "Payroll settings", level: 1 })).toBeVisible();
  await expect(page.getByText("No components yet")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("button", { name: "Add a component" }).first().click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("House rent");
  await dialog.getByLabel("Code", { exact: true }).fill("HRA");
  await dialog
    .getByLabel("Calculation", { exact: true })
    .selectOption({ label: "Percent of basic" });
  await dialog.getByLabel("Default percent of basic").fill("40");
  // A new pay item starts as not taxable (PO 2026-12-24); the income tax journey needs this one to be.
  await expect(dialog.getByRole("checkbox", { name: /Taxable/ })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: /Taxable/ }).check();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Component added")).toBeVisible();

  await page.getByRole("button", { name: "Add a component" }).first().click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Income tax");
  await dialog.getByLabel("Code", { exact: true }).fill("TAX");
  await dialog.getByLabel("Type", { exact: true }).selectOption({ label: "Deduction" });
  await dialog.getByLabel("Default amount").fill("500");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("cell", { name: "Income tax", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "House rent", exact: true })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("tab", { name: "Structures", exact: true }).click();
  await page.getByRole("button", { name: "Add a structure" }).first().click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(`Staff ${run}`);
  await dialog.getByRole("button", { name: "Add a component" }).click();
  await dialog.getByRole("button", { name: "Add a component" }).click();
  await expect(dialog.getByRole("button", { name: "Add a component" })).toBeDisabled();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Structure added")).toBeVisible();
  await expect(page.getByRole("cell", { name: `Staff ${run}`, exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.context().close();
});

test("the company chooses how overtime is paid", async ({ browser, problems }) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/payroll/settings?tab=overtime");
  await expect(page.getByRole("heading", { name: "Payroll settings", level: 1 })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Not paid/ })).toBeChecked();
  await expect(page.getByText("Different for some positions")).toBeVisible();
  await expect(
    page.getByText("Overtime is not paid, so these rules and personal rates are ignored."),
  ).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("radio", { name: /From the basic salary/ }).check();
  await page.getByLabel("Multiplier", { exact: true }).fill("2");
  await expect(page.getByTestId("overtime-example")).toContainText("288.46 per hour");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save overtime method" }).click();
  await expect(page.getByText("Overtime method saved")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("radio", { name: /From the basic salary/ })).toBeChecked();
  await expect(page.getByLabel("Working hours in a month")).toHaveValue("208");
  await expect(
    page.getByText("Overtime is not paid, so these rules and personal rates are ignored."),
  ).toHaveCount(0);

  // A multiplier outside 1.00 to 5.00 is refused with a message on the field.
  await page.getByLabel("Multiplier", { exact: true }).fill("9");
  await page.getByRole("button", { name: "Save overtime method" }).click();
  await expect(page.getByText("Give a multiplier from 1.00 to 5.00.")).toBeVisible();

  // Later payroll journeys expect that overtime is not paid: put the choice back.
  await page.getByRole("radio", { name: /Not paid/ }).check();
  await page.getByRole("button", { name: "Save overtime method" }).click();
  await expect(page.getByText("Overtime method saved")).toBeVisible();
  await page.context().close();
});

test("salaries are assigned to two employees on their Pay tab", async ({ browser, problems }) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  for (const [who, basic] of [
    [payA, "60000"],
    [payB, "40000"],
  ] as const) {
    await page.goto(`/employees/${who.id}?tab=pay`);
    await expect(page.getByText("No salary yet")).toBeVisible();
    await page.getByRole("button", { name: "Assign a salary" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Structure", { exact: true }).selectOption({ label: `Staff ${run}` });
    await dialog.getByLabel("Basic salary").fill(basic);
    await dialog.getByLabel("Effective from").fill("2020-01-01");
    await dialog.getByLabel("Reason for the change").fill("First salary");
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Sent for approval/)).toBeVisible();
    // Nothing counts yet: a second person approves it first.
    await expect(page.getByText(/A salary change is waiting for approval/)).toBeVisible();
    await expect(page.getByText("No salary yet").first()).toBeVisible();
    await expectAccessible(page);
  }
  await page.context().close();

  // The Owner is the second person.
  const approver = await signedInPage(browser, OWNER, problems);
  await approver.goto("/payroll/salary-changes");
  await expect(approver.getByRole("heading", { name: "Salary changes", level: 1 })).toBeVisible();
  for (const who of [payA, payB]) {
    await approver
      .getByRole("button", { name: `Approve the salary change for ${who.name}` })
      .click();
    await expect(approver.getByText("Salary change approved").first()).toBeVisible();
  }
  await expectAccessible(approver);
  await approver.context().close();

  const check = await signedInPage(browser, OPERATOR, problems);
  for (const [who, basic] of [
    [payA, "60000"],
    [payB, "40000"],
  ] as const) {
    await check.goto(`/employees/${who.id}?tab=pay`);
    await expect(check.getByRole("button", { name: "Change salary" })).toBeVisible();
    await expect(
      check.getByText(new RegExp(`${Number(basic).toLocaleString("en")}\\.00`)).first(),
    ).toBeVisible();
  }
  await check.context().close();
});

test("a manual unpaid day is entered on the inputs page", async ({ browser, problems }) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await goTo(page, "Payroll inputs");
  await expect(page.getByRole("heading", { name: "Payroll inputs", level: 1 })).toBeVisible();
  await expect(page.getByText(/a manual entry beats an import/i)).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.getByRole("searchbox", { name: "Search people" }).fill(payA.code);
  await page.getByRole("button", { name: `Edit inputs of ${payA.name}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Unpaid leave days").fill("1");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Inputs saved")).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(payA.name) });
  await expect(row).toContainText("Manual entry");
  await expectAccessible(page);
  await page.context().close();
});

test("a CSV of inputs with one bad row is corrected and imported", async ({
  browser,
  problems,
}) => {
  const csv = (rows: string[]) =>
    Buffer.from(["Employee code,Days present,Overtime hours", ...rows].join("\n"));
  const page = await signedInPage(browser, OPERATOR, problems);
  await goTo(page, "Payroll imports");
  await expect(page.getByRole("heading", { name: "Payroll imports", level: 1 })).toBeVisible();
  await expect(page.getByText("No imports yet")).toBeVisible();
  const upload = async (name: string, rows: string[]) => {
    await page.getByLabel("Month", { exact: true }).selectOption(payMonth);
    await page
      .getByLabel("File", { exact: true })
      .setInputFiles({ name, mimeType: "text/csv", buffer: csv(rows) });
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await expect(page.getByText("Match columns")).toBeVisible();
  };

  await upload("inputs.csv", [`${payA.code},20,`, `${payB.code},22,3`, "NOPE99,10,1"]);
  // The column names are matched to the fields on their own.
  await expect(page.getByLabel("Employee code (required)")).toHaveValue("Employee code");
  await expect(page.getByLabel("Days present")).toHaveValue("Days present");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(page.getByText("Rows with problems").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: /No employee 'NOPE99'/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await expectAccessible(page);

  // Fix the file and upload it again.
  await page.getByRole("button", { name: "Upload a corrected file" }).click();
  await upload("inputs-fixed.csv", [`${payA.code},20,`, `${payB.code},22,3`]);
  await page.getByRole("button", { name: "Check the file" }).click();
  await expect(page.getByText("Every row can be imported.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText("Import another file")).toBeVisible();
  await expect(page.getByText("2 rows imported.").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "inputs-fixed.csv", exact: true })).toBeVisible();
  await expectAccessible(page);

  // The grid now shows the import next to the manual entry.
  await goTo(page, "Payroll inputs");
  await page.getByRole("button", { name: "Previous month" }).click();
  await page.getByRole("searchbox", { name: "Search people" }).fill(payB.code);
  const row = page.getByRole("row", { name: new RegExp(payB.name) });
  await expect(row).toContainText("Import");
  await page.context().close();
});

test("a run is calculated, reviewed, adjusted with a bonus and finalized", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await goTo(page, "Payroll runs");
  await expect(page.getByText("No payroll runs yet")).toBeVisible();
  await page.getByRole("button", { name: "Start a run" }).first().click();
  const start = page.getByRole("dialog");
  await start.getByLabel("Month", { exact: true }).selectOption(payMonth);
  await start.getByRole("button", { name: "Start a run" }).click();
  await expect(
    page.getByRole("heading", { name: `Payroll run for ${payMonthTitle}`, level: 1 }),
  ).toBeVisible();
  payRunUrl = new URL(page.url()).pathname;
  await expect(page.getByText("Not calculated yet")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("Run calculated")).toBeVisible();
  const rowA = page.getByRole("row", { name: new RegExp(payA.name) });
  const rowB = page.getByRole("row", { name: new RegExp(payB.name) });
  // 60,000 basic + 40% house rent; 40,000 basic + 40% house rent less 500 tax.
  await expect(rowA).toContainText("84,000.00");
  await expect(rowB).toContainText("56,000.00");
  await expect(rowB).toContainText("55,500.00");
  await expect(rowA).toContainText("Manual entry");
  await expect(rowA).toContainText("Import");
  await expect(page.getByText("140,000.00").first()).toBeVisible();
  await expectAccessible(page);

  // The unpaid day shows up as a deduction with its working-out.
  await page.getByRole("button", { name: `Details of ${payA.name}` }).click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("cell", { name: "Unpaid leave", exact: true })).toBeVisible();
  await expect(details.getByText(/1 unpaid days x /)).toBeVisible();
  await expect(details.getByRole("cell", { name: "House rent", exact: true })).toBeVisible();
  await expect(details.getByText("24,000.00")).toBeVisible();
  await expectAccessible(page);
  await details.getByRole("button", { name: "Close" }).click();

  // A bonus makes the run out of date until it is calculated again.
  await page.getByRole("tab", { name: "Adjustments" }).click();
  await expect(page.getByText("No adjustments")).toBeVisible();
  await page.getByRole("button", { name: "Add an adjustment" }).first().click();
  const adjust = page.getByRole("dialog");
  await pick(adjust, "Employee", payA.name, payA.code);
  await adjust.getByLabel("Label", { exact: true }).fill("Eid bonus");
  await adjust.getByLabel("Amount", { exact: true }).fill("5000");
  await expectAccessible(page);
  await adjust.getByRole("button", { name: "Add an adjustment" }).click();
  await expect(page.getByText("Adjustment added")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Eid bonus", exact: true })).toBeVisible();
  await expect(page.getByText(/changed after this calculation/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Finalize run" })).toHaveCount(0);

  await page.getByRole("button", { name: "Recalculate" }).click();
  await expect(page.getByText("Run calculated")).toBeVisible();
  await expect(page.getByText("145,000.00").first()).toBeVisible();
  await page.getByRole("tab", { name: "Pay lines" }).click();
  await expect(page.getByRole("row", { name: new RegExp(payA.name) })).toContainText("89,000.00");

  // The person who calculated a run cannot finalize it: the Owner does, asked first.
  await page.context().close();
  const finalizer = await signedInPage(browser, OWNER, problems);
  await finalizer.goto(payRunUrl);
  await finalizer.getByRole("button", { name: "Finalize run" }).click();
  const confirm = finalizer.getByRole("dialog");
  await expect(confirm.getByText(/Finalizing locks this run/)).toBeVisible();
  await expectAccessible(finalizer);
  await confirm.getByRole("button", { name: "Finalize run" }).click();
  await expect(finalizer.getByText("Run finalized")).toBeVisible();
  await expect(finalizer.getByText(/Payslips are not published yet/)).toBeVisible();
  await expect(finalizer.getByRole("button", { name: "Recalculate" })).toHaveCount(0);
  await expect(finalizer.getByRole("button", { name: "Discard run" })).toHaveCount(0);
  await expectAccessible(finalizer);

  await finalizer.context().close();
  const page2 = await signedInPage(browser, OPERATOR, problems);

  // A final month cannot take inputs any more.
  await goTo(page2, "Payroll inputs");
  await page2.getByRole("button", { name: "Previous month" }).click();
  await expect(page2.getByText(/This month is finalized/)).toBeVisible();
  await page2.context().close();
});

test("the payslips are published and the employee downloads hers", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await page.goto(payRunUrl);
  await page.getByRole("button", { name: "Publish payslips" }).click();
  await expect(page.getByText(/Publishing payslips/)).toBeVisible();
  // No worker runs in the journeys: run the queued job once, as the worker service would.
  runQueuedJobs();
  await expect(page.getByText(/All 2 payslips are published/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Publish payslips" })).toHaveCount(0);
  await expectAccessible(page);
  await page.context().close();

  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await goTo(employee, "My payslips");
  await expect(employee.getByRole("heading", { name: "My payslips", level: 1 })).toBeVisible();
  await expect(employee.getByRole("link", { name: payMonthTitle })).toBeVisible();
  await expect(employee.getByRole("link", { name: payMonthTitle })).toHaveCount(1);
  await expectAccessible(employee);
  const download = employee.waitForEvent("download");
  await employee.getByRole("button", { name: `Download payslip for ${payMonthTitle}` }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(`payslip-${payMonth}.pdf`);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream()) ?? []) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).subarray(0, 5).toString("latin1")).toBe("%PDF-");

  await employee.getByRole("link", { name: payMonthTitle }).click();
  await expect(
    employee.getByRole("heading", { name: `Payslip for ${payMonthTitle}`, level: 1 }),
  ).toBeVisible();
  await expect(employee.getByRole("cell", { name: "Basic salary", exact: true })).toBeVisible();
  await expect(employee.getByRole("cell", { name: "Eid bonus", exact: true })).toBeVisible();
  await expect(employee.getByRole("cell", { name: "Unpaid leave", exact: true })).toBeVisible();
  await expect(employee.getByText("89,000.00").first()).toBeVisible();
  await expectAccessible(employee);

  // Nothing of payroll's back office is offered to her.
  await openNavigation(employee);
  await expect(
    employee
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Payroll runs", exact: true }),
  ).toHaveCount(0);
  await employee.goto("/payroll/runs");
  await expect(employee.getByText("Page not found")).toBeVisible();
  await employee.context().close();

  // The other employee sees only her own payslip.
  const junior = await signedInPage(browser, JUNIOR, problems);
  await goTo(junior, "My payslips");
  await expect(junior.getByRole("link", { name: payMonthTitle })).toHaveCount(1);
  await expect(junior.getByText("55,500.00").first()).toBeVisible();
  await expect(junior.getByText("89,000.00")).toHaveCount(0);
  await junior.context().close();
});

// --- Payroll: salary payment files (delivery B) ------------------------------------------------
// The finalized run above is turned into a bKash upload file: the provider and the example layouts
// are set up on the settings screens, two people get a payment method, and only the one paid by
// bKash is in the file. The other is listed as left out.

test("a payroll officer makes the bKash payment file of a finalized run", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/payroll/settings?tab=banks");
  await page.getByRole("button", { name: "Add a bank or provider" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Type").selectOption("wallet");
  await dialog.getByLabel("Name").fill("bKash");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Added")).toBeVisible();
  await expectAccessible(page);

  await page.goto("/payroll/settings?tab=payment-files");
  await page.getByRole("button", { name: "Add the example layouts" }).click();
  await expect(page.getByText("4 example layouts added")).toBeVisible();
  await expect(page.getByText(/Example: generic bKash bulk CSV/)).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: /^Edit Example: generic bKash/ }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByTestId("pf-preview")).toContainText("Wallet number,Amount,Reference");
  await editor.getByRole("button", { name: "Cancel" }).click();

  seedPaymentMethods(payA.id, payB.id);

  // What payA is paid this month, as the server worked it out (the file must say the same).
  const linesBody = (await (
    await page.request.get(`${payRunUrl.replace("/payroll/runs/", "/api/v1/payroll/runs/")}/lines`)
  ).json()) as { results: { employee: { id: string }; net: string }[] };
  const net = linesBody.results.find((l) => l.employee.id === payA.id)?.net ?? "";
  expect(net).toMatch(/^\d+\.\d{2}$/);
  const grouped = Number(net).toLocaleString("en-US", { minimumFractionDigits: 2 });

  await page.goto(payRunUrl);
  await expect(page.getByRole("heading", { name: "Payment files" })).toBeVisible();
  await page
    .getByLabel("Layout")
    .selectOption({ label: "Example: generic bKash bulk CSV (check with bKash)" });
  await page.getByRole("button", { name: "Make file" }).click();
  await expect(page.getByTestId("pf-included")).toHaveText("1");
  await expect(page.getByTestId("pf-total")).toContainText(grouped);
  await expect(
    page.getByText(new RegExp(`${payB.code}\\): Paid by a different kind`)),
  ).toBeVisible();
  await expectAccessible(page);

  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: /^Download payment-.*\.csv$/ })
    .first()
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^payment-.*\.csv$/);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream()) ?? []) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString("utf8").split("\r\n");
  expect(lines[0]).toBe("Wallet number,Amount,Reference");
  expect(lines[1]).toBe(`01700000001,${net},Salary ${payMonth}`);
  await page.context().close();

  // Without the export right the section is not offered.
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await employee.goto(payRunUrl);
  await expect(employee.getByText("Page not found")).toBeVisible();
  await employee.context().close();
});

// --- Payroll: income tax and a bonus (statutory delivery A) -------------------------------------
// The month before the one above is run again with income tax and a bonus type switched on. The
// tax year has two slabs (nothing up to 100,000, then 6%), so the expected figures are worked out
// here the way the server does: projected yearly taxable = 84,000 regular pay x the months left +
// the 30,000 bonus (50% of the 60,000 basic), tax = (projected - 100,000) x 6%, divided by the
// months left and rounded half up.

const statMonth = (() => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 2);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
})();
const statTitle = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(Date.UTC(Number(statMonth.slice(0, 4)), Number(statMonth.slice(5)) - 1, 1)));
const statLeft = 12 - Number(statMonth.slice(5)) + 1;
const statCents = (84000 * statLeft + 30000 - 100000) * 6; // yearly tax in cents
const statMonthly = Math.floor((2 * statCents + statLeft) / (2 * statLeft)); // half up
const money = (cents: number) =>
  (cents / 100).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let statRunUrl = "";

test("income tax and a bonus are set up, a run pays them and the payslip shows them", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/payroll/settings?tab=tax");
  await expect(page.getByRole("heading", { name: "Payroll settings", level: 1 })).toBeVisible();
  await expect(page.getByText(/to confirm/).first()).toBeVisible();
  await expect(page.getByText("No tax year yet")).toBeVisible();
  await expectAccessible(page);
  // The switch follows what the server saved, so it is clicked, not "checked".
  await page.getByRole("switch", { name: "Withhold income tax from salaries" }).click();
  await expect(page.getByText(/Open payroll runs need to be calculated again/)).toBeVisible();

  await page.getByRole("button", { name: "Add tax year" }).first().click();
  const year = page.getByRole("dialog");
  await year.getByLabel("Label", { exact: true }).fill(`T${run}`);
  await year.getByLabel("First day").fill(`${statMonth.slice(0, 4)}-01-01`);
  await year.getByLabel("Last day").fill(`${statMonth.slice(0, 4)}-12-31`);
  await year.getByLabel("Up to", { exact: true }).first().fill("100000");
  await year.getByLabel("Rate (%)").nth(1).fill("6");
  await expect(year.getByTestId("tax-example")).toContainText("600,000.00");
  await expect(year.getByTestId("tax-example")).toContainText("30,000.00");
  await expect(year.getByTestId("tax-example")).toContainText("2,500.00");
  await expectAccessible(page);
  await year.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Tax year saved.")).toBeVisible();
  await expect(page.getByRole("cell", { name: `T${run}`, exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Bonuses", exact: true }).click();
  await page.getByRole("button", { name: "Add bonus type" }).first().click();
  const bonus = page.getByRole("dialog");
  await bonus.getByLabel("Name", { exact: true }).fill(`Festival ${run}`);
  await bonus.getByLabel("Percent or amount").fill("50");
  await bonus.getByLabel(/Pro rata/).uncheck();
  // A new bonus type starts as not taxable (PO 2026-12-24 20:21); this one is.
  await expect(bonus.getByLabel("Counts as taxable income")).not.toBeChecked();
  await bonus.getByLabel("Counts as taxable income").check();
  await expectAccessible(page);
  await bonus.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Bonus type saved.")).toBeVisible();
  await expect(page.getByRole("cell", { name: `Festival ${run}`, exact: true })).toBeVisible();
  await expect(page.getByText("50% of basic")).toBeVisible();

  // The run of the month: choose the bonus, calculate.
  await goTo(page, "Payroll runs");
  await page.getByRole("button", { name: "Start a run" }).first().click();
  const start = page.getByRole("dialog");
  await start.getByLabel("Month", { exact: true }).selectOption(statMonth);
  await start.getByRole("button", { name: "Start a run" }).click();
  await expect(
    page.getByRole("heading", { name: `Payroll run for ${statTitle}`, level: 1 }),
  ).toBeVisible();
  statRunUrl = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: "Bonuses in this run" })).toBeVisible();
  await page.getByRole("checkbox", { name: `Festival ${run}` }).check();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("Run calculated")).toBeVisible();
  // 60,000 basic + 24,000 house rent + the 30,000 bonus.
  await expect(page.getByRole("row", { name: new RegExp(payA.name) })).toContainText("114,000.00");
  await page.getByRole("button", { name: `Details of ${payA.name}` }).click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("cell", { name: `Festival ${run}`, exact: true })).toBeVisible();
  await expect(details.getByText("50% of basic 60,000.00")).toBeVisible();
  await expect(details.getByText(/Tax year T.*: projected yearly taxable/)).toBeVisible();
  await expect(
    details.getByRole("cell", { name: new RegExp(`${money(statMonthly)}$`) }).first(),
  ).toBeVisible();
  await expectAccessible(page);
  await details.getByRole("button", { name: "Close" }).click();
  await page.context().close();

  const finalizer = await signedInPage(browser, OWNER, problems);
  await finalizer.goto(statRunUrl);
  await finalizer.getByRole("button", { name: "Finalize run" }).click();
  await finalizer.getByRole("dialog").getByRole("button", { name: "Finalize run" }).click();
  await expect(finalizer.getByText("Run finalized")).toBeVisible();
  await finalizer.context().close();

  const publisher = await signedInPage(browser, OPERATOR, problems);
  await publisher.goto(statRunUrl);
  await publisher.getByRole("button", { name: "Publish payslips" }).click();
  runQueuedJobs();
  await expect(publisher.getByText(/All 2 payslips are published/)).toBeVisible({
    timeout: 20_000,
  });
  // Put the switch back: later journeys expect that no tax is withheld.
  await publisher.goto("/payroll/settings?tab=tax");
  await publisher.getByRole("switch", { name: "Withhold income tax from salaries" }).click();
  await expect(publisher.getByText(/Open payroll runs need to be calculated again/)).toBeVisible();
  await publisher.context().close();

  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await goTo(employee, "My payslips");
  await employee.getByRole("link", { name: statTitle }).click();
  await expect(
    employee.getByRole("heading", { name: `Payslip for ${statTitle}`, level: 1 }),
  ).toBeVisible();
  await expect(employee.getByRole("cell", { name: `Festival ${run}`, exact: true })).toBeVisible();
  // The tax of the run and the older "Income tax" component both read "Income tax".
  await expect(employee.getByRole("cell", { name: "Income tax", exact: true })).toHaveCount(2);
  await expect(employee.getByText(/Tax year T.*: projected yearly taxable/)).toBeVisible();
  await expect(
    employee.getByRole("cell", { name: new RegExp(`${money(statMonthly)}$`) }).first(),
  ).toBeVisible();
  await expect(employee.getByText("114,000.00").first()).toBeVisible();
  await expectAccessible(employee);
  await employee.context().close();
});

// --- Payroll: attendance effects (delivery 2) ---------------------------------------------------
// Payroll turns on "every 3 lates = 1 day" (one day = basic / 30), enters 4 lates for the employee
// three months back (basic 60,000: one day is 2,000.00 and one late is carried), calculates, an
// owner finalizes, payslips are published and the employee's payslip shows the late line.

const lateMonth = (() => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
})();
const lateTitle = new Intl.DateTimeFormat("en", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(Date.UTC(Number(lateMonth.slice(0, 4)), Number(lateMonth.slice(5)) - 1, 1)));
let lateRunUrl = "";

test("three lates are one day's pay and the payslip shows the late line", async ({
  browser,
  problems,
}) => {
  const page = await signedInPage(browser, OPERATOR, problems);
  await page.goto("/payroll/settings?tab=attendance-effects");
  await expect(page.getByRole("heading", { name: "Payroll settings", level: 1 })).toBeVisible();
  await expect(page.getByLabel("When someone is late")).toHaveValue("off");
  await page.getByLabel("When someone is late").selectOption("every_n");
  await expect(page.getByTestId("att-example")).toContainText("one day = BDT 1,000.00");
  await expect(page.getByTestId("att-example")).toContainText("4 lates, 3 = 1 day");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText(/Saved\. Open payroll runs need to be calculated again/),
  ).toBeVisible();

  await goTo(page, "Payroll inputs");
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Previous month" }).click();
  }
  await page.getByRole("searchbox", { name: "Search people" }).fill(payA.code);
  await page.getByRole("button", { name: `Edit inputs of ${payA.name}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Times late").fill("4");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Inputs saved")).toBeVisible();

  await goTo(page, "Payroll runs");
  await page.getByRole("button", { name: "Start a run" }).first().click();
  const start = page.getByRole("dialog");
  await start.getByLabel("Month", { exact: true }).selectOption(lateMonth);
  await start.getByRole("button", { name: "Start a run" }).click();
  await expect(
    page.getByRole("heading", { name: `Payroll run for ${lateTitle}`, level: 1 }),
  ).toBeVisible();
  lateRunUrl = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText("Run calculated")).toBeVisible();
  await page.getByRole("button", { name: `Details of ${payA.name}` }).click();
  const details = page.getByRole("dialog");
  await expect(details.getByRole("cell", { name: "Late arrival", exact: true })).toBeVisible();
  await expect(details.getByText(/Late: 4 times, 1 day's pay \(3 lates = 1 day\)/)).toBeVisible();
  await expectAccessible(page);
  await details.getByRole("button", { name: "Close" }).click();
  await page.context().close();

  const finalizer = await signedInPage(browser, OWNER, problems);
  await finalizer.goto(lateRunUrl);
  await finalizer.getByRole("button", { name: "Finalize run" }).click();
  await finalizer.getByRole("dialog").getByRole("button", { name: "Finalize run" }).click();
  await expect(finalizer.getByText("Run finalized")).toBeVisible();
  await finalizer.context().close();

  const publisher = await signedInPage(browser, OPERATOR, problems);
  await publisher.goto(lateRunUrl);
  await publisher.getByRole("button", { name: "Publish payslips" }).click();
  runQueuedJobs();
  await expect(publisher.getByText(/All 2 payslips are published/)).toBeVisible({
    timeout: 20_000,
  });
  // Put the rule back: later journeys expect that nothing is charged for lateness.
  await publisher.goto("/payroll/settings?tab=attendance-effects");
  await publisher.getByLabel("When someone is late").selectOption("off");
  await publisher.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    publisher.getByText(/Saved\. Open payroll runs need to be calculated again/),
  ).toBeVisible();
  await publisher.context().close();

  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await goTo(employee, "My payslips");
  await employee.getByRole("link", { name: lateTitle }).click();
  await expect(
    employee.getByRole("heading", { name: `Payslip for ${lateTitle}`, level: 1 }),
  ).toBeVisible();
  await expect(employee.getByRole("cell", { name: "Late arrival", exact: true })).toBeVisible();
  await expect(employee.getByText(/Late: 4 times, 1 day's pay \(3 lates = 1 day\)/)).toBeVisible();
  await expect(employee.getByText(/x 2000\.00/).first()).toBeVisible();
  await expectAccessible(employee);
  await employee.context().close();
});

// --- Offboarding and the final settlement (delivery B) -----------------------------------------
// HR starts an exit, the laptop comes back, payroll prepares and submits the settlement, a second
// person (the Owner) approves it and it prints.

test("HR starts an exit, the laptop comes back, payroll submits the settlement, the Owner approves and it prints", async ({
  browser,
  problems,
}) => {
  const leaver = seedLeaver(run);
  const today = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const notice = new Date(today);
  notice.setDate(today.getDate() - 14);

  // HR starts the exit.
  const hr = await signedInPage(browser, RECORDS, problems);
  await hr.goto(`/employees/${leaver.id}?tab=exit`);
  await expect(hr.getByText("No exit is recorded.")).toBeVisible();
  await hr.getByRole("button", { name: "Start exit" }).first().click();
  let dialog = hr.getByRole("dialog");
  await dialog.getByLabel(/Exit type/).selectOption({ label: "Resignation" });
  await dialog.getByLabel(/Last working day/).fill(iso(today));
  await dialog.getByLabel("Notice given on").fill(iso(notice));
  await dialog.getByLabel("Reason (private)").fill("Moving abroad");
  await dialog
    .getByLabel("Deactivate the sign-in account the day after the last working day")
    .uncheck();
  await expectAccessible(hr);
  await dialog.getByRole("button", { name: "Start exit" }).click();
  await expect(hr.getByText("Exit started.")).toBeVisible();
  const details = hr.getByTestId("exit-details");
  await expect(details.getByText("Resignation")).toBeVisible();
  await expect(details.getByText("Moving abroad")).toBeVisible();

  // The checklist waits for the laptop, the account and the settlement.
  const checklist = hr.getByRole("region", { name: "Offboarding", exact: true });
  await expect(checklist.locator("strong", { hasText: "Return equipment" })).toBeVisible();
  await expect(checklist.getByText(/Done by itself when nothing is left unreturned/)).toBeVisible();
  await expect(
    checklist.getByText(/Done by itself when the final settlement is approved/),
  ).toBeVisible();
  await expectAccessible(hr);

  // The laptop comes back.
  await hr.goto(`/employees/${leaver.id}?tab=equipment`);
  await hr.getByRole("button", { name: /Mark returned.*Dell Latitude/ }).click();
  dialog = hr.getByRole("dialog");
  await dialog.getByRole("button", { name: "Mark returned" }).click();
  await expect(hr.getByText("Marked as returned")).toBeVisible();
  await hr.goto(`/employees/${leaver.id}?tab=exit`);
  const returned = hr.getByRole("region", { name: "Offboarding", exact: true }).locator("li", {
    hasText: "Return equipment",
  });
  await expect(returned.getByText("Done", { exact: true })).toBeVisible();

  // Payroll prepares the settlement and submits it.
  const officer = await signedInPage(browser, OPERATOR, problems);
  await officer.goto("/payroll/settlements");
  await expect(officer.getByRole("heading", { name: "Final settlements", level: 1 })).toBeVisible();
  await officer.getByRole("button", { name: "Prepare a settlement" }).first().click();
  dialog = officer.getByRole("dialog");
  await pick(dialog, "Employee (an exit must be started)", leaver.name, "Leaver");
  await dialog.getByRole("button", { name: "Prepare a settlement" }).click();
  await expect(
    officer.getByRole("heading", { name: `Final settlement of ${leaver.name}` }),
  ).toBeVisible();
  await expect(officer.getByText("Basic salary").first()).toBeVisible();
  await expect(officer.getByText(/Notice: 30 days required, 14 given/)).toBeVisible();
  await expect(officer.getByTestId("settlement-net")).toContainText(/\d/);
  await expectAccessible(officer);
  const settlementUrl = officer.url();
  await officer.getByRole("button", { name: "Submit for approval" }).click();
  await expect(officer.getByText("Submitted.")).toBeVisible();
  // The preparer cannot approve it.
  await expect(officer.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

  // A second person approves.
  const owner = await signedInPage(browser, OWNER, problems);
  await owner.goto(new URL(settlementUrl).pathname);
  await expect(owner.getByText("Waiting for approval").first()).toBeVisible();
  await owner.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(owner.getByText("Approved.")).toBeVisible();
  await expect(owner.getByText(/the inputs are frozen/)).toBeVisible();

  // It prints: the statement is a PDF that names the person and has the signature lines.
  await owner.getByRole("button", { name: "Print / PDF" }).click();
  await expect(owner.getByRole("dialog")).toBeVisible();
  const pdf = await owner.request.get(
    `/api/v1/payroll/settlements/${new URL(settlementUrl).pathname.split("/").pop()}/pdf`,
  );
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const text = (await pdf.body()).toString("latin1");
  expect(text.startsWith("%PDF-1.4")).toBe(true);
  expect(text).toContain("FINAL SETTLEMENT");
  expect(text).toContain("Leaver");
  expect(text).toContain("Net payable");
  await owner.keyboard.press("Escape");

  // HR sees the last task finish by itself.
  await hr.goto(`/employees/${leaver.id}?tab=exit`);
  const last = hr.getByRole("region", { name: "Offboarding", exact: true }).locator("li", {
    hasText: "Final settlement approved",
  });
  await expect(last.getByText("Done", { exact: true })).toBeVisible();
  for (const context of [hr, officer, owner]) await context.context().close();
});

test("payroll pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const overflows = (page: Page) =>
    page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  const admin = await signedInPage(browser, OPERATOR, problems);
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  for (const [link, heading] of [
    ["Payroll", "Payroll"],
    ["Payroll inputs", "Payroll inputs"],
    ["Payroll imports", "Payroll imports"],
    ["Payroll runs", "Payroll runs"],
    ["Payroll reports", "Payroll reports"],
    ["Payroll settings", "Payroll settings"],
  ] as const) {
    await goTo(admin, link);
    await expect(admin.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(admin.getByText("Loading…")).toHaveCount(0);
    expect(await overflows(admin), `${link} overflows the page`).toBe(false);
    await expectAccessible(admin);
  }
  await admin.goto(payRunUrl);
  await expect(admin.getByRole("button", { name: `Details of ${payA.name}` })).toBeVisible();
  expect(await overflows(admin), "the run overflows the page").toBe(false);
  await expectAccessible(admin);
  await admin.getByRole("button", { name: `Details of ${payA.name}` }).click();
  expect(await overflows(admin), "the line details overflow the page").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();

  const employee = await signedInPage(browser, EMPLOYEE, problems);
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await goTo(employee, "My payslips");
  await expect(employee.getByRole("link", { name: payMonthTitle })).toBeVisible();
  expect(await overflows(employee), "My payslips overflows the page").toBe(false);
  await expectAccessible(employee);
  await employee.context().close();
});

// --- Work (Phase 4): requisitions, tasks, projects, forms -----------------------------------------
// The operator turns the four modules on; HR sets up a requisition type; people then work through
// them. EMPLOYEE reports to MANAGER; JUNIOR reports to EMPLOYEE; HR is the fulfiler and form builder.

test("an administrator turns the four work modules on and their areas appear", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "My requisitions", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  for (const name of ["Requisitions", "Tasks", "Projects", "Forms"]) {
    const toggle = page.getByRole("switch", { name, exact: true });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  await openNavigation(page);
  for (const link of ["My requisitions", "My tasks", "Projects", "Forms"]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }
});

test("HR sets up a purchase requisition type; an employee asks, the manager approves, HR fulfils it", async ({
  browser,
  problems,
}) => {
  const typeName = `Purchase ${run}`;
  const title = `Standing desk ${run}`;
  const hr = await signedInPage(browser, HR, problems);
  await goTo(hr, "Requisition types");
  await hr.getByRole("button", { name: "Add a type" }).click();
  const dialog = hr.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(typeName);
  await dialog.getByRole("button", { name: "Add a field" }).click();
  await dialog.getByLabel("Question").fill("Vendor");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(hr.getByText("Type saved.")).toBeVisible();
  await expect(hr.getByRole("rowheader", { name: typeName })).toBeVisible();
  await expectAccessible(hr);

  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const employeeName = await whoAmI(employee);
  await goTo(employee, "My requisitions");
  await expect(employee.getByRole("heading", { name: "My requisitions", level: 1 })).toBeVisible();
  await employee.getByRole("link", { name: "New requisition" }).first().click();
  await employee.getByLabel("Type", { exact: true }).selectOption({ label: typeName });
  await employee.getByLabel("What do you need?").fill(title);
  await employee.getByLabel("Description").fill("Adjustable, for the second floor");
  await employee.getByLabel("Estimated amount (optional)").fill("450");
  await employee.getByLabel("Vendor").fill("Office Mart");
  await employee.getByLabel("Attach a file", { exact: true }).setInputFiles(PDF);
  await expect(employee.getByText("safety.pdf").first()).toBeVisible();
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Send for approval" }).click();
  await expect(employee.getByText("Requisition sent for approval.").first()).toBeVisible();
  await expect(employee.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(employee.getByText("Waiting for approval").first()).toBeVisible();
  await expect(employee.getByText("Office Mart")).toBeVisible();
  await expect(employee.getByText("safety.pdf").first()).toBeVisible();
  await goTo(employee, "Home");
  await expect(employee.getByRole("heading", { name: "Pending requisitions" })).toBeVisible();
  await goTo(employee, "My requisitions");
  await employee.getByRole("link", { name: title }).click();
  await employee.getByLabel("Add a comment").fill("Needed before the move");
  await employee.getByRole("button", { name: "Post comment" }).click();
  await expect(employee.getByText("Needed before the move")).toBeVisible();

  // The line manager finds it in the approvals inbox and approves it.
  await goTo(manager, "Approvals");
  await manager.getByRole("link", { name: `Requisition from ${employeeName}` }).click();
  await expect(manager.getByText("Office Mart")).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  const confirm = manager.getByRole("dialog");
  await confirm.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText(/approved/i).first()).toBeVisible();

  // HR sees it among the approved requisitions and marks it fulfilled.
  await goTo(hr, "Team requisitions");
  await hr.getByRole("link", { name: title }).click();
  await expect(hr.getByText("Approved").first()).toBeVisible();
  await hr.getByRole("button", { name: "Mark as fulfilled" }).click();
  const fulfil = hr.getByRole("dialog");
  await fulfil.getByLabel("Note (optional)").fill("Ordered and delivered");
  await fulfil.getByRole("button", { name: "Mark as fulfilled" }).click();
  await expect(hr.getByText("Marked as fulfilled.")).toBeVisible();
  await expect(hr.getByText("Fulfilled").first()).toBeVisible();

  // The requester sees the outcome, at phone width and in dark mode too.
  await employee.reload();
  await expect(employee.getByText("Fulfilled").first()).toBeVisible();
  await expect(employee.getByText("Ordered and delivered", { exact: true })).toBeVisible();
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);
  for (const p of [hr, employee, manager]) await p.context().close();
});

test("a manager gives a task to an employee, who comments and completes it", async ({
  browser,
  problems,
}) => {
  const title = `Prepare the audit pack ${run}`;
  const manager = await signedInPage(browser, MANAGER, problems);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const employeeName = await whoAmI(employee);

  await goTo(manager, "My tasks");
  await expect(manager.getByRole("heading", { name: "My tasks", level: 1 })).toBeVisible();
  await manager.getByLabel("Add a task").fill(title);
  await manager.getByRole("button", { name: "Add", exact: true }).click();
  await manager.getByRole("radio", { name: "All my tasks" }).check();
  await manager.getByRole("link", { name: title }).click();
  await expect(manager.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await pick(manager, "Assigned to", employeeName);
  await manager.getByLabel("Due date", { exact: true }).fill(new Date().toISOString().slice(0, 10));
  await manager.getByLabel("Priority").selectOption({ label: "High" });
  await manager.getByLabel("New checklist item").fill("Collect receipts");
  await manager.getByRole("button", { name: "Add item" }).click();

  // The description is formatted with the toolbar and shown formatted.
  const description = manager.getByRole("textbox", { name: "Description" });
  await description.fill("Bold line\nfirst\nsecond");
  await description.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(0, 9);
  });
  await manager.getByRole("button", { name: "Bold" }).click();
  await expect(description).toHaveValue("**Bold line**\nfirst\nsecond");
  await expect
    .poll(() => description.evaluate((el: HTMLTextAreaElement) => el.selectionStart))
    .toBe(2);
  await description.evaluate((el: HTMLTextAreaElement) => {
    el.focus();
    el.setSelectionRange(el.value.indexOf("first"), el.value.length);
  });
  await manager.getByRole("button", { name: "Bulleted list" }).click();
  await expect(description).toHaveValue("**Bold line**\n- first\n- second");
  await manager.getByRole("button", { name: "Preview" }).click();
  await expect(manager.getByTestId("rich-preview").locator("strong")).toHaveText("Bold line");
  await expect(manager.getByTestId("rich-preview").locator("li")).toHaveCount(2);
  await manager.getByRole("button", { name: "Preview" }).click();
  await manager.getByRole("button", { name: "Save", exact: true }).click();
  await expect(manager.getByText("Task saved.")).toBeVisible();
  await expectAccessible(manager);

  // The assignee finds it on Today, comments and completes it.
  await goTo(employee, "My tasks");
  await goTo(employee, "Home");
  await expect(employee.getByRole("heading", { name: "My tasks due today" })).toBeVisible();
  await goTo(employee, "My tasks");
  await employee.getByRole("radio", { name: "All my tasks" }).check();
  await employee.getByRole("link", { name: title }).click();
  await expect(employee.getByTestId("rich-readonly").locator("strong")).toHaveText("Bold line");
  await expect(employee.getByTestId("rich-readonly").locator("li")).toHaveCount(2);
  await employee.getByLabel("Add a comment").fill("Started, receipts are in");
  await employee.getByRole("button", { name: "Post comment" }).click();
  await expect(employee.getByText("Started, receipts are in")).toBeVisible();
  await employee.getByLabel("Status", { exact: true }).selectOption({ label: "Done" });
  await employee.getByRole("button", { name: "Save", exact: true }).click();
  await expect(employee.getByText("Task saved.")).toBeVisible();
  await expectAccessible(employee);
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);

  // The manager sees the comment and the result.
  await manager.reload();
  await expect(manager.getByText("Started, receipts are in")).toBeVisible();
  await expect(manager.getByLabel("Status", { exact: true })).toHaveValue("done");
  for (const p of [manager, employee]) await p.context().close();
});

test("my tasks as a board: move a card with Move to, reload keeps the board, the list shows the status", async ({
  browser,
  problems,
}) => {
  const title = `Board card ${run}`;
  const manager = await signedInPage(browser, MANAGER, problems);
  await goTo(manager, "My tasks");
  await manager.getByLabel("Add a task").fill(title);
  // Wait until the field holds the title, so Add never sends an empty form (it was flaky).
  await expect(manager.getByLabel("Add a task")).toHaveValue(title);
  const added = manager.waitForResponse(
    (r) => r.request().method() === "POST" && /\/api\/v1\/tasks/.test(r.url()),
  );
  await manager.getByRole("button", { name: "Add", exact: true }).click();
  expect((await added).status()).toBeLessThan(300);
  await manager.getByRole("radio", { name: "All my tasks" }).check();
  await expect(manager.getByRole("link", { name: title })).toBeVisible();
  await manager.getByRole("radio", { name: "Board" }).click();
  await expect(manager).toHaveURL(/view=board/);
  const todo = manager.getByRole("region", { name: /^To do/ });
  await expect(todo.getByRole("link", { name: title })).toBeVisible();
  await manager.getByRole("button", { name: `Move: ${title}` }).click();
  await manager.getByRole("menuitem", { name: "In progress" }).click();
  const doing = manager.getByRole("region", { name: /^In progress/ });
  await expect(doing.getByRole("link", { name: title })).toBeVisible();
  await expectAccessible(manager);
  await manager.reload();
  await expect(manager.getByRole("radio", { name: "Board" })).toBeChecked();
  await manager.getByRole("radio", { name: "All my tasks" }).check();
  await expect(manager.getByRole("group", { name: "Board" })).toBeVisible();
  await manager.setViewportSize({ width: 375, height: 800 });
  await manager.emulateMedia({ colorScheme: "dark" });
  await expect(manager.getByRole("button", { name: /^In progress/ })).toBeVisible();
  await expectAccessible(manager);
  await manager.setViewportSize({ width: 1280, height: 800 });
  await manager.getByRole("radio", { name: "List" }).click();
  await manager.getByRole("radio", { name: "All my tasks" }).check();
  const row = manager.getByRole("listitem").filter({ hasText: title });
  await expect(row.getByText("In progress")).toBeVisible();
  await manager.context().close();
});

test("a project with two members: a task moves across the board and progress follows", async ({
  browser,
  problems,
}) => {
  const name = `Office move ${run}`;
  const manager = await signedInPage(browser, MANAGER, problems);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const junior = await signedInPage(browser, JUNIOR, problems);
  const employeeName = await whoAmI(employee);
  const juniorName = await whoAmI(junior);
  await junior.context().close();

  await goTo(manager, "Projects");
  await manager.getByRole("button", { name: "New project" }).click();
  const dialog = manager.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(manager.getByRole("heading", { name, level: 1 })).toBeVisible();

  await manager.getByRole("tab", { name: "Members" }).click();
  for (const person of [employeeName, juniorName]) {
    await pick(manager, "Add a member", person, person);
    await manager.getByRole("button", { name: "Add", exact: true }).click();
    await expect(manager.getByRole("listitem").filter({ hasText: person }).first()).toBeVisible();
  }
  await manager.getByRole("tab", { name: "Tasks" }).click();
  await manager.getByLabel("Add a task").fill("Pack the archive");
  await pick(manager, "Assigned to", employeeName, employeeName);
  await manager.getByRole("button", { name: "Add", exact: true }).click();
  await expect(manager.getByRole("link", { name: "Pack the archive" })).toBeVisible();

  await manager.getByRole("tab", { name: "Board" }).click();
  await expect(manager.getByRole("group", { name: "Board" })).toBeVisible();
  await expectAccessible(manager);
  await manager.getByLabel("Status of Pack the archive").selectOption({ label: "Done" });
  await expect(
    manager.getByRole("region", { name: "Done" }).getByText("Pack the archive"),
  ).toBeVisible();

  await manager.getByRole("tab", { name: "Overview" }).click();
  await expect(manager.getByRole("img", { name: "100 percent complete" })).toBeVisible();

  // A member sees the project and its progress too.
  await goTo(employee, "Projects");
  await employee.getByRole("link", { name }).click();
  await expect(employee.getByRole("img", { name: "100 percent complete" })).toBeVisible();
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await expectAccessible(employee);
  for (const p of [manager, employee]) await p.context().close();
});

test("HR builds a form with a required field and approval; an employee submits, the manager approves", async ({
  browser,
  problems,
}) => {
  const formName = `Equipment loan ${run}`;
  const hr = await signedInPage(browser, HR, problems);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const employeeName = await whoAmI(employee);

  await goTo(hr, "Manage forms");
  await hr.getByRole("link", { name: "New form" }).first().click();
  await hr.getByLabel("Name", { exact: true }).fill(formName);
  await hr.getByLabel("Each submission needs approval").check();
  await hr.getByRole("button", { name: "Add a field" }).click();
  await hr.getByLabel("Question").fill("Which item?");
  await hr.getByLabel("Required").check();
  await expectAccessible(hr);
  await hr.getByRole("button", { name: "Save", exact: true }).click();
  await expect(hr.getByText("Form saved.")).toBeVisible();

  // The required field is enforced.
  await goTo(employee, "Forms");
  await employee.getByRole("link", { name: formName }).click();
  await employee.getByRole("button", { name: "Send", exact: true }).click();
  await expect(employee.getByText(/required/i).first()).toBeVisible();
  await employee.getByLabel("Which item?").fill("Projector");
  await expectAccessible(employee);
  await employee.getByRole("button", { name: "Send", exact: true }).click();
  await expect(employee.getByText("Form sent.")).toBeVisible();
  await expect(employee.getByText("Waiting for approval").first()).toBeVisible();

  await goTo(manager, "Approvals");
  await manager.getByRole("link", { name: `${formName} from ${employeeName}` }).click();
  await expect(manager.getByText("Projector")).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText(/approved/i).first()).toBeVisible();

  await goTo(hr, "Form submissions");
  await hr.getByLabel("Form", { exact: true }).selectOption({ label: formName });
  const row = hr.getByRole("row").filter({ hasText: employeeName });
  await expect(row.getByText("Approved")).toBeVisible();
  await expect(hr.getByRole("button", { name: "Download CSV" })).toBeVisible();
  await row.getByRole("link").first().click();
  await expect(hr.getByText("Projector")).toBeVisible();
  await expectAccessible(hr);
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  await employee.reload();
  await expectAccessible(employee);
  for (const p of [hr, employee, manager]) await p.context().close();
});

// --- Finance (Phase 5): expenses, payments, budgets, advances ---------------------------------------
// The operator turns Finance on. EMPLOYEE reports to MANAGER (who approves); HR holds the finance
// officer access level (pays, records repayments, keeps categories and budgets). The seed gives
// EMPLOYEE's department an active budget "E2E Operations" of 1,000 and two categories: "E2E Travel"
// (a receipt is needed above 100) and "E2E Meals".

type ClaimItemInput = { category: string; description: string; amount: string; receipt?: boolean };

/** Opens a new claim as the person, fills the items, sends it and waits for the claim page. */
async function sendClaim(page: Page, title: string, items: ClaimItemInput[]): Promise<void> {
  await goTo(page, "My expenses");
  await page.getByRole("link", { name: "New claim" }).first().click();
  await page.getByLabel("What is this claim for?").fill(title);
  for (const [index, item] of items.entries()) {
    if (index > 0) await page.getByRole("button", { name: "Add another expense" }).click();
    const group = page.getByRole("group", { name: `Expense ${index + 1}` });
    await group.getByLabel("Category").selectOption({ label: item.category });
    await group.getByLabel("What was it?").fill(item.description);
    await group.getByLabel("Amount").fill(item.amount);
    if (item.receipt) {
      await group.getByLabel("Receipt").setInputFiles(PDF);
      await expect(group.getByText("safety.pdf").first()).toBeVisible();
    }
  }
  await page.getByRole("button", { name: "Send for approval" }).click();
  await expect(page.getByText("Claim sent for approval.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

/** The decision dialog of the approvals page: approve the request named by the link. */
async function approveRequest(page: Page, linkName: string): Promise<void> {
  await goTo(page, "Approvals");
  await page.getByRole("link", { name: linkName }).first().click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/approved/i).first()).toBeVisible();
}

/** A figure of the budget page ("Spent", "Waiting", ...) as a number. */
async function budgetFigure(page: Page, label: string): Promise<number> {
  const text = await page
    .locator(".fin-figure")
    .filter({ has: page.locator(".fin-figure-label", { hasText: new RegExp(`^${label}$`) }) })
    .locator(".fin-figure-value")
    .innerText();
  return Number(text.replace(/[^0-9.]/g, ""));
}

async function overflowsPage(page: Page): Promise<string | false> {
  return page.evaluate(() => {
    if (document.documentElement.scrollWidth <= document.documentElement.clientWidth) return false;
    const width = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("main *")]
      .filter((el) => !el.closest(".table-wrap") && el.getBoundingClientRect().right > width + 1)
      .slice(0, 6)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
    return `wider than ${width}px: ${wide.join(", ")}`;
  });
}

test("an administrator turns Finance on and its areas appear", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "My expenses", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Finance", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openNavigation(page);
  for (const link of [
    "My expenses",
    "Team expenses",
    "Payments",
    "My advances",
    "Team advances",
    "Budgets",
    "Finance reports",
    "Finance settings",
  ]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }
});

let claimUrl = ""; // the claim of the second journey, for the phone-width check

test("an employee sends a claim of two expenses with a receipt, the manager approves, finance pays it", async ({
  browser,
  problems,
}) => {
  const title = `Client visit ${run}`;
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const finance = await signedInPage(browser, HR, problems);
  const employeeName = await whoAmI(employee);

  await goTo(employee, "My expenses");
  await expect(employee.getByRole("heading", { name: "My expenses", level: 1 })).toBeVisible();
  await employee.getByRole("link", { name: "New claim" }).first().click();
  await employee.getByLabel("What is this claim for?").fill(title);
  const first = employee.getByRole("group", { name: "Expense 1" });
  await first.getByLabel("Category").selectOption({ label: "E2E Travel" });
  await expect(first.getByText(/A receipt is needed above BDT 100\.00/)).toBeVisible();
  await first.getByLabel("What was it?").fill("Taxi to the client");
  await first.getByLabel("Amount").fill("150.00");
  await employee.getByRole("button", { name: "Add another expense" }).click();
  const second = employee.getByRole("group", { name: "Expense 2" });
  await second.getByLabel("Category").selectOption({ label: "E2E Meals" });
  await second.getByLabel("What was it?").fill("Lunch with the client");
  await second.getByLabel("Amount").fill("40.00");
  await expect(employee.getByText("BDT 190.00")).toBeVisible();

  // The server needs the receipt: the message shows on the expense, and nothing is lost.
  await employee.getByRole("button", { name: "Send for approval" }).click();
  await expect(first.getByText(/Attach a receipt/)).toBeVisible();
  await expectAccessible(employee);
  await first.getByLabel("Receipt").setInputFiles(PDF);
  await expect(first.getByText("safety.pdf").first()).toBeVisible();
  await employee.getByRole("button", { name: "Send for approval" }).click();
  await expect(employee.getByText("Claim sent for approval.").first()).toBeVisible();
  await expect(employee.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  claimUrl = employee.url();
  await expect(employee.getByText("Waiting for approval").first()).toBeVisible();
  await expect(employee.getByText("Taxi to the client")).toBeVisible();
  await expect(employee.getByText("Lunch with the client")).toBeVisible();
  await expect(employee.getByRole("button", { name: "Open safety.pdf" })).toBeVisible();
  await expect(employee.getByText("BDT 190.00").first()).toBeVisible();
  await expectAccessible(employee);

  // Print / PDF: the claim opens as a PDF in the viewer, drawn with the company print design.
  await employee.getByRole("button", { name: "Print / PDF" }).click();
  const viewer = employee.getByRole("dialog");
  const frame = viewer.locator("iframe");
  await expect(frame).toBeVisible();
  const source = (await frame.getAttribute("src")) ?? "";
  expect(source).toMatch(/\/api\/v1\/finance\/expenses\/me\/.+\/pdf$/);
  const printed = await employee.request.get(source);
  expect(printed.status()).toBe(200);
  expect(printed.headers()["content-type"]).toBe("application/pdf");
  const printedText = (await printed.body()).toString("latin1");
  expect(printedText).toContain("(EXPENSE CLAIM)");
  expect(printedText).toContain("(Taxi to the client)");
  expect(printedText).toContain("(Prepared by)");
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toHaveCount(0);

  await goTo(employee, "Home");
  await expect(employee.getByRole("heading", { name: "My open claims" })).toBeVisible();

  // The line manager sees the items, the receipt and the amount in the approvals inbox.
  await goTo(manager, "Approvals");
  await manager
    .getByRole("link", { name: `Expense claim from ${employeeName}` })
    .first()
    .click();
  await expect(manager.getByText("Taxi to the client")).toBeVisible();
  await expect(manager.getByRole("button", { name: "Open safety.pdf" })).toBeVisible();
  await expect(manager.getByText("190.00 BDT").first()).toBeVisible();
  await expectAccessible(manager);
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText(/approved/i).first()).toBeVisible();

  // Finance finds it among the claims waiting to be paid and pays it.
  await employee.goto(claimUrl);
  await expect(employee.getByText("Approved, not paid").first()).toBeVisible();
  await goTo(finance, "Payments");
  const row = finance.getByRole("row").filter({ hasText: title });
  await expect(row).toBeVisible();
  await expectAccessible(finance);
  await row.getByRole("checkbox").check();
  await finance.getByRole("button", { name: "Pay selected (1)" }).click();
  const dialog = finance.getByRole("dialog");
  await dialog.getByLabel("How was it paid?").selectOption("bank");
  await dialog.getByLabel("Reference (optional)").fill(`TT-${run}`);
  await dialog.getByRole("button", { name: "Mark as paid" }).click();
  await expect(finance.getByText("Payment recorded.")).toBeVisible();
  await finance.getByRole("tab", { name: "Paid" }).click();
  await expect(finance.getByRole("row").filter({ hasText: `TT-${run}` })).toBeVisible();

  // The employee sees the outcome, at phone width and in dark mode too.
  await employee.goto(claimUrl);
  await expect(employee.getByText("Reimbursed").first()).toBeVisible();
  await expect(employee.getByText(`TT-${run}`)).toBeVisible();
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  expect(await overflowsPage(employee), "the claim overflows the page").toBe(false);
  await expectAccessible(employee);
  for (const p of [employee, manager, finance]) await p.context().close();
});

test("the budget's spent and waiting figures move when a claim is sent and approved", async ({
  browser,
  problems,
}) => {
  const title = `Budget check ${run}`;
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const finance = await signedInPage(browser, HR, problems);
  const employeeName = await whoAmI(employee);

  await goTo(finance, "Budgets");
  await expect(finance.getByRole("heading", { name: "Budgets", level: 1 })).toBeVisible();
  await expect(
    finance.getByRole("img", { name: /E2E Operations: .* spent and .* waiting of BDT 1,000\.00/ }),
  ).toBeVisible();
  await expectAccessible(finance);
  await finance.getByRole("link", { name: "E2E Operations" }).click();
  const spent = await budgetFigure(finance, "Spent");
  const waiting = await budgetFigure(finance, "Waiting");
  expect(await budgetFigure(finance, "Allocated")).toBe(1000);
  const budgetUrl = finance.url();

  await sendClaim(employee, title, [
    { category: "E2E Meals", description: "Team lunch", amount: "300.00" },
  ]);
  await finance.goto(budgetUrl);
  await expect(finance.getByRole("heading", { name: "E2E Operations", level: 1 })).toBeVisible();
  expect(await budgetFigure(finance, "Waiting")).toBe(waiting + 300);
  expect(await budgetFigure(finance, "Spent")).toBe(spent);

  await approveRequest(manager, `Expense claim from ${employeeName}`);
  await finance.reload();
  await expect(finance.getByRole("heading", { name: "E2E Operations", level: 1 })).toBeVisible();
  expect(await budgetFigure(finance, "Spent")).toBe(spent + 300);
  expect(await budgetFigure(finance, "Waiting")).toBe(waiting);
  await expect(finance.getByText("Within budget").first()).toBeVisible();
  await expectAccessible(finance);
  await finance.setViewportSize({ width: 375, height: 800 });
  await finance.emulateMedia({ colorScheme: "dark" });
  expect(await overflowsPage(finance), "the budget overflows the page").toBe(false);
  await expectAccessible(finance);
  for (const p of [employee, manager, finance]) await p.context().close();
});

test("a claim over budget is flagged for everyone and still goes through", async ({
  browser,
  problems,
}) => {
  const title = `Over the limit ${run}`;
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const finance = await signedInPage(browser, HR, problems);
  const employeeName = await whoAmI(employee);

  await sendClaim(employee, title, [
    { category: "E2E Meals", description: "Conference dinner", amount: "5000.00" },
  ]);
  // Sent, not blocked, and the claimant is told which budget it takes past its allocation.
  await expect(employee.getByText("Waiting for approval").first()).toBeVisible();
  await expect(employee.getByText("Over budget").first()).toBeVisible();
  await expect(employee.getByText(/E2E Operations, all expenses: BDT .* over/)).toBeVisible();
  await expectAccessible(employee);

  // The manager's team list can be narrowed to such claims, and the approval shows the flag.
  await goTo(manager, "Team expenses");
  await manager.getByLabel("Only claims over budget").check();
  await expect(manager.getByRole("row").filter({ hasText: title })).toBeVisible();
  await expectAccessible(manager);
  await goTo(manager, "Approvals");
  await manager
    .getByRole("link", { name: `Expense claim from ${employeeName}` })
    .first()
    .click();
  await expect(manager.getByText(/takes a budget past its allocation/)).toBeVisible();
  await manager.getByRole("button", { name: "Approve", exact: true }).click();
  await manager.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
  await expect(manager.getByText(/approved/i).first()).toBeVisible();

  // The budget now shows as over.
  await goTo(finance, "Budgets");
  await expect(finance.getByText("Over budget").first()).toBeVisible();
  await expectAccessible(finance);
  for (const p of [employee, manager, finance]) await p.context().close();
});

test("an employee asks for an advance, it is approved and paid, and part of it is repaid", async ({
  browser,
  problems,
}) => {
  const purpose = `Site trip ${run}`;
  const settleBy = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const employee = await signedInPage(browser, EMPLOYEE, problems);
  const manager = await signedInPage(browser, MANAGER, problems);
  const finance = await signedInPage(browser, HR, problems);
  const employeeName = await whoAmI(employee);

  await goTo(employee, "My advances");
  await employee.getByRole("button", { name: "Ask for an advance" }).click();
  const ask = employee.getByRole("dialog");
  await ask.getByLabel("Purpose").fill(purpose);
  await ask.getByLabel("Amount").fill("5000");
  await ask.getByLabel("To be settled by").fill(settleBy);
  await expectAccessible(employee);
  await ask.getByRole("button", { name: "Send for approval" }).click();
  await expect(employee.getByText("Advance sent for approval.")).toBeVisible();
  const mine = employee.getByRole("row").filter({ hasText: purpose });
  await expect(mine.getByText("Waiting for approval")).toBeVisible();

  await approveRequest(manager, `Advance for ${employeeName}`);

  // Finance pays it out, then records a part repayment.
  await goTo(finance, "Team advances");
  await finance.getByRole("row").filter({ hasText: purpose }).getByRole("link").click();
  await expect(finance.getByText("Approved, not paid").first()).toBeVisible();
  await finance.getByRole("button", { name: "Mark as paid" }).click();
  const pay = finance.getByRole("dialog");
  await pay.getByLabel("How was it paid?").selectOption("bank");
  await pay.getByLabel("Reference (optional)").fill(`ADV-${run}`);
  await pay.getByRole("button", { name: "Mark as paid" }).click();
  await expect(finance.getByText("Payment recorded.")).toBeVisible();
  await expect(finance.getByText("Paid", { exact: true }).first()).toBeVisible();

  await finance.getByRole("button", { name: "Record a repayment" }).click();
  const repay = finance.getByRole("dialog");
  await repay.getByLabel("Amount repaid").fill("2000");
  await repay.getByRole("button", { name: "Record a repayment" }).click();
  await expect(finance.getByText("Repayment recorded.")).toBeVisible();
  await expect(finance.getByText("Partly repaid").first()).toBeVisible();
  const owed = finance.locator(".fin-figure").filter({ hasText: "Still owed" });
  await expect(owed).toContainText("BDT 3,000.00");
  await expectAccessible(finance);

  // The employee sees the same, and cannot record anything.
  await goTo(employee, "My advances");
  await employee.getByRole("link", { name: purpose }).click();
  await expect(employee.getByText("Partly repaid").first()).toBeVisible();
  await expect(employee.getByRole("row").filter({ hasText: "BDT 2,000.00" })).toBeVisible();
  await expect(employee.getByRole("button", { name: "Record a repayment" })).toHaveCount(0);
  await expect(employee.getByRole("button", { name: "Mark as paid" })).toHaveCount(0);
  await employee.setViewportSize({ width: 375, height: 800 });
  await employee.emulateMedia({ colorScheme: "dark" });
  expect(await overflowsPage(employee), "the advance overflows the page").toBe(false);
  await expectAccessible(employee);
  for (const p of [employee, manager, finance]) await p.context().close();
});

test("finance sets up a category and a budget with an allocation", async ({
  browser,
  problems,
}) => {
  const category = `E2E Parking ${run}`;
  const finance = await signedInPage(browser, HR, problems);

  await goTo(finance, "Finance settings");
  await finance.getByRole("button", { name: "Add a category" }).click();
  const dialog = finance.getByRole("dialog");
  await dialog.getByLabel("Name").fill(category);
  await dialog.getByLabel("Code").fill(`PARK${run}`.toUpperCase().slice(0, 20));
  await dialog.getByLabel("Receipt needed above (optional)").fill("500");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(finance.getByText("Category saved.")).toBeVisible();
  await expect(finance.getByRole("rowheader", { name: category })).toBeVisible();
  await expectAccessible(finance);

  await goTo(finance, "Budgets");
  await finance.getByRole("button", { name: "New budget" }).click();
  const create = finance.getByRole("dialog");
  await create.getByLabel("Name").fill(`Parking budget ${run}`);
  await create.getByLabel("Department").selectOption({ index: 1 });
  await create.getByLabel("Starting allocation (optional)").fill("2000");
  await create.getByRole("button", { name: "Save" }).click();
  await expect(finance.getByText("Budget saved.")).toBeVisible();
  await finance.getByRole("link", { name: `Parking budget ${run}` }).click();
  await expect(finance.getByText("Draft").first()).toBeVisible();
  await finance.getByRole("button", { name: "Activate" }).click();
  await expect(finance.getByText("Budget saved.")).toBeVisible();

  // Once active, a change needs a reason, and it is kept in the revisions.
  await finance.getByRole("button", { name: "Add an allocation" }).click();
  const line = finance.getByRole("dialog");
  await line.getByLabel("Category").selectOption({ label: category });
  await line.getByLabel("Allocation").fill("500");
  await line.getByRole("button", { name: "Save" }).click();
  await expect(line.getByText(/reason is required/i)).toBeVisible();
  await line.getByLabel("Reason for the change").fill("Parking at the new site");
  await line.getByRole("button", { name: "Save" }).click();
  await expect(finance.getByText("Allocation saved.")).toBeVisible();
  await expect(finance.getByText(/Parking at the new site/)).toBeVisible();
  await expectAccessible(finance);
  await finance.context().close();
});

test("finance reports show the claims and download as CSV", async ({ browser, problems }) => {
  const finance = await signedInPage(browser, HR, problems);
  await goTo(finance, "Finance reports");
  await expect(finance.getByRole("heading", { name: "Finance reports", level: 1 })).toBeVisible();
  await expect(finance.getByRole("rowheader", { name: "E2E Meals" })).toBeVisible();
  await expectAccessible(finance);
  const download = finance.waitForEvent("download");
  await finance.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await finance.getByRole("tab", { name: "Budgets" }).click();
  await expect(finance.getByRole("link", { name: "E2E Operations" })).toBeVisible();
  await finance.getByRole("tab", { name: "Advances outstanding" }).click();
  await expect(finance.getByRole("row").filter({ hasText: "BDT 3,000.00" })).toBeVisible();
  await expectAccessible(finance);
  await finance.context().close();
});

test("finance pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const admin = await signedInPage(browser, OPERATOR, problems);
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  for (const [link, heading] of [
    ["My expenses", "My expenses"],
    ["Team expenses", "Team expenses"],
    ["Payments", "Payments"],
    ["My advances", "My advances"],
    ["Team advances", "Team advances"],
    ["Budgets", "Budgets"],
    ["Finance reports", "Finance reports"],
    ["Finance settings", "Finance settings"],
  ] as const) {
    await goTo(admin, link);
    await expect(admin.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(admin.getByText("Loading…")).toHaveCount(0);
    expect(await overflowsPage(admin), `${link} overflows the page`).toBe(false);
    await expectAccessible(admin);
  }
  await goTo(admin, "My expenses");
  await admin.getByRole("link", { name: "New claim" }).first().click();
  await expect(admin.getByRole("group", { name: "Expense 1" })).toBeVisible();
  expect(await overflowsPage(admin), "the new claim overflows the page").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();
});

// --- Phase 6: Sales -------------------------------------------------------------------------------

let customerName = ""; // the customer of the Sales journeys
let customerUrl = "";
let invoiceUrl = ""; // the invoice made from the accepted quotation
let invoiceNumber = "";
let overdueNumber = "";

/** Invoice or quotation number such as INV-2026-00001. */
const NUMBER = /^(QUO|INV)-\d{4}-\d{5}$/;

test("an administrator turns Sales on and its areas appear", async ({ page }) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "Quotations", exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  const toggle = page.getByRole("switch", { name: "Sales", exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await openNavigation(page);
  for (const link of [
    "Customers and vendors",
    "Quotations",
    "Invoices",
    "Sales reports",
    "Sales settings",
  ]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }
});

test("a representative adds a customer with a contact", async ({ browser, problems }) => {
  customerName = `Karim Traders ${run}`;
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await goTo(rep, "Customers and vendors");
  await expect(rep.getByRole("heading", { name: "Customers and vendors", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "New customer or vendor" }).click();
  const dialog = rep.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(customerName);
  await dialog.getByLabel("Email").fill("accounts@karim.example.invalid");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(rep.getByRole("heading", { name: customerName, level: 1 })).toBeVisible();
  customerUrl = rep.url();
  await rep.getByRole("button", { name: "Add contact" }).click();
  const contact = rep.getByRole("dialog");
  await contact.getByLabel("Name", { exact: true }).fill("Mr Rahman");
  await contact.getByRole("button", { name: "Save" }).click();
  await expect(rep.getByText("Mr Rahman").first()).toBeVisible();
  await expectAccessible(rep);
  await rep.context().close();
});

test("a quotation of three lines and a discount is sent, accepted, converted, issued and downloaded", async ({
  browser,
  problems,
}) => {
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await rep.goto(customerUrl);
  await rep.getByRole("link", { name: "New quotation" }).click();
  await expect(rep.getByRole("heading", { name: "New quotation", level: 1 })).toBeVisible();
  // The customer comes from the link; the first line takes an item from the catalogue.
  await expect(rep.getByRole("combobox", { name: "Customer", exact: true })).toHaveValue(
    customerName,
  );
  const first = rep.getByRole("group", { name: "Line 1" });
  await pick(first, "Item", /Consulting day/);
  await expect(first.getByLabel("Unit price")).toHaveValue("1000.00");
  await first.getByLabel("Quantity").fill("2");
  await rep.getByRole("button", { name: "Add a line" }).click();
  const second = rep.getByRole("group", { name: "Line 2" });
  await second.getByLabel("Description").fill("Site survey");
  await second.getByLabel("Unit price").fill("500");
  await rep.getByRole("button", { name: "Add a line" }).click();
  const third = rep.getByRole("group", { name: "Line 3" });
  await third.getByLabel("Description").fill("Travel");
  await third.getByLabel("Quantity").fill("3");
  await third.getByLabel("Unit price").fill("33.33");
  await third.getByLabel("Discount", { exact: true }).fill("10");
  await rep.getByLabel("Whole-document discount is a").selectOption("amount");
  await rep.getByLabel("Whole-document discount", { exact: true }).fill("100");

  // The live totals are the server's arithmetic (a 100.00 discount shared over the lines).
  const live = rep.getByLabel("Totals while you edit");
  await expect(live).toContainText("BDT 2,599.99");
  await expect(live).toContainText("BDT 110.00");
  await expect(live).toContainText("BDT 288.42");
  await expect(live).toContainText("BDT 2,778.41");
  await expect(first.getByLabel("Total of line 1")).toHaveText("BDT 2,211.20");
  await expectAccessible(rep);

  await rep.getByRole("button", { name: "Save draft" }).click();
  const heading = rep.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(/^QUO-\d{4}-\d{5}$/);
  // What the server saved is what the screen worked out.
  const saved = rep.getByLabel("Totals as saved");
  for (const figure of ["BDT 2,599.99", "BDT 110.00", "BDT 288.42", "BDT 2,778.41"])
    await expect(saved).toContainText(figure);
  await expect(rep.getByText("Draft").first()).toBeVisible();

  await rep.getByRole("button", { name: "Send", exact: true }).click();
  await expect(rep.getByText("Quotation sent.")).toBeVisible();
  await expect(rep.getByText("Sent", { exact: true }).first()).toBeVisible();
  await expect(rep.getByRole("button", { name: "Edit" })).toHaveCount(0);

  await rep.getByRole("button", { name: "Record acceptance" }).click();
  await rep.getByRole("dialog").getByRole("button", { name: "Record acceptance" }).click();
  await expect(rep.getByText("Acceptance recorded.")).toBeVisible();
  await expect(rep.getByText("Accepted", { exact: true }).first()).toBeVisible();

  await rep.getByRole("button", { name: "Convert to invoice" }).click();
  await expect(rep.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await expect(rep.getByLabel("Totals as saved")).toContainText("BDT 2,778.41");
  // A draft has no number yet and no PDF.
  await expect(rep.getByRole("button", { name: "Download PDF" })).toHaveCount(0);

  await rep.getByRole("button", { name: "Issue", exact: true }).click();
  await rep.getByRole("dialog").getByRole("button", { name: "Issue", exact: true }).click();
  await expect(rep.getByRole("heading", { level: 1 })).toHaveText(/^INV-\d{4}-\d{5}$/);
  invoiceNumber = (await rep.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(invoiceNumber).toMatch(NUMBER);
  invoiceUrl = rep.url();
  await expect(rep.getByText("Issued", { exact: true }).first()).toBeVisible();
  // An issued invoice cannot be edited.
  await expect(rep.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(rep.getByRole("link", { name: "Edit" })).toHaveCount(0);
  await expectAccessible(rep);

  const download = rep.waitForEvent("download");
  await rep.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toBe(`${invoiceNumber}.pdf`);

  // The quotation now shows the invoice it became.
  await goTo(rep, "Quotations");
  await expect(
    rep.getByRole("row").filter({ hasText: customerName }).getByText("Invoiced", { exact: true }),
  ).toBeVisible();
  await rep.context().close();
});

test("finance records a partial and then a final payment", async ({ browser, problems }) => {
  const finance = await signedInPage(browser, HR, problems);
  await goTo(finance, "Invoices");
  await finance.getByRole("link", { name: invoiceNumber }).click();
  await expect(finance.getByRole("heading", { name: invoiceNumber, level: 1 })).toBeVisible();
  await expect(finance.getByRole("button", { name: "Void invoice" })).toHaveCount(0);

  // More than the balance is refused with the server's message; nothing is saved.
  await finance.getByRole("button", { name: "Record payment" }).click();
  const dialog = finance.getByRole("dialog");
  await expect(dialog.getByLabel("Amount")).toHaveValue("2778.41");
  await dialog.getByLabel("Amount").fill("99999");
  await dialog.getByRole("button", { name: "Save payment" }).click();
  await expect(dialog.locator(".field-error")).toBeVisible();
  await expectAccessible(finance);

  await dialog.getByLabel("Amount").fill("1000");
  await dialog.getByLabel("Reference").fill(`TT-${run}`);
  await dialog.getByRole("button", { name: "Save payment" }).click();
  await expect(finance.getByText("Payment recorded.")).toBeVisible();
  await expect(finance.getByText("Partly paid", { exact: true }).first()).toBeVisible();
  await expect(finance.getByText("BDT 1,778.41").first()).toBeVisible();
  await expect(finance.getByRole("row").filter({ hasText: `TT-${run}` })).toBeVisible();

  await finance.getByRole("button", { name: "Record payment" }).click();
  const last = finance.getByRole("dialog");
  await expect(last.getByLabel("Amount")).toHaveValue("1778.41");
  await last.getByRole("button", { name: "Save payment" }).click();
  await expect(finance.getByText("Paid", { exact: true }).first()).toBeVisible();
  await expect(finance.getByRole("button", { name: "Record payment" })).toHaveCount(0);
  const payments = finance.getByRole("row").filter({ hasText: "Bank transfer" });
  await expect(payments).toHaveCount(2);
  await expect(payments.filter({ hasText: `TT-${run}` })).toContainText("BDT 1,000.00");
  await expect(payments.filter({ hasNotText: `TT-${run}` })).toContainText("BDT 1,778.41");
  await expectAccessible(finance);
  await finance.context().close();
});

test("finance reverses a payment with a reason and pays it again", async ({
  browser,
  problems,
}) => {
  const finance = await signedInPage(browser, HR, problems);
  await finance.goto(invoiceUrl);
  await expect(finance.getByText("Paid", { exact: true }).first()).toBeVisible();
  // The reversal runs as the application's database role, which cannot update a payment row.
  await finance
    .getByRole("row")
    .filter({ hasText: `TT-${run}` })
    .getByRole("button", { name: /^Reverse/ })
    .click();
  const dialog = finance.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Reverse", exact: true })).toBeVisible();
  await dialog.getByLabel("Reason").fill(`Bounced ${run}`);
  await dialog.getByRole("button", { name: "Reverse", exact: true }).click();
  await expect(finance.getByText("Reversed", { exact: true }).first()).toBeVisible();
  await expect(finance.getByText("Partly paid", { exact: true }).first()).toBeVisible();
  await expectAccessible(finance);
  // The balance is open again; paying it brings the invoice back to Paid.
  await finance.getByRole("button", { name: "Record payment" }).click();
  const again = finance.getByRole("dialog");
  await expect(again.getByLabel("Amount")).toHaveValue("1000.00");
  await again.getByRole("button", { name: "Save payment" }).click();
  await expect(finance.getByText("Paid", { exact: true }).first()).toBeVisible();
  await finance.context().close();
});

test("an invoice is copied, issued and voided with a reason", async ({ browser, problems }) => {
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await rep.goto(invoiceUrl);
  await expect(rep.getByText("Paid", { exact: true }).first()).toBeVisible();
  await expect(rep.getByRole("button", { name: "Void invoice" })).toHaveCount(0);
  await rep.getByRole("button", { name: "Copy as new draft" }).click();
  await expect(rep.getByRole("heading", { name: "Edit invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Save draft" }).click();
  await expect(rep.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Issue", exact: true }).click();
  await rep.getByRole("dialog").getByRole("button", { name: "Issue", exact: true }).click();
  await expect(rep.getByRole("heading", { level: 1 })).toHaveText(/^INV-\d{4}-\d{5}$/);
  const copyNumber = (await rep.getByRole("heading", { level: 1 }).innerText()).trim();
  expect(copyNumber).not.toBe(invoiceNumber);

  await rep.getByRole("button", { name: "Void invoice" }).click();
  const dialog = rep.getByRole("dialog");
  await dialog.getByLabel("Reason").fill("Wrong customer");
  await dialog.getByRole("button", { name: "Void invoice" }).click();
  await expect(rep.getByText(/This invoice is void\. Wrong customer/)).toBeVisible();
  await expect(rep.getByText("Void", { exact: true }).first()).toBeVisible();
  await expect(rep.getByRole("button", { name: "Record payment" })).toHaveCount(0);
  await expectAccessible(rep);
  // It keeps its number in the list.
  await goTo(rep, "Invoices");
  await expect(rep.getByRole("row").filter({ hasText: copyNumber })).toContainText("Void");
  await rep.context().close();
});

test("the aging report and the Home card show an overdue invoice", async ({
  browser,
  problems,
}) => {
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await rep.goto(customerUrl);
  await rep.getByRole("link", { name: "New invoice" }).click();
  const line = rep.getByRole("group", { name: "Line 1" });
  await line.getByLabel("Description").fill("Late work");
  await line.getByLabel("Unit price").fill("1000");
  await rep.getByRole("button", { name: "Save draft" }).click();
  await expect(rep.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  const id = rep.url().split("/").pop() ?? "";
  // The screens always issue today; the database does the 45-day-old issue (30-day terms).
  overdueNumber = issueInThePast(id, 45);
  expect(overdueNumber).toMatch(NUMBER);

  await rep.goto("/");
  await expect(rep.getByRole("heading", { name: "Overdue invoices" })).toBeVisible();
  await expect(rep.getByText(new RegExp(`${overdueNumber} · ${customerName}`))).toBeVisible();

  await goTo(rep, "Invoices");
  await rep.getByLabel("Filter by status").selectOption("overdue");
  const row = rep.getByRole("row").filter({ hasText: overdueNumber });
  await expect(row).toContainText("days late");
  await expect(row).toContainText("BDT 1,000.00");

  const finance = await signedInPage(browser, HR, problems);
  await goTo(finance, "Sales reports");
  await finance.getByRole("tab", { name: "Receivables by age" }).click();
  const aging = finance.getByRole("row").filter({ hasText: customerName });
  await expect(aging).toBeVisible();
  await expect(aging).toContainText("BDT 1,000.00");
  // 45 days old with 30-day terms: 15 days late, so the 1-30 days column.
  const headers = await finance.getByRole("columnheader").allInnerTexts();
  const column = headers.findIndex((h) => h.trim() === "1-30 days");
  expect(column).toBeGreaterThan(0);
  await expect(aging.getByRole("cell").nth(column - 1)).toHaveText("BDT 1,000.00");
  await expectAccessible(finance);
  await finance.getByRole("tab", { name: "Quotations" }).click();
  await expect(finance.getByText("Conversion rate")).toBeVisible();
  const csv = finance.waitForEvent("download");
  await finance.getByRole("button", { name: "Download CSV" }).click();
  expect((await csv).suggestedFilename()).toMatch(/\.csv$/);
  await finance.context().close();
  await rep.context().close();
});

test("sales pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const admin = await signedInPage(browser, OPERATOR, problems);
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  for (const [link, heading] of [
    ["Customers and vendors", "Customers and vendors"],
    ["Quotations", "Quotations"],
    ["Invoices", "Invoices"],
    ["Sales reports", "Sales reports"],
    ["Sales settings", "Sales settings"],
  ] as const) {
    await goTo(admin, link);
    await expect(admin.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(admin.getByText("Loading…")).toHaveCount(0);
    expect(await overflowsPage(admin), `${link} overflows the page`).toBe(false);
    await expectAccessible(admin);
  }
  for (const tab of ["Items", "Tax rates"]) {
    await admin.getByRole("tab", { name: tab }).click();
    await expect(admin.getByText("Loading…")).toHaveCount(0);
    expect(await overflowsPage(admin), `${tab} overflows the page`).toBe(false);
    await expectAccessible(admin);
  }
  await admin.goto(invoiceUrl);
  await expect(admin.getByRole("heading", { name: invoiceNumber, level: 1 })).toBeVisible();
  expect(await overflowsPage(admin), "the invoice overflows the page").toBe(false);
  await expectAccessible(admin);
  await admin.goto(customerUrl);
  await expect(admin.getByRole("heading", { name: customerName, level: 1 })).toBeVisible();
  expect(await overflowsPage(admin), "the customer overflows the page").toBe(false);
  await expectAccessible(admin);
  await admin.goto("/sales/quotations/new");
  const line = admin.getByRole("group", { name: "Line 1" });
  await expect(line).toBeVisible();
  expect(await overflowsPage(admin), "the quotation editor overflows the page").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();
});

// --- Phase 7: communication -------------------------------------------------------------------------

const COMMHR = "commhr@example.invalid"; // Hana Publisher: publishes, makes folders (North, Alpha)
const NORTH = "north@example.invalid"; // Nora Northwind (North, Alpha)
const NORTH2 = "north2@example.invalid"; // Noel Northcote (North, Alpha)
const SOUTH = "south@example.invalid"; // Sana Southgate (South, Beta)

let noticeTitle = "";
let noticeUrl = "";
let folderName = "";
let folderUrl = "";
let eventTitle = "";

test("an administrator turns the four communication modules on and their areas appear", async ({
  page,
}) => {
  await signInOk(page, OPERATOR);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(page);
  for (const link of ["Announcements", "Messages", "Documents", "Calendar"])
    await expect(nav.getByRole("link", { name: link, exact: true })).toHaveCount(0);
  await goTo(page, "Modules");
  for (const name of ["Announcements", "Messaging", "Documents", "Calendar"]) {
    const toggle = page.getByRole("switch", { name, exact: true });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  await openNavigation(page);
  for (const link of ["Announcements", "Messages", "Documents", "Calendar"]) {
    await revealNav(page, link); // a group that has just appeared starts closed
    await expect(nav.getByRole("link", { name: link, exact: true })).toBeVisible();
  }
});

test("HR publishes an announcement to the North branch; a North person acknowledges it; South never sees it", async ({
  browser,
  problems,
}) => {
  noticeTitle = `Office move ${run}`;
  const hr = await signedInPage(browser, COMMHR, problems);
  await goTo(hr, "Announcements");
  await hr.getByRole("link", { name: "New announcement" }).click();
  await hr.getByLabel("Title").fill(noticeTitle);
  await hr.getByLabel("Text").fill("We move on Monday.\n\n- Pack your desk\n- Bring your badge");
  await hr.getByRole("radio", { name: "Selected people" }).check();
  await pick(hr, "Add a branch", "E2E North");
  await expect(hr.getByRole("list", { name: "Chosen branches" })).toContainText("E2E North");
  await hr.getByLabel("Ask people to acknowledge that they have read it").check();
  await expect(hr.getByText("Save the draft first, then you can attach files.")).toBeVisible();
  await expectAccessible(hr);
  await hr.getByRole("button", { name: "Publish" }).click();
  await expect(hr.getByRole("heading", { name: noticeTitle, level: 1 })).toBeVisible();
  await expect(hr.getByText("We move on Monday.")).toBeVisible();
  await expect(hr.getByRole("heading", { name: "Who has read it" })).toBeVisible();
  noticeUrl = hr.url();

  const north = await signedInPage(browser, NORTH, problems);
  const nav = north.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(north);
  await expect(nav.getByRole("link", { name: /Announcements/ })).toContainText("1");
  // The top bar carries the same real counts, and the bell has the announcement.
  const bar = north.locator(".topbar");
  await expect(bar.getByRole("link", { name: /Announcements/ })).toHaveCount(0);
  await bar.getByRole("button", { name: "Notifications, 1 unread" }).click();
  const bellPanel = north.getByRole("region", { name: "Latest notifications" });
  await expect(bellPanel.getByText("Announcement", { exact: true }).first()).toBeVisible();
  await expect(bellPanel.getByRole("link", { name: "All announcements" })).toBeVisible();
  await north.keyboard.press("Escape");
  await goTo(north, "Announcements");
  const item = north.getByRole("link", { name: new RegExp(noticeTitle) });
  await expect(item).toContainText("Needs acknowledgement");
  await expect(item).toContainText("Unread");
  await expectAccessible(north);
  await item.click();
  await expect(north.getByRole("heading", { name: noticeTitle, level: 1 })).toBeVisible();
  await expect(north.getByText("Pack your desk")).toBeVisible();
  // Reading is not acknowledging: the button is still there, and there is no report for a reader.
  await expect(north.getByRole("heading", { name: "Who has read it" })).toHaveCount(0);
  await expectAccessible(north);
  await north.getByRole("button", { name: "I have read this" }).click();
  await expect(north.getByText(/You acknowledged this on/)).toBeVisible();
  await expect(north.getByRole("button", { name: "I have read this" })).toHaveCount(0);

  // The announcement is in the bell, labelled by kind; opening it goes to the announcement.
  await north.goto("/");
  await north
    .locator(".topbar")
    .getByRole("button", { name: /^Notifications/ })
    .click();
  const panel = north.getByRole("region", { name: "Latest notifications" });
  const entry = panel.getByRole("button", { name: new RegExp(noticeTitle) }).first();
  await expect(entry).toBeVisible();
  await expect(panel.getByTestId("notification-kind").first()).toHaveText("Announcement");
  await entry.click();
  await expect(north).toHaveURL(/\/announcements\/[0-9a-f-]+$/);
  await expect(north.getByRole("heading", { name: noticeTitle, level: 1 })).toBeVisible();

  const south = await signedInPage(browser, SOUTH, problems);
  await goTo(south, "Announcements");
  await expect(south.getByRole("heading", { name: "Announcements", level: 1 })).toBeVisible();
  await expect(south.getByText("No announcements yet")).toBeVisible();
  await expect(south.getByRole("link", { name: new RegExp(noticeTitle) })).toHaveCount(0);
  await south.goto(noticeUrl);
  await expect(south.getByText(/not found/i)).toBeVisible();

  // The publisher's report counts the one acknowledgement.
  await hr.reload();
  await expect(hr.locator(".cm-figures")).toContainText(/Acknowledged\s*1/);
  await expect(
    hr.getByRole("region", { name: "Read and acknowledged by department" }),
  ).toContainText("E2E Alpha");
  await expectAccessible(hr);
  await south.context().close();
  await north.context().close();
  await hr.context().close();
});

test("two people exchange direct messages and one makes a group", async ({ browser, problems }) => {
  const nora = await signedInPage(browser, NORTH, problems);
  const noel = await signedInPage(browser, NORTH2, problems);
  await goTo(nora, "Messages");
  await expect(nora.getByRole("heading", { name: "Messages", level: 1 })).toBeVisible();
  await nora.getByRole("button", { name: "New message" }).click();
  await pick(nora.getByRole("dialog"), "To", "Noel Northcote");
  await expect(nora.getByRole("heading", { name: "Noel Northcote", level: 2 })).toBeVisible();
  await nora.getByLabel("Message", { exact: true }).fill("Noel, are you ready for the review?");
  await nora.getByRole("button", { name: "Send" }).click();
  const noraLog = nora.getByRole("log", { name: "Messages" });
  await expect(noraLog.getByText("Noel, are you ready for the review?")).toBeVisible();

  // Noel sees one unread message beside Messages, opens it and answers.
  const nav = noel.getByRole("navigation", { name: "Main navigation" });
  await openNavigation(noel);
  await noel.reload();
  await openNavigation(noel);
  await expect(nav.getByRole("link", { name: /Messages/ })).toContainText("1");
  await expect(
    noel.locator(".topbar").getByRole("link", { name: "Messages, 1 unread" }),
  ).toBeVisible();
  await goTo(noel, "Messages");
  const row = noel.getByRole("link", { name: /Nora Northwind/ });
  await expect(row.getByLabel("1 unread messages")).toBeVisible();
  await row.click();
  const noelLog = noel.getByRole("log", { name: "Messages" });
  await expect(noelLog.getByText("Noel, are you ready for the review?")).toBeVisible();
  await expect(row.getByLabel("1 unread messages")).toHaveCount(0);
  await expectAccessible(noel);
  await noel.getByLabel("Message", { exact: true }).fill("Yes, ten o'clock works.");
  await noel.getByRole("button", { name: "Send" }).click();
  await expect(noelLog.getByText("Yes, ten o'clock works.")).toBeVisible();

  // Nora never reloads: the open thread asks again every few seconds and picks the answer up.
  await expect(noraLog.getByText("Yes, ten o'clock works.")).toBeVisible({ timeout: 20_000 });
  // The same for a message sent while both threads are open, and for an edit.
  await nora.getByLabel("Message", { exact: true }).fill("Great, see you then.");
  await nora.keyboard.press("Enter");
  await expect(noelLog.getByText("Great, see you then.")).toBeVisible({ timeout: 20_000 });
  await noraLog.getByRole("button", { name: "Message actions" }).last().click();
  await nora.getByRole("menuitem", { name: "Edit" }).click();
  await noraLog.getByLabel("Edit message").fill("Great, see you at ten.");
  await noraLog.getByRole("button", { name: "Save" }).click();
  await expect(noelLog.getByText("Great, see you at ten.")).toBeVisible({ timeout: 20_000 });
  await expect(noelLog.getByText("edited")).toBeVisible();

  // A group of three.
  await nora.getByRole("button", { name: "New group" }).click();
  const dialog = nora.getByRole("dialog");
  await dialog.getByLabel("Group name").fill(`Review team ${run}`);
  await pick(dialog, "Add a person", "Noel Northcote");
  await pick(dialog, "Add a person", "Sana Southgate");
  await expect(dialog.getByRole("list", { name: "People in the group" })).toContainText(
    "Sana Southgate",
  );
  await dialog.getByRole("button", { name: "Create group" }).click();
  await expect(nora.getByRole("heading", { name: `Review team ${run}`, level: 2 })).toBeVisible();
  await nora.getByLabel("Message", { exact: true }).fill("Welcome to the group.");
  await nora.getByRole("button", { name: "Send" }).click();
  await expect(noraLog.getByText("Welcome to the group.")).toBeVisible();
  await expectAccessible(nora);

  const sana = await signedInPage(browser, SOUTH, problems);
  await goTo(sana, "Messages");
  const group = sana.getByRole("link", { name: new RegExp(`Review team ${run}`) });
  await expect(group).toBeVisible();
  await group.click();
  await expect(
    sana.getByRole("log", { name: "Messages" }).getByText("Welcome to the group."),
  ).toBeVisible();
  // Not an admin: the settings show the members and no controls to change them.
  await sana.getByRole("button", { name: "Group settings" }).click();
  const settings = sana.getByRole("dialog", { name: "Group settings" });
  await expect(settings.getByRole("list", { name: "Members" })).toContainText("Nora Northwind");
  await expect(settings.getByLabel("Group name")).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Leave group" })).toBeVisible();
  await sana.context().close();
  await noel.context().close();
  await nora.context().close();
});

test("a folder tied to a department shows to its members only, and a new version is uploaded", async ({
  browser,
  problems,
}) => {
  folderName = `Alpha handbook ${run}`;
  const hr = await signedInPage(browser, COMMHR, problems);
  await goTo(hr, "Documents");
  await hr.getByRole("button", { name: "New folder" }).first().click();
  const dialog = hr.getByRole("dialog");
  await dialog.getByLabel("Folder name").fill(folderName);
  await pick(dialog, "Department", "E2E Alpha");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByRole("heading", { name: folderName, level: 1 })).toBeVisible();
  folderUrl = hr.url();
  await expect(hr.getByText("No documents in this folder")).toBeVisible();

  await hr.getByRole("button", { name: "Upload a document" }).first().click();
  const upload = hr.getByRole("dialog");
  await upload.getByLabel("File", { exact: true }).setInputFiles(PDF);
  await upload.getByLabel("Title").fill("Safety rules");
  await upload.getByRole("button", { name: "Upload" }).click();
  await expect(hr.getByRole("heading", { name: "Safety rules", level: 1 })).toBeVisible();
  await expect(hr.getByRole("region", { name: "Version history" })).toContainText("v1");

  await hr.getByRole("button", { name: "Upload a new version" }).click();
  const version = hr.getByRole("dialog");
  await version
    .getByLabel("File", { exact: true })
    .setInputFiles({ ...PDF, name: "safety-v2.pdf" });
  await version.getByLabel("Note about this version (optional)").fill("Added the fire exits");
  await version.getByRole("button", { name: "Upload" }).click();
  const history = hr.getByRole("region", { name: "Version history" });
  await expect(history).toContainText("v2");
  await expect(history).toContainText("(current)");
  await expect(history).toContainText("Added the fire exits");
  await expectAccessible(hr);
  const documentUrl = hr.url();

  // A member of the department sees the folder and the document, and downloads the first version.
  const north = await signedInPage(browser, NORTH, problems);
  await goTo(north, "Documents");
  await north
    .getByRole("link", { name: new RegExp(folderName) })
    .first()
    .click();
  await expect(north.getByRole("heading", { name: folderName, level: 1 })).toBeVisible();
  await expect(north.getByRole("link", { name: /Safety rules/ })).toBeVisible();
  await expect(north.getByRole("button", { name: "Upload a document" })).toHaveCount(0);
  await expect(north.getByRole("button", { name: "More actions" })).toHaveCount(0);
  await expectAccessible(north);
  await north.getByRole("link", { name: /Safety rules/ }).click();
  await expect(north.getByRole("heading", { name: "Safety rules", level: 1 })).toBeVisible();
  await expect(north.getByRole("button", { name: "Upload a new version" })).toHaveCount(0);
  const download = north.waitForEvent("download");
  await north.getByRole("button", { name: /Download\s*v1/ }).click();
  expect((await download).suggestedFilename()).toBe("safety.pdf");

  // Someone in another department sees neither the folder nor, by address, anything in it.
  const south = await signedInPage(browser, SOUTH, problems);
  await goTo(south, "Documents");
  await expect(south.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
  await expect(south.getByRole("link", { name: new RegExp(folderName) })).toHaveCount(0);
  await south.goto(folderUrl);
  await expect(south.getByText(/not found/i)).toBeVisible();
  await south.goto(documentUrl);
  await expect(south.getByText(/not found/i)).toBeVisible();

  // The publisher gives South read access to the folder: it now shows there.
  await hr.goto(folderUrl);
  await hr.getByRole("button", { name: "More actions" }).click();
  await hr.getByRole("menuitem", { name: "Manage access" }).click();
  const access = hr.getByRole("dialog");
  await pick(access, "Department", "E2E Beta");
  await expect(access.getByRole("list", { name: "People with access" })).toContainText("E2E Beta");
  await access.getByRole("button", { name: "Save" }).click();
  await south.goto("/documents");
  await expect(south.getByRole("link", { name: new RegExp(folderName) }).first()).toBeVisible();
  await south.context().close();
  await north.context().close();
  await hr.context().close();
});

test("a folder shared as open only is opened in the viewer with a watermark and never downloaded", async ({
  browser,
  problems,
}) => {
  const name = `Open only ${run}`;
  const hr = await signedInPage(browser, COMMHR, problems);
  await goTo(hr, "Documents");
  await hr.getByRole("button", { name: "New folder" }).first().click();
  const dialog = hr.getByRole("dialog");
  await dialog.getByLabel("Folder name").fill(name);
  await pick(dialog, "Department", "E2E Alpha");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(hr.getByRole("heading", { name: name, level: 1 })).toBeVisible();
  await hr.getByRole("button", { name: "Upload a document" }).first().click();
  const upload = hr.getByRole("dialog");
  await upload.getByLabel("File", { exact: true }).setInputFiles(PDF);
  await upload.getByLabel("Title").fill("Price list");
  await upload.getByRole("button", { name: "Upload" }).click();
  await expect(hr.getByRole("heading", { name: "Price list", level: 1 })).toBeVisible();
  const documentId = hr.url().split("/").pop() ?? "";
  // The owner may open and download.
  await expect(hr.getByRole("button", { name: /^Open\s*Price list/ })).toBeVisible();
  await expect(hr.getByRole("button", { name: /^Download\s*Price list/ })).toBeVisible();

  // Share the folder with Beta as "Open only".
  await hr.goBack();
  await hr.getByRole("button", { name: "More actions" }).click();
  await hr.getByRole("menuitem", { name: "Manage access" }).click();
  const access = hr.getByRole("dialog");
  await access.getByLabel("What they may do").selectOption({ label: "Open only" });
  await pick(access, "Department", "E2E Beta");
  await expect(access.getByRole("list", { name: "People with access" })).toContainText("Open only");
  await access.getByRole("button", { name: "Save" }).click();

  const south = await signedInPage(browser, SOUTH, problems);
  await south.goto(`/documents/documents/${documentId}`);
  await expect(south.getByRole("heading", { name: "Price list", level: 1 })).toBeVisible();
  await expect(south.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await expect(south.getByRole("button", { name: "Upload a new version" })).toHaveCount(0);
  await expect(south.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await expectAccessible(south);
  await south
    .getByRole("button", { name: /^Open\s*Price list/ })
    .first()
    .click();
  const viewer = south.getByRole("dialog");
  await expect(viewer.locator('iframe[title="safety.pdf"]')).toHaveAttribute(
    "src",
    new RegExp(`/api/v1/documents/documents/${documentId}/view`),
  );
  const mark = viewer.getByTestId("watermark");
  await expect(mark).toBeAttached();
  await expect(mark).toContainText("south@example.invalid");
  await expect(viewer.getByRole("button", { name: /^Download/ })).toHaveCount(0);
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(south.getByRole("dialog")).toHaveCount(0);

  // The server agrees: the view route answers, every route to a copy is refused.
  const view = await south.request.get(`/api/v1/documents/documents/${documentId}/view`);
  expect(view.status()).toBe(200);
  expect(view.headers()["content-disposition"]).toMatch(/^inline/);
  expect(view.headers()["x-orgflow-viewer"]).toBe("south@example.invalid");
  const direct = await south.request.get(`/api/v1/documents/documents/${documentId}/download`);
  expect(direct.status()).toBe(403);
  await south.context().close();
  await hr.context().close();
});

test("an event with an invitation is accepted and its weekly repeat shows on the week view", async ({
  browser,
  problems,
}) => {
  eventTitle = `Design review ${run}`;
  const nora = await signedInPage(browser, NORTH, problems);
  await goTo(nora, "Calendar");
  await expect(nora.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();
  await expect(nora.getByRole("table")).toBeVisible();
  await expectAccessible(nora);
  await nora.getByRole("link", { name: "New event" }).click();
  await nora.getByLabel("Title").fill(eventTitle);
  await nora.getByLabel("Repeats").selectOption("weekly");
  await nora.getByLabel("Where").fill("Room 4");
  await pick(nora, "Invite a person", "Noel Northcote");
  await expect(nora.getByRole("list", { name: "People invited" })).toContainText("Noel Northcote");
  await expectAccessible(nora);
  await nora.getByRole("button", { name: "Save" }).click();
  await expect(nora.getByRole("heading", { name: eventTitle, level: 1 })).toBeVisible();
  await expect(nora.getByText("Every week")).toBeVisible();
  await expect(nora.getByText("Invited (1)")).toBeVisible();

  // Noel is invited, answers from the calendar and sees the repeat week after week.
  const noel = await signedInPage(browser, NORTH2, problems);
  await goTo(noel, "Calendar");
  const panel = noel.getByRole("region", { name: "Invitations" });
  await expect(panel).toContainText(eventTitle);
  await expectAccessible(noel);
  await panel.getByRole("button", { name: /Accept\s*Design review/ }).click();
  await expect(noel.getByText("You answered accepted")).toBeVisible();
  await expect(noel.getByRole("region", { name: "Invitations" })).toHaveCount(0);

  await noel.getByRole("radio", { name: "Week" }).click();
  const week = noel.getByRole("list", { name: /^Week of/ });
  await expect(week.getByRole("link", { name: new RegExp(eventTitle) })).toHaveCount(1);
  await expectAccessible(noel);
  for (let next = 1; next <= 2; next += 1) {
    await noel.getByRole("button", { name: "Next" }).click();
    await expect(week.getByRole("link", { name: new RegExp(eventTitle) })).toHaveCount(1);
  }
  // The agenda lists it too, and the month shows it once a week.
  await noel.getByRole("radio", { name: "Agenda" }).click();
  await expect(
    noel
      .getByRole("list", { name: "Agenda" })
      .getByRole("link", { name: new RegExp(eventTitle) })
      .first(),
  ).toBeVisible();
  await noel.getByRole("radio", { name: "Month" }).click();
  await expect(
    noel
      .getByRole("table")
      .getByRole("link", { name: new RegExp(eventTitle) })
      .first(),
  ).toBeVisible();

  // The event page shows the answer to the organizer.
  await nora.reload();
  await expect(nora.getByText("Accepted")).toBeVisible();
  await nora.getByRole("link", { name: "Calendar" }).first().click();

  // A copy of the calendar for another program.
  await goTo(nora, "Calendar");
  const ics = nora.waitForEvent("download");
  await nora.getByRole("button", { name: "Export (.ics)" }).click();
  const file = await ics;
  expect(file.suggestedFilename()).toBe("orgflow-calendar.ics");
  const path = await file.path();
  expect(readFileSync(path, "utf8")).toContain(`SUMMARY:${eventTitle}`);
  await noel.context().close();
  await nora.context().close();
});

test("communication pages fit a phone-sized screen and keep their contrast in dark mode", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, COMMHR, problems);
  await hr.setViewportSize({ width: 375, height: 800 });
  await hr.emulateMedia({ colorScheme: "dark" });
  for (const [link, heading] of [
    ["Announcements", "Announcements"],
    ["Messages", "Messages"],
    ["Documents", "Documents"],
    ["Calendar", "Calendar"],
  ] as const) {
    await goTo(hr, link);
    await expect(hr.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect(hr.getByText("Loading…")).toHaveCount(0);
    expect(await overflowsPage(hr), `${link} overflows the page`).toBe(false);
    await expectAccessible(hr);
  }
  // Calendar views.
  for (const view of ["Week", "Agenda", "Month"]) {
    await hr.getByRole("radio", { name: view }).click();
    await expect(hr.getByText("Loading…")).toHaveCount(0);
    expect(await overflowsPage(hr), `calendar ${view} overflows the page`).toBe(false);
    await expectAccessible(hr);
  }
  // A conversation is a page of its own on a phone, with a way back to the list.
  await goTo(hr, "Messages");
  await expect(hr.getByRole("log")).toHaveCount(0);
  await hr.getByRole("button", { name: "New message" }).click();
  await pick(hr.getByRole("dialog"), "To", "Nora Northwind");
  await expect(hr.getByRole("heading", { name: "Nora Northwind", level: 2 })).toBeVisible();
  await expect(hr.getByRole("link", { name: "All conversations" })).toBeVisible();
  expect(await overflowsPage(hr), "the conversation overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.getByRole("link", { name: "All conversations" }).click();
  await expect(hr.getByRole("log")).toHaveCount(0);
  // The editors and a folder.
  await hr.goto("/announcements/new");
  await expect(hr.getByRole("heading", { name: "New announcement", level: 1 })).toBeVisible();
  expect(await overflowsPage(hr), "the announcement editor overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.goto("/calendar/events/new");
  await expect(hr.getByRole("heading", { name: "New event", level: 1 })).toBeVisible();
  expect(await overflowsPage(hr), "the event editor overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.goto(folderUrl);
  await expect(hr.getByRole("heading", { name: folderName, level: 1 })).toBeVisible();
  expect(await overflowsPage(hr), "the folder overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.goto(noticeUrl);
  await expect(hr.getByRole("heading", { name: noticeTitle, level: 1 })).toBeVisible();
  expect(await overflowsPage(hr), "the announcement overflows the page").toBe(false);
  await expectAccessible(hr);
  await hr.context().close();
});

// --- Phase 8: the reports hub and the department report -----------------------------------------------

test("a department head finds the reports hub, the employee report and the department report", async ({
  browser,
  problems,
}) => {
  const head = await signedInPage(browser, MANAGER, problems);
  await goTo(head, "Reports");
  await expect(head.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
  // The page opens on the company overview; the list of reports is its second tab.
  await expect(head.getByRole("tab", { name: "Company overview", selected: true })).toBeVisible();
  await head.getByRole("tab", { name: "All reports" }).click();
  // Reports of modules that are off or whose permission is not held are not listed.
  await expect(head.getByRole("link", { name: "Open Employees" })).toBeVisible();
  await expect(head.getByRole("link", { name: "Open Department report" })).toBeVisible();
  await expect(head.getByRole("link", { name: /Open Payroll/ })).toHaveCount(0);
  await head.getByRole("searchbox", { name: "Search reports" }).fill("zzzz");
  await expect(head.getByText("No report matches your search")).toBeVisible();
  await head.getByRole("searchbox", { name: "Search reports" }).fill("");
  await expectAccessible(head);

  // The employee report: the department's people, grouped, with a CSV.
  await head.getByRole("link", { name: "Open Employees" }).click();
  await expect(head.getByRole("heading", { name: "Employee report", level: 1 })).toBeVisible();
  await expect(head.getByRole("columnheader", { name: "Headcount" })).toBeVisible();
  await head.getByRole("radio", { name: "Branch" }).check();
  await expect(head.getByRole("columnheader", { name: "Branch" })).toBeVisible();
  const download = head.waitForEvent("download");
  await head.getByRole("button", { name: "Download CSV" }).click();
  expect((await download).suggestedFilename()).toBe("employees-by-branch.csv");
  await expectAccessible(head);

  // The department report: opens the one department in reach; People is always there.
  await goTo(head, "Reports");
  await head.getByRole("tab", { name: "All reports" }).click();
  await head.getByRole("link", { name: "Open Department report" }).click();
  await expect(head.getByRole("heading", { name: "Department report", level: 1 })).toBeVisible();
  await expect(head.getByRole("heading", { name: "People", level: 2 })).toBeVisible();
  await expect(head.getByText("People now")).toBeVisible();
  await expect(head.getByRole("heading", { name: "Payroll", level: 2 })).toHaveCount(0);
  const csv = head.waitForEvent("download");
  await head.getByRole("button", { name: "Download CSV" }).click();
  expect((await csv).suggestedFilename()).toMatch(/^department-\d{4}-\d{2}\.csv$/);
  expect(await overflowsPage(head), "the department report overflows the page").toBe(false);
  await expectAccessible(head);
  await head.context().close();

  // Someone without a report permission has no Reports entry and a direct address is not found.
  const employee = await signedInPage(browser, JUNIOR, problems);
  await openNavigation(employee);
  await expect(
    employee
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Reports", exact: true }),
  ).toHaveCount(0);
  await employee.goto("/reports/departments");
  await expect(employee.getByText(/not found/i).first()).toBeVisible();
  await employee.context().close();
});

// --- Redesign slice 1: account menu, personal Home, profile tabs -----------------------------------

test("account menu, personal Home panel and profile tabs in the URL", async ({
  browser,
  problems,
}) => {
  const me = await signedInPage(browser, EMPLOYEE, problems);
  // Home starts with who I am and the to-do list.
  const panel = me.getByTestId("home-personal");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { level: 2 })).toBeVisible();
  await expect(me.getByRole("heading", { name: "My to-dos" })).toBeVisible();
  await expectAccessible(me);

  // The account menu holds profile, password, notifications and sign out; Escape returns focus.
  const button = me.getByRole("button", { name: "Account menu" });
  await button.click();
  const menu = me.getByRole("menu", { name: "Account menu" });
  await expect(menu.getByRole("menuitem", { name: "My profile" })).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "Account and password" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await me.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Account and password" })).toBeFocused();
  await me.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();

  // My profile: header with the code, tabs in the URL, arrow keys move between tabs.
  await button.click();
  await me.getByRole("menuitem", { name: "My profile" }).click();
  await expect(me.getByTestId("profile-contact")).toContainText("Code E");
  const tabs = me.getByRole("tablist", { name: "Profile sections" });
  await tabs.getByRole("tab", { name: "Job" }).click();
  await expect(me).toHaveURL(/\?tab=job$/);
  await tabs.getByRole("tab", { name: "Job" }).press("ArrowLeft");
  await expect(tabs.getByRole("tab", { name: "Personal" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await me.goto(`${new URL(me.url()).pathname}?tab=job`);
  await expect(me.getByRole("tab", { name: "Job" })).toHaveAttribute("aria-selected", "true");
  await expectAccessible(me);
  await me.context().close();
});

// --- Print designs (D1) ---------------------------------------------------------------------------

const PRINT_FOOTER = `Thank you for choosing us, print design journey ${run}`;

test("an administrator changes the print design and a new invoice carries it", async ({
  browser,
  problems,
}) => {
  const admin = await signedInPage(browser, OPERATOR, problems);
  await goTo(admin, "Print designs");
  await expect(admin.getByRole("heading", { name: "Print designs", level: 1 })).toBeVisible();
  await expect(admin.getByTestId("preview-frame")).toBeVisible();
  await expectAccessible(admin);

  // The preview shows a sample of the chosen document and follows the unsaved form.
  const frame = admin.getByTestId("preview-frame");
  await admin.getByLabel("Document", { exact: true }).selectOption({ label: "Invoice" });
  await expect(frame).toHaveAttribute("src", /\/api\/v1\/printing\/preview\?kind=sales\.invoice/);
  await admin.getByLabel("Accent colour, hex code").fill("#0F766E");
  await admin.getByLabel("Footer text").fill(PRINT_FOOTER);
  await expect(frame).toHaveAttribute("src", /accent_color=%230F766E/);
  await expect(frame).toHaveAttribute("src", /footer_text=/);
  const address = (await frame.getAttribute("src")) ?? "";
  const preview = await admin.request.get(address);
  expect(preview.ok()).toBe(true);
  expect(preview.headers()["content-type"]).toBe("application/pdf");
  expect((await preview.body()).toString("latin1")).toContain(`(${PRINT_FOOTER})`);

  await admin.getByRole("button", { name: "Save design" }).click();
  await expect(admin.getByText(/^Saved as version \d+\.$/)).toBeVisible();
  await expect(admin.getByText("You have changes that are not saved.")).toHaveCount(0);
  await expect(admin.getByRole("row").filter({ hasText: "Current" })).toHaveCount(1);
  await expectAccessible(admin);

  // It fits a phone-sized screen in dark mode too.
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  await admin.reload();
  await expect(admin.getByRole("heading", { name: "Print designs", level: 1 })).toBeVisible();
  await expect(admin.getByTestId("preview-frame")).toBeVisible();
  expect(await overflowsPage(admin), "the print design page overflows").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();

  // The invoice issued before the change keeps the design it was issued with ...
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await rep.goto(invoiceUrl);
  const old = rep.waitForEvent("download");
  await rep.getByRole("button", { name: "Download PDF" }).click();
  const oldFile = readFileSync(await (await old).path(), "latin1");
  expect(oldFile.startsWith("%PDF-1.4")).toBe(true);
  expect(oldFile).not.toContain(PRINT_FOOTER);

  // ... and a new one is drawn with the new footer.
  await rep.getByRole("button", { name: "Copy as new draft" }).click();
  await expect(rep.getByRole("heading", { name: "Edit invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Save draft" }).click();
  await expect(rep.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Issue", exact: true }).click();
  await rep.getByRole("dialog").getByRole("button", { name: "Issue", exact: true }).click();
  await expect(rep.getByRole("heading", { level: 1 })).toHaveText(/^INV-\d{4}-\d{5}$/);
  const fresh = rep.waitForEvent("download");
  await rep.getByRole("button", { name: "Download PDF" }).click();
  const freshFile = readFileSync(await (await fresh).path(), "latin1");
  expect(freshFile).toContain(`(${PRINT_FOOTER})`);
  await rep.context().close();
});

test("an administrator gives the invoice a modern layout, its own words and a text block", async ({
  browser,
  problems,
}) => {
  const admin = await signedInPage(browser, OPERATOR, problems);
  await goTo(admin, "Print designs");
  await admin.getByLabel("Document type to edit").selectOption({ label: "Invoice" });
  const editor = admin.getByTestId("print-documents");
  await expect(editor.getByRole("radio", { name: /Classic/ })).toBeChecked();
  await expectAccessible(admin);

  await editor.getByRole("radio", { name: /Modern/ }).check({ force: true });
  await editor.getByLabel("Heading of Customer or supplier").fill("Customer");
  const discount = editor.getByTestId("column-discount");
  await discount.getByRole("switch", { name: "Show the column Discount" }).uncheck();
  await expect(
    editor.getByTestId("column-amount").getByRole("switch", { name: "Show the column Amount" }),
  ).toBeDisabled();
  await editor.getByRole("button", { name: "Move Terms up" }).click();
  await editor.getByRole("button", { name: "Add a text block" }).click();
  await editor.getByLabel("Title of the text block 1").fill("Bank details");
  await editor.getByLabel("Text of the text block 1").fill("Pay to {company}, account 0123 4567.");
  await editor.getByLabel("Place text block 1").selectOption("end");
  await expectAccessible(admin);

  // The preview is the server's PDF with the unsaved choices, shown in the page's own frame.
  const frame = admin.getByTestId("preview-frame");
  await expect(frame).toHaveAttribute("src", /doc=/);
  const preview = await admin.request.get((await frame.getAttribute("src")) ?? "");
  expect(preview.ok()).toBe(true);
  const sample = (await preview.body()).toString("latin1");
  expect(sample).toContain("(Customer)");
  expect(sample).toContain("(Bank details)");
  expect(sample).not.toContain("(Bill to)");
  expect(preview.headers()["content-security-policy"]).toContain("frame-ancestors 'self'");
  expect(preview.headers()["content-security-policy"]).not.toContain("sandbox");

  await admin.getByRole("button", { name: "Save design" }).click();
  await expect(admin.getByText(/^Saved as version \d+\.$/)).toBeVisible();
  await expect(admin.getByText("You have changes that are not saved.")).toHaveCount(0);

  // It fits a phone-sized screen in dark mode too.
  await admin.setViewportSize({ width: 375, height: 800 });
  await admin.emulateMedia({ colorScheme: "dark" });
  await admin.reload();
  await admin.getByLabel("Document type to edit").selectOption({ label: "Invoice" });
  await expect(admin.getByRole("radio", { name: /Modern/ })).toBeChecked();
  expect(await overflowsPage(admin), "the document choices overflow the page").toBe(false);
  await expectAccessible(admin);
  await admin.context().close();

  // A sales user's new invoice carries the choices; the quotation (another kind) does not.
  const rep = await signedInPage(browser, EMPLOYEE, problems);
  await rep.goto(invoiceUrl);
  await rep.getByRole("button", { name: "Copy as new draft" }).click();
  await expect(rep.getByRole("heading", { name: "Edit invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Save draft" }).click();
  await expect(rep.getByRole("heading", { name: "Draft invoice", level: 1 })).toBeVisible();
  await rep.getByRole("button", { name: "Issue", exact: true }).click();
  await rep.getByRole("dialog").getByRole("button", { name: "Issue", exact: true }).click();
  await expect(rep.getByRole("heading", { level: 1 })).toHaveText(/^INV-\d{4}-\d{5}$/);
  const fresh = rep.waitForEvent("download");
  await rep.getByRole("button", { name: "Download PDF" }).click();
  const text = readFileSync(await (await fresh).path(), "latin1");
  expect(text).toContain("(Customer)");
  expect(text).toContain("(Bank details)");
  expect(text).not.toContain("(Bill to)");
  // The Discount column heading is gone; only the totals line still says Discount.
  expect(text.split("(Discount)").length - 1).toBe(1);
  expect(text).toContain("(Amount)");
  await rep.context().close();
});

test("a person without the print design right does not see the page", async ({
  browser,
  problems,
}) => {
  const hr = await signedInPage(browser, HR, problems);
  await hr.goto("/settings/print");
  await expect(hr.getByRole("heading", { name: "Print designs", level: 1 })).toHaveCount(0);
  await expect(hr.getByRole("link", { name: "Print designs" })).toHaveCount(0);
  await hr.context().close();
});

test("a failed sign-in shows what is missing, keeps the button enabled and focuses the first error", async ({
  page,
}) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sign in" });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByText("Enter your email.")).toBeVisible();
  await expect(page.getByLabel("Email")).toBeFocused();
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
});
