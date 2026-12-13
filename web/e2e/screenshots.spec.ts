import { expect, goTo, pick, signInOk, test, watch } from "./fixtures";

// Evidence screenshots for the design review; skipped unless E2E_SCREENSHOTS names a directory.
// Four sets: 1440x900 and 375x812, each in the light and the dark colour scheme.
const out = process.env.E2E_SCREENSHOTS;
const run = Date.now().toString(36);

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 375, height: 812 },
] as const;
const SCHEMES = ["light", "dark"] as const;

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    test(`screenshots ${size.name} ${scheme}`, async ({ browser, problems }) => {
      test.skip(!out, "set E2E_SCREENSHOTS to a directory to capture screenshots");
      test.setTimeout(120_000);
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        colorScheme: scheme,
      });
      const page = await context.newPage();
      watch(page, problems);
      const dir = `${out}/${size.name}-${scheme}`;
      let n = 0;
      const shot = async (name: string, fullPage = true) => {
        n += 1;
        await page.waitForTimeout(250);
        await page.screenshot({
          path: `${dir}/${String(n).padStart(2, "0")}-${name}.png`,
          fullPage,
        });
      };

      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
      await shot("sign-in");
      await signInOk(page, "operator@example.invalid");
      await expect(page.getByRole("group", { name: "Organization at a glance" })).toBeVisible();
      await expect(page.getByText("Loading…")).toHaveCount(0);
      await shot("home");

      await goTo(page, "People");
      await page.getByRole("table").first().waitFor();
      await expect(page.locator(".skeleton-row")).toHaveCount(0);
      await shot("people");

      // Profile: Personal, Job and Access tabs of the first person in the list.
      await page.getByRole("table").getByRole("link").first().click();
      await expect(page.getByRole("tab", { name: "Personal" })).toBeVisible();
      await shot("profile-personal");
      await page.getByRole("tab", { name: "Job" }).click();
      await shot("profile-job");
      await page.getByRole("tab", { name: "Access" }).click();
      await expect(page.getByText("This person cannot sign in to OrgFlow")).toBeVisible();
      await shot("profile-access-none");

      // Add an employee with access: steps 1 to 3 and the result.
      await page.goto("/employees/new");
      await shot("add-1-personal");
      await page.getByLabel("First name").fill("Nadia");
      await page.getByLabel("Last name").fill(`Karim ${scheme}${size.name}${run}`);
      await page
        .getByLabel("Work email")
        .fill(`nadia.${scheme}.${size.name}.${run}@example.invalid`);
      await pick(page, "Country code for Work phone", "Bangladesh", "bangla");
      await page.getByRole("textbox", { name: "Work phone" }).fill("01700 000000");
      await page.getByRole("button", { name: "Continue" }).click();
      await page
        .getByLabel("Employee code")
        .fill(`S${scheme[0]}${size.name[0]}${run}`.toUpperCase());
      await page.getByLabel("Job title").fill("Product designer");
      await pick(page, "Branch");
      await pick(page, "Department");
      // Manager suggestions: the department head, then people of the branch and department.
      await page.getByRole("combobox", { name: "Manager", exact: true }).click();
      await expect(page.getByRole("listbox", { name: "Manager" })).toBeVisible();
      await expect(page.locator(".combo-group").first()).toBeVisible();
      await shot("add-2-job-manager-suggestions", false);
      await page.keyboard.press("Escape");
      await shot("add-2-job");
      await page.getByRole("button", { name: "Continue" }).click();
      await pick(page, "Access level", "E2E directory reader");
      await shot("add-3-access");
      await page.getByRole("button", { name: "Add employee" }).click();
      await expect(page.locator("code.secret")).toBeVisible();
      await shot("add-4-result");
      await page.getByRole("link", { name: "Open profile" }).click();
      await page.getByRole("tab", { name: "Access" }).click();
      await expect(
        page.getByText("Can sign in").or(page.getByText("Active")).first(),
      ).toBeVisible();
      await shot("profile-access-account");

      // Edit placement: branch, department, then manager.
      await page.getByRole("button", { name: "Transfer" }).first().click();
      await expect(page.getByRole("combobox", { name: "Manager", exact: true })).toBeVisible();
      await page.getByRole("combobox", { name: "Manager", exact: true }).click();
      await expect(page.locator(".combo-group").first()).toBeVisible();
      await shot("profile-edit-placement", false);
      await page.keyboard.press("Escape");

      await goTo(page, "Org chart");
      await expect(page.locator(".oc-card").first()).toBeVisible();
      const open = page.getByRole("button", { name: /^Show \d+ reports of / });
      if (await open.count()) await open.first().click();
      await page.waitForTimeout(300);
      await shot("org-chart");

      // Add department: three steps and the result page.
      await goTo(page, "Departments");
      await page.getByRole("link", { name: "New department" }).click();
      await expect(page.getByRole("list", { name: "Steps" })).toBeVisible();
      await page.getByLabel("Name", { exact: true }).fill(`Design ${scheme}${size.name}${run}`);
      await page
        .getByLabel("Code", { exact: true })
        .fill(`DS${scheme[0]}${size.name[0]}${run}`.toUpperCase());
      await page.getByLabel("Description").fill("Product and brand design");
      await shot("add-department-1-basics");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("combobox", { name: "Parent department" }).click();
      await expect(page.getByRole("option").first()).toBeVisible();
      await shot("add-department-2-place-open", false);
      await page.getByRole("option").first().click();
      await shot("add-department-2-place");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("combobox", { name: "Department head" }).click();
      await expect(page.getByRole("option").first()).toBeVisible();
      await shot("add-department-3-head-open", false);
      await page.getByRole("option").first().click();
      await shot("add-department-3-review");
      await page.getByRole("button", { name: "Create department" }).click();
      await expect(page.getByRole("heading", { name: "Department created" })).toBeVisible();
      await shot("add-department-4-result");

      await goTo(page, "Departments");
      await expect(page.locator(".tree-name").first()).toBeVisible();
      await shot("departments");
      await page.locator(".tree-name").first().click();
      await expect(page.getByRole("tab", { name: "People" })).toBeVisible();
      await expect(page.locator(".skeleton-row")).toHaveCount(0);
      await shot("department-page");

      // Add branch: two steps and the result page.
      await goTo(page, "Branches");
      await page.getByRole("link", { name: "New branch" }).click();
      await page.getByLabel("Name", { exact: true }).fill(`Sylhet ${scheme}${size.name}${run}`);
      await page
        .getByLabel("Code", { exact: true })
        .fill(`SY${scheme[0]}${size.name[0]}${run}`.toUpperCase());
      await shot("add-branch-1-basics");
      await page.getByRole("button", { name: "Continue" }).click();
      await pick(page, "Country", "Bangladesh", "bangla");
      await page.getByLabel("City").fill("Sylhet");
      await page.getByLabel("Address").fill("12 Zindabazar Road");
      await page.getByRole("textbox", { name: "Phone", exact: true }).fill("01912 345678");
      await shot("add-branch-2-location");
      await page.getByRole("button", { name: "Create branch" }).click();
      await expect(page.getByRole("heading", { name: "Branch created" })).toBeVisible();
      await shot("add-branch-3-result");

      await goTo(page, "Branches");
      await page.getByRole("table").getByRole("link").first().click();
      await expect(page.getByRole("tab", { name: "People" })).toBeVisible();
      await expect(page.locator(".skeleton-row")).toHaveCount(0);
      await shot("branch-page");

      await goTo(page, "Organization");
      await expect(page.getByRole("combobox", { name: "Time zone" })).toBeVisible();
      await page.getByRole("combobox", { name: "Time zone" }).click();
      await page.getByRole("combobox", { name: "Time zone" }).fill("as");
      await expect(page.getByRole("listbox", { name: "Time zone" })).toBeVisible();
      await shot("organization-timezone-open", false);
      await page.keyboard.press("Escape");
      await page.getByRole("combobox", { name: "Country code for Phone" }).click();
      await expect(page.getByRole("listbox", { name: "Country code for Phone" })).toBeVisible();
      await shot("organization-phone-code-open", false);
      await page.keyboard.press("Escape");

      await goTo(page, "Access levels");
      await expect(page.locator(".level-card").first()).toBeVisible();
      await shot("access-levels");
      await page.goto("/roles/new");
      await page.getByLabel(/^HR officer/).check();
      await shot("access-level-new");
      await page.goto("/roles");
      await page.locator(".level-card").filter({ hasText: "E2E operator" }).click();
      await expect(page.getByText("In plain words")).toBeVisible();
      await shot("access-level-editor");

      await goTo(page, "Users");
      await page.getByRole("table").first().waitFor();
      await expect(page.locator(".skeleton-row")).toHaveCount(0);
      await shot("users");
      await goTo(page, "Modules");
      await expect(page.getByRole("heading", { name: "Optional modules" })).toBeVisible();
      await shot("modules");
      await goTo(page, "Audit log");
      await expect(page.getByRole("heading", { name: "Audit log", exact: true })).toBeVisible();
      await expect(page.getByText("Loading…")).toHaveCount(0);
      await shot("audit");
      await context.close();
    });
  }
}
