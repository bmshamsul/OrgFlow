import type { Page } from "@playwright/test";

import {
  expect,
  expectAccessible,
  goTo,
  moveTrainingSessionToPast,
  pick,
  seedTraining,
  signInOk,
  signOut,
  test,
} from "./fixtures";

// Training: HR makes a course and a session (room for one), the employee asks for it, the line
// manager approves in Approvals, HR puts a second person on the waiting list, then (the session
// moved into the past) records attendance and completion with a certificate scan, and the employee
// sees the certificate. Uses traininghr@ (set up by scripts/e2e-web.sh), employee@ and manager@.

const COURSE = "E2E Fire Safety";
let names = { employee: "", manager: "" };

const pad = (n: number) => String(n).padStart(2, "0");
const tomorrowAt = (hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hour)}:00`;
};

test.beforeAll(() => {
  names = seedTraining();
});

const nav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
const row = (page: Page, text: string) => page.locator("tbody tr").filter({ hasText: text });

test.describe.serial("training", () => {
  test("HR makes a course and schedules a session with one place", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "traininghr@example.invalid");
    await expect(nav(page).getByRole("link", { name: "My training" })).toHaveCount(0); // no employee record
    await nav(page).getByRole("link", { name: "Training admin" }).click();
    await expect(page.getByRole("heading", { name: "Training admin", level: 1 })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "New course" }).click();

    // What is missing is named; nothing is saved.
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Enter a title.")).toBeVisible();
    await page.getByLabel(/^Title/).fill(COURSE);
    await page.getByLabel(/^Provider/).fill("Safe Works");
    await page.getByLabel(/^Default hours/).fill("2");
    await page.getByLabel(/^Certificate valid for/).fill("12");
    await page.getByLabel(/^Cost/).fill("1500");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Name the currency of the cost.")).toBeVisible();
    await page.getByLabel(/^Currency/).fill("bdt");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The course was saved.")).toBeVisible();
    await expect(page.getByRole("heading", { name: COURSE, level: 1 })).toBeVisible();
    await expect(page.getByText("BDT 1500")).toBeVisible();

    await page.getByRole("link", { name: "New session" }).click();
    await page.getByLabel(/^Starts/).fill(tomorrowAt(9));
    await page.getByLabel(/^Ends/).fill(tomorrowAt(8));
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The session cannot end before it starts.")).toBeVisible();
    await page.getByLabel(/^Ends/).fill(tomorrowAt(11));
    await page.getByLabel(/^Venue/).fill("Dhaka office");
    await page.getByLabel(/^Places/).fill("1");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The session was saved.")).toBeVisible();
    await expect(page.getByText("1 of 1 places left")).toBeVisible();
    await expectAccessible(page);
  });

  test("the employee finds the course and asks for the session", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "employee@example.invalid");
    await nav(page).getByRole("link", { name: "My training" }).click();
    await expect(nav(page).getByRole("link", { name: "Training admin" })).toHaveCount(0);
    await expect(page.getByText("You are not enrolled in any training.")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("tab", { name: "Catalogue" }).click();
    await page.getByLabel("Search the catalogue").fill("E2E Fire");
    await expect(row(page, COURSE)).toBeVisible();
    // The cost is not shown to an employee.
    await expect(page.getByText("1500")).toHaveCount(0);
    await expectAccessible(page);
    await row(page, COURSE)
      .getByRole("button", { name: /Request this training/ })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(dialog.getByText("Say why you need this training.")).toBeVisible();
    await dialog.getByLabel("Session").selectOption({ index: 1 });
    await dialog
      .getByLabel(/Why do you need this training/)
      .fill("I am the fire warden of my floor.");
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Your request was sent to your manager.")).toBeVisible();
    await page.getByRole("tab", { name: "My requests" }).click();
    await expect(row(page, COURSE)).toContainText("Waiting for approval");
    await expect(row(page, COURSE).getByRole("button", { name: /Withdraw/ })).toBeVisible();
    await expectAccessible(page);
  });

  test("the line manager sees it in Team training and approves it in Approvals", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInOk(page, "manager@example.invalid");
    await nav(page).getByRole("link", { name: "Team training" }).click();
    await expect(page.getByText(/Scores and feedback are not shown here/)).toBeVisible();
    await page.getByRole("tab", { name: "Requests" }).click();
    await expect(row(page, names.employee)).toContainText("Waiting for approval");
    await expectAccessible(page);
    await row(page, names.employee)
      .getByRole("link", { name: /Open approval/ })
      .click();
    await expect(page.getByText("I am the fire warden of my floor.")).toBeVisible();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByText("Request approved")).toBeVisible();

    // The person is enrolled at once: the team list shows the place.
    await goTo(page, "Team training");
    await expect(row(page, names.employee)).toContainText("Enrolled");
    await expectAccessible(page);
  });

  test("the employee has a place; HR puts a second person on the waiting list", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInOk(page, "employee@example.invalid");
    await nav(page).getByRole("link", { name: "My training" }).click();
    await expect(row(page, COURSE)).toContainText("Enrolled");
    await expectAccessible(page);
    await signOut(page);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

    await signInOk(page, "traininghr@example.invalid");
    await nav(page).getByRole("link", { name: "Training admin" }).click();
    await page.getByRole("link", { name: COURSE }).click();
    await page.getByRole("link", { name: /Open session/ }).click();
    await expect(page.getByText("Full", { exact: true }).first()).toBeVisible();
    // HR has no employee record, so the page does not offer to ask for the training.
    await expect(page.getByRole("button", { name: "Request this training" })).toHaveCount(0);
    await expect(row(page, names.employee)).toContainText("Enrolled");
    await page.getByRole("button", { name: "Enrol people" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Enrol people" }).click();
    await expect(dialog.getByText("Choose at least one person or a department.")).toBeVisible();
    // The failed submit moves focus to the message; choose a person after that.
    await expect(dialog.locator("[data-form-problem]")).toBeFocused();
    await pick(dialog, "Add a person", names.manager, names.manager.split(" ")[0]);
    await expect(dialog.getByRole("list", { name: "People" })).toContainText(names.manager);
    await dialog.getByRole("button", { name: "Enrol people" }).click();
    await expect(page.getByText("0 enrolled, 1 on the waiting list, 0 left out.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(row(page, names.manager)).toContainText("Waiting list place 1");
    await expectAccessible(page);
  });

  test("HR records attendance, completion and a certificate scan", async ({ page }) => {
    test.setTimeout(120_000);
    moveTrainingSessionToPast(COURSE);
    await signInOk(page, "traininghr@example.invalid");
    await nav(page).getByRole("link", { name: "Training admin" }).click();
    await page.getByRole("tab", { name: "Sessions" }).click();
    await row(page, COURSE)
      .getByRole("link", { name: /Open session/ })
      .click();
    await expect(page.getByText(/The session has started/)).toBeVisible();
    // Only an enrolled person can be recorded, not the one who waits.
    await expect(row(page, names.manager).getByRole("button", { name: /^Record/ })).toHaveCount(0);
    await row(page, names.employee)
      .getByRole("button", { name: /^Record/ })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Outcome").selectOption("completed");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(
      dialog.getByText("Mark the person present or choose attendance first."),
    ).toBeVisible();
    await dialog.getByLabel("Attendance").selectOption("present");
    await dialog.getByLabel("Score (0 to 100)").fill("90");
    await dialog.getByLabel("Feedback").fill("Led the drill well.");
    await dialog.getByLabel("Certificate scan").setInputFiles({
      name: "certificate.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(
        "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
      ),
    });
    await expect(dialog.getByRole("button", { name: "Remove file certificate.pdf" })).toBeVisible();
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved.")).toBeVisible();
    await expect(row(page, names.employee)).toContainText("Present");
    await expect(row(page, names.employee)).toContainText("Completed");
    await expect(row(page, names.employee)).toContainText("90");
    await expect(row(page, names.employee).locator(".pill", { hasText: "Valid" })).toBeVisible();
    await expectAccessible(page);

    // Marking the session held closes the waiting list.
    await page.getByRole("button", { name: "Mark session held" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Mark session held" }).click();
    await expect(page.getByText("The session was marked as held.")).toBeVisible();
  });

  test("the employee sees the certificate and the history; the manager does not see the score", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signInOk(page, "employee@example.invalid");
    await nav(page).getByRole("link", { name: "My training" }).click();
    await page.getByRole("tab", { name: "Certificates" }).click();
    await expect(row(page, COURSE).locator(".pill", { hasText: "Valid" })).toBeVisible();
    await expect(row(page, COURSE)).toContainText("certificate.pdf");
    await expectAccessible(page);
    await page.getByRole("tab", { name: "History" }).click();
    await expect(row(page, COURSE)).toContainText("Completed");
    await expect(row(page, COURSE)).toContainText("out of 100");
    await expectAccessible(page);
    await signOut(page);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

    await signInOk(page, "manager@example.invalid");
    await nav(page).getByRole("link", { name: "Team training" }).click();
    // The choice lives in the address, so the radio follows a moment later.
    await page.getByRole("radio", { name: "History" }).click();
    await expect(page.getByRole("radio", { name: "History" })).toBeChecked();
    await expect(row(page, names.employee)).toContainText("Completed");
    await expect(page.getByText("out of 100")).toHaveCount(0);
  });

  test("HR reads the report and downloads it", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "traininghr@example.invalid");
    await nav(page).getByRole("link", { name: "Training report" }).click();
    await expect(page.getByRole("heading", { name: "Training report", level: 1 })).toBeVisible();
    await expect(row(page, names.employee)).toContainText("100.0%");
    await expect(page.locator(".stat-value", { hasText: "100.0%" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("radio", { name: "Department" }).check();
    await expect(page.getByRole("columnheader", { name: "Department" })).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download CSV" }).click();
    expect((await download).suggestedFilename()).toMatch(/^training-.*\.csv$/);
  });
});
