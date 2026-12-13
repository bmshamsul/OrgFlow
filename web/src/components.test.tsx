import type { AuditEntry } from "@orgflow/api-client";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { tintFor } from "./components/Avatar";
import { ConfirmDialog } from "./components/Dialog";
import { Menu, MenuItem } from "./components/Menu";
import { ToastProvider, useToast } from "./components/Toast";
import { auditSentence, fieldChanges, initials, relativeTime } from "./format";

const entry = (over: Partial<AuditEntry>): AuditEntry => ({
  id: "1",
  at: "2026-12-13T10:00:00Z",
  actor_type: "user",
  actor_user_id: "u1",
  module: "people",
  action: "employee.update",
  entity_type: "people.employee",
  entity_id: "e1",
  changes: {},
  context: {},
  severity: "info",
  request_id: null,
  ip: null,
  ...over,
});

describe("people-first helpers", () => {
  it("gives the same person the same avatar tint and first-plus-last initials", () => {
    expect(tintFor("01a26f2b-d4cc")).toBe(tintFor("01a26f2b-d4cc"));
    expect(initials("Alex Rahman")).toBe("AR");
    expect(initials("admin@orgflow.test")).toBe("AD");
  });

  it("writes audit entries as sentences and falls back to the action code", () => {
    const names = new Map([["e1", "Asha Rahman"]]);
    expect(auditSentence(entry({}), "Admin", names)).toBe("Admin updated employee Asha Rahman");
    expect(
      auditSentence(
        entry({ action: "thing.happened", entity_id: "01a26f2b-d4cc-718f" }),
        "Admin",
        names,
      ),
    ).toBe("Admin thing.happened an employee");
  });

  it("lists changed fields as old and new values", () => {
    const changes = fieldChanges(
      entry({ changes: { job_title: { old: "Analyst", new: "Lead" } } }),
      new Map(),
    );
    expect(changes).toEqual([{ field: "job title", before: "Analyst", after: "Lead" }]);
  });

  it("says how long ago something happened", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect(relativeTime("2026-12-13T10:00:00Z", now)).toBe("2 hours ago");
  });
});

describe("interaction components", () => {
  it("opens a menu, runs the chosen item and closes", () => {
    const run = vi.fn();
    render(
      <MemoryRouter>
        <Menu label="More actions" trigger={<span>…</span>}>
          <MenuItem onSelect={run}>Deactivate</MenuItem>
        </Menu>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("menuitem")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Deactivate" }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("asks before a destructive action and cancels without running it", () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    render(
      <ConfirmDialog
        open
        danger
        title="Deactivate Asha?"
        confirmLabel="Deactivate"
        onConfirm={confirm}
        onCancel={cancel}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Deactivate" }));
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("announces a toast in a live region", () => {
    function Trigger() {
      const toast = useToast();
      return <button onClick={() => toast("Employee saved")}>go</button>;
    }
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "go" }));
    const text = screen.getByText("Employee saved");
    expect(text.closest("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
  });
});

describe("rowOpener", () => {
  it("opens the record for a click on the row, but leaves links and buttons to themselves", async () => {
    const { rowOpener } = await import("./components/ui");
    const open = vi.fn();
    const handler = rowOpener(open);
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    const link = document.createElement("a");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    link.appendChild(icon);
    cell.appendChild(link);
    row.appendChild(cell);
    handler({ target: cell });
    handler({ target: link });
    handler({ target: icon });
    expect(open).toHaveBeenCalledTimes(1);
  });
});
