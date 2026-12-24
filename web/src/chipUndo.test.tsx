import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { ChipList, type Choice } from "./components/CommBits";
import { ToastProvider } from "./components/Toast";

function Harness() {
  const [items, setItems] = useState<Choice[]>([
    { id: "a", name: "Anna" },
    { id: "b", name: "Bashir" },
  ]);
  return (
    <ToastProvider>
      <ChipList
        label="Chosen"
        items={items}
        onRemove={(id) => setItems((all) => all.filter((i) => i.id !== id))}
        onRestore={(item) => setItems((all) => [...all, item])}
      />
    </ToastProvider>
  );
}

describe("removing a chip", () => {
  it("removes at once and offers Undo", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Anna" }));
    expect(screen.queryByText("Anna")).toBeNull();
    expect(screen.getByText("Removed Anna.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("Anna")).toBeTruthy();
    expect(screen.queryByText("Removed Anna.")).toBeNull();
  });

  it("lets the offer go after 5 seconds", async () => {
    vi.useFakeTimers();
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Bashir" }));
    expect(screen.getByText("Removed Bashir.")).toBeTruthy();
    vi.advanceTimersByTime(5100);
    vi.useRealTimers();
    await waitFor(() => expect(screen.queryByText("Removed Bashir.")).toBeNull());
  });
});
