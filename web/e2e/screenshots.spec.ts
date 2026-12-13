import { goTo, signInOk, test } from "./fixtures";

// Evidence screenshots for the milestone report; skipped unless E2E_SCREENSHOTS names a directory.
const out = process.env.E2E_SCREENSHOTS;

test("screenshots", async ({ page }) => {
  test.skip(!out, "set E2E_SCREENSHOTS to a directory to capture screenshots");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.screenshot({ path: `${out}/01-sign-in.png` });
  await signInOk(page, "operator@example.invalid");
  await goTo(page, "People");
  await page.getByRole("table").first().waitFor();
  await page.screenshot({ path: `${out}/02-employees.png` });
  await goTo(page, "Roles");
  await page.getByRole("link", { name: "E2E operator" }).click();
  await page.getByRole("heading", { name: "Permissions and scopes" }).waitFor();
  await page.screenshot({ path: `${out}/03-role-editor.png` });
  await goTo(page, "Modules");
  await page.getByRole("heading", { name: "Optional modules" }).waitFor();
  await page.screenshot({ path: `${out}/04-modules.png` });
  await goTo(page, "Audit log");
  await page.getByRole("table").first().waitFor();
  await page.screenshot({ path: `${out}/05-audit.png` });
});
