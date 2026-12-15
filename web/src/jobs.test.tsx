/** Background jobs (P2-E): the failed-jobs page with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const withJobs = (permissions: string[]): Me => ({
  ...ADMIN,
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
});
const JOB = {
  id: "j1",
  task: "files.purge_unlinked",
  module: "files",
  args: { n: "7" },
  attempts: 2,
  max_attempts: 2,
  last_error: "OperationalError: the database went away",
  created_at: "2026-12-14T03:40:00Z",
  finished_at: "2026-12-14T03:41:00Z",
};

describe("background jobs", () => {
  it("lists failed jobs with a plain name, the error and the number of tries", async () => {
    server.use(
      meHandler(withJobs(["jobs.failed.view", "jobs.failed.retry"])),
      ...background(),
      http.get("*/api/v1/jobs/failed", () => page([JOB, { ...JOB, id: "j2", task: "x.unknown" }])),
    );
    renderApp("/settings/jobs");
    const row = await screen.findByTestId("job-j1");
    expect(within(row).getByText("Remove unattached uploads")).toBeTruthy();
    expect(within(row).getByText("2 of 2")).toBeTruthy();
    expect(within(row).getByText(/the database went away/)).toBeTruthy();
    // A task the page does not know is shown by its own name.
    expect(within(screen.getByTestId("job-j2")).getAllByText("x.unknown").length).toBeGreaterThan(
      0,
    );
  });

  it("queues a failed job again and says so", async () => {
    const retried: string[] = [];
    server.use(
      meHandler(withJobs(["jobs.failed.view", "jobs.failed.retry"])),
      csrf,
      ...background(),
      http.get("*/api/v1/jobs/failed", () => page(retried.length ? [] : [JOB])),
      http.post("*/api/v1/jobs/failed/:id/retry", ({ params }) => {
        retried.push(String(params.id));
        return HttpResponse.json({ ...JOB });
      }),
    );
    renderApp("/settings/jobs");
    fireEvent.click(
      await screen.findByRole("button", { name: "Try Remove unattached uploads again" }),
    );
    await waitFor(() => expect(retried).toEqual(["j1"]));
    expect(await screen.findByText("The job is queued again")).toBeTruthy();
    expect(await screen.findByText("No failed jobs")).toBeTruthy();
  });

  it("offers no retry without the retry permission", async () => {
    server.use(
      meHandler(withJobs(["jobs.failed.view"])),
      ...background(),
      http.get("*/api/v1/jobs/failed", () => page([JOB])),
    );
    renderApp("/settings/jobs");
    await screen.findByTestId("job-j1");
    expect(screen.queryByRole("button", { name: /again/ })).toBeNull();
  });

  it("shows an empty state, and the page is hidden without the view permission", async () => {
    server.use(
      meHandler(withJobs(["jobs.failed.view"])),
      ...background(),
      http.get("*/api/v1/jobs/failed", () => page([])),
    );
    const view = renderApp("/settings/jobs");
    expect(await screen.findByText("No failed jobs")).toBeTruthy();
    view.unmount();
    server.use(meHandler(withJobs(["people.employee.view"])), ...background());
    renderApp("/settings/jobs");
    await waitFor(() => expect(screen.queryByText("No failed jobs")).toBeNull());
    expect(screen.queryByRole("link", { name: "Background jobs" })).toBeNull();
  });

  it("puts Background jobs in the Administration navigation for people who may view it", async () => {
    server.use(
      meHandler(withJobs(["jobs.failed.view"])),
      ...background(),
      http.get("*/api/v1/jobs/failed", () => page([])),
    );
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Background jobs" })).toBeTruthy();
  });
});
