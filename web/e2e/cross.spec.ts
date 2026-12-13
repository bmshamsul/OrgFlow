import { chooseAction, expect, goTo, PASSWORD, pick, signIn, signInOk, test } from "./fixtures";

// Cross-client steps (P1-J), driven by scripts/e2e-cross.sh together with the Android Maestro flows.
// Each test runs for exactly one CROSS_STEP; E2E_CROSS must be set (the regular journeys skip this file).
const step = process.env.CROSS_STEP;
const state = process.env.CROSS_STATE ?? "";
const OPERATOR = "operator@example.invalid";
const SHARED = "shared@example.invalid";

test("web creates an employee that Android then shows", async ({ page }) => {
  test.skip(step !== "create");
  await signInOk(page, OPERATOR);
  await page.goto("/employees/new");
  await page.getByLabel("First name").fill("Cross");
  await page.getByLabel("Last name").fill("Client");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Enter a code myself" }).click();
  await page.getByLabel("Employee code").fill("XCROSS01");
  await pick(page, "Branch");
  await pick(page, "Department");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Give OrgFlow access now").uncheck();
  await page.getByRole("button", { name: "Add employee" }).click();
  await page.getByRole("link", { name: "Open profile" }).click();
  await expect(page.getByRole("heading", { name: "Cross Client" })).toBeVisible();
});

test("the shared user signs in on the web too", async ({ page, context }) => {
  test.skip(step !== "web-session");
  await signIn(page, SHARED, PASSWORD);
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await context.storageState({ path: state });
});

test("deactivating the user on the web ends the web session as well", async ({ page, browser }) => {
  test.skip(step !== "deactivate");
  const alive = await browser.newContext({ storageState: state });
  const before = await alive.newPage();
  await before.goto("/");
  await expect(before.getByRole("navigation", { name: "Main navigation" })).toBeVisible();

  await signInOk(page, OPERATOR);
  await page.goto("/users");
  await page.getByLabel("Search", { exact: true }).fill("shared@");
  await page.getByRole("link", { name: SHARED }).click();
  await chooseAction(page, "Deactivate");
  await page.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Account deactivated")).toBeVisible();

  await goTo(before, "People");
  await expect(before.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
  await expect(before.getByText("Your session has ended")).toBeVisible();
  await alive.close();
});
