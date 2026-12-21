import { describe, expect, it } from "vitest";
import { panelOrder } from "./components/Notifications";

describe("panelOrder", () => {
  it("puts unread first, announcements first within each, newest order kept", () => {
    const rows = [
      { id: 1, kind: "leave.decided", read_at: null },
      { id: 2, kind: "announcements.published", read_at: "2026-12-20T10:00:00Z" },
      { id: 3, kind: "announcements.published", read_at: null },
      { id: 4, kind: "tasks.due", read_at: "2026-12-20T09:00:00Z" },
      { id: 5, kind: "messaging.message", read_at: null },
    ];
    expect(panelOrder(rows).map((r) => r.id)).toEqual([3, 1, 5, 2, 4]);
  });
});
