import { expect, expectAccessible, seedRecruitment, signInOk, signOut, test } from "./fixtures";

// Recruitment (PO decision 2026-12-25): the public careers page and the hiring journey. Runs after
// the other journeys; it makes its own accounts (recruiter@, interviewer@) and its own opening.

const APPLICANT = "Nadia Applicant";
const EMAIL = "nadia.applicant@example.invalid";
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
);

let slug = "";

test.beforeAll(() => {
  slug = seedRecruitment();
});

test.describe.serial("recruitment", () => {
  test("an applicant opens the careers page, reads a position and applies with a PDF", async ({
    browser,
  }) => {
    // A new browser with nothing: no sign-in, no cookie.
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/careers");
    await expect(page.getByRole("heading", { name: "Careers", level: 1 })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "E2E Service Engineer" }).click();
    await expect(page).toHaveURL(new RegExp(`/careers/${slug}$`));
    await expect(
      page.getByRole("heading", { name: "E2E Service Engineer", level: 1 }),
    ).toBeVisible();
    await expect(page.getByText("machines", { exact: true })).toBeVisible();
    // The salary range is not public unless HR ticked it.
    await expect(page.getByText("40,000")).toHaveCount(0);

    // An incomplete form says what is missing.
    await page.getByRole("button", { name: "Send my application" }).click();
    await expect(page.getByText("Enter your name.")).toBeVisible();
    await expect(page.getByText("Attach your CV.")).toBeVisible();

    await page.getByLabel(/Full name/).fill(APPLICANT);
    await page.getByLabel(/Email address/).fill(EMAIL);
    await page.getByLabel(/Phone/).fill("+880 1712 345678");
    await page.getByLabel(/A few words/).fill("I repair sewing machines.");
    await page
      .getByLabel(/Your CV/)
      .setInputFiles({ name: "nadia-cv.pdf", mimeType: "application/pdf", buffer: PDF });
    await page.getByRole("checkbox").check();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Send my application" }).click();
    await expect(
      page.getByText("Thank you, we received your application for E2E Service Engineer."),
    ).toBeVisible();
    // No cookie was set for the visitor.
    expect(await context.cookies()).toEqual([]);
    await context.close();
  });

  test("HR moves the candidate, schedules an interview, an interviewer scores it, then HR offers, prints and hires", async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    await signInOk(page, "recruiter@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Job openings" })
      .click();
    await page.getByRole("link", { name: "E2E Service Engineer" }).click();
    await page.getByRole("tab", { name: /Candidates/ }).click();
    const card = page.locator(".tboard-card", { hasText: APPLICANT });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: `Move ${APPLICANT}` }).click();
    await page.getByRole("menuitem", { name: "Interview" }).click();
    await expect(page.getByText("Moved to Interview.")).toBeVisible();
    await expect(
      page
        .locator(".tboard-column", { hasText: "Interview" })
        .locator(".tboard-card", { hasText: APPLICANT }),
    ).toBeVisible();

    // The candidate's page: schedule the interview with the interviewer.
    await card
      .getByRole("link", { name: APPLICANT })
      .click()
      .catch(async () => {
        await page
          .locator(".tboard-card", { hasText: APPLICANT })
          .getByRole("link", { name: APPLICANT })
          .click();
      });
    await expect(page.getByRole("heading", { name: APPLICANT, level: 1 })).toBeVisible();
    await expect(page.getByText(EMAIL)).toBeVisible();
    await page.getByRole("button", { name: "Schedule an interview" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Date and time/).fill("2031-03-10T10:00");
    await dialog.getByLabel(/Place or online link/).fill("Room 2");
    await dialog.getByLabel("Ivan Interviewer").check();
    await dialog.getByRole("button", { name: "Schedule an interview" }).click();
    await expect(page.getByText("The interview is scheduled.")).toBeVisible();
    await expect(page.getByText("Room 2")).toBeVisible();
    await signOut(page);

    // The interviewer sees the candidate through the interview only and submits a scorecard.
    await signInOk(page, "interviewer@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "My interviews" })
      .click();
    await expect(page.getByRole("link", { name: APPLICANT })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`Open my scorecard: ${APPLICANT}`) }).click();
    const card2 = page.getByRole("dialog");
    for (const criterion of ["Experience", "Skills", "Communication", "Culture fit"]) {
      await card2
        .getByRole("group", { name: new RegExp(criterion) })
        .getByRole("radio", { name: "4" })
        .check({ force: true });
    }
    await card2.getByRole("radio", { name: "Hire", exact: true }).check({ force: true });
    await card2.getByRole("button", { name: "Submit scorecard" }).click();
    await expect(page.getByText("Scorecard submitted. It can no longer be changed.")).toBeVisible();
    await signOut(page);

    // HR reads the scorecard, makes the offer, prints the letter and hires.
    await signInOk(page, "recruiter@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Candidates" })
      .click();
    await page.getByRole("link", { name: APPLICANT }).click();
    await expect(page.getByText("Ivan Interviewer")).toBeVisible();
    await expect(page.getByText("Skills")).toBeVisible();
    await page.getByLabel("Salary", { exact: true }).fill("52000");
    await page.getByLabel("Currency").fill("BDT");
    await page.getByLabel("Start date").fill("2031-04-01");
    await page.getByRole("button", { name: "Save offer" }).click();
    await expect(page.getByText("The offer was saved.")).toBeVisible();
    await page.getByRole("button", { name: /Print/ }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer.locator("iframe, object, embed").first()).toBeAttached();
    await viewer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Hire", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Hire", exact: true }).click();
    await expect(page.getByText(`${APPLICANT} was hired.`)).toBeVisible();

    // The employee exists and onboarding has started.
    await page.getByRole("link", { name: "Open the employee" }).click();
    await expect(page.getByRole("heading", { name: APPLICANT, level: 1 })).toBeVisible();
    await page.getByRole("tab", { name: "Onboarding" }).click();
    await expect(page.getByText("Prepare the laptop")).toBeVisible();
    await signOut(page);
    void browser;
  });
});
