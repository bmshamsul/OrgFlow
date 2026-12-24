import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Combobox, type ComboOption } from "./components/Combobox";
import { Modal } from "./components/Dialog";
import { FormFocus, FormProblem, useFormGuard } from "./components/formFocus";
import { ToastProvider, useToast } from "./components/Toast";
import { TextField } from "./components/ui";
import { meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

describe("a failed submit (H2, H3, M1)", () => {
  it("keeps sign-in enabled, names what is missing and focuses the first empty field", async () => {
    server.use(meHandler(null));
    renderApp("/");
    const button = await screen.findByRole("button", { name: "Sign in" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    const email = screen.getByLabelText("Email");
    expect(await screen.findByText("Enter your email.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    expect(email.getAttribute("aria-invalid")).toBe("true");
    expect(email.getAttribute("aria-describedby")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(email));
  });

  it("focuses the error banner when the server refuses and no field is at fault", async () => {
    server.use(
      meHandler(null),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/password/reset-request", () =>
        HttpResponse.json(
          { error: { code: "THROTTLED", message: "Slow down", details: [], request_id: "r" } },
          { status: 429 },
        ),
      ),
    );
    renderApp("/forgot-password");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "a@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(alert));
  });

  it("moves focus to the first invalid field of any form with a guard", async () => {
    function Demo() {
      const guard = useFormGuard();
      const [a, setA] = useState("");
      const [b, setB] = useState("");
      const [tried, setTried] = useState(false);
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            guard.check([[!!a && !!b, "Fill in both"]]);
          }}
        >
          <TextField label="A" value={a} onChange={(e) => setA(e.target.value)} />
          <TextField
            label="B"
            value={b}
            onChange={(e) => setB(e.target.value)}
            error={tried && !b ? "B is needed" : undefined}
          />
          <FormProblem problem={guard.problem} />
          <button type="submit">Go</button>
        </form>
      );
    }
    render(
      <>
        <FormFocus />
        <Demo />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    const b = screen.getByLabelText("B");
    await waitFor(() => expect(document.activeElement).toBe(b));
    expect(b.getAttribute("aria-describedby")).toBe(`${b.id}-error`);
    expect(screen.getByRole("alert").textContent).toContain("Fill in both");
  });
});

describe("discarding changes (M2)", () => {
  function Host({ onClose }: { onClose: () => void }) {
    return (
      <Modal open title="Edit thing" onClose={onClose}>
        <input aria-label="Name" />
        <input type="search" aria-label="Find" />
      </Modal>
    );
  }
  const cancel = () =>
    fireEvent(
      screen.getByRole("dialog", { hidden: true }),
      new Event("cancel", { cancelable: true }),
    );

  it("closes at once when nothing was typed", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    cancel();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Discard changes?")).toBeNull();
  });

  it("does not count a search box as a change", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    fireEvent.input(screen.getByLabelText("Find"), { target: { value: "x" } });
    cancel();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks first when the form was edited, and keeps the input", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Rina" } });
    cancel();
    expect(onClose).not.toHaveBeenCalled();
    const ask = screen.getByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard changes?")).toBeNull();
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Rina");
    cancel();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks on a click on the backdrop too", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    fireEvent.input(screen.getByLabelText("Name"), { target: { value: "Rina" } });
    fireEvent.mouseDown(screen.getByRole("dialog", { hidden: true }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard changes?")).toBeTruthy();
  });
});

describe("toasts (M5)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function Buttons() {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast("Saved")}>ok</button>
        <button onClick={() => toast("Could not save", "error")}>bad</button>
      </>
    );
  }
  it("keeps an error until it is closed, and lets a success go after 5 seconds unless hovered", () => {
    render(
      <ToastProvider>
        <Buttons />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("ok"));
    fireEvent.click(screen.getByText("bad"));
    const ok = screen.getByText("Saved").closest(".toast") as HTMLElement;
    fireEvent.mouseEnter(ok);
    act(() => void vi.advanceTimersByTime(8000));
    expect(screen.getByText("Saved")).toBeTruthy(); // paused while hovered
    fireEvent.mouseLeave(ok);
    act(() => void vi.advanceTimersByTime(5100));
    expect(screen.queryByText("Saved")).toBeNull();
    expect(screen.getByText("Could not save")).toBeTruthy(); // errors stay
    expect(
      screen.getByText("Could not save").closest("[aria-live]")?.getAttribute("aria-live"),
    ).toBe("assertive");
    fireEvent.click(
      within(screen.getByText("Could not save").closest(".toast") as HTMLElement).getByRole(
        "button",
        { name: "Close" },
      ),
    );
    expect(screen.queryByText("Could not save")).toBeNull();
  });
});

describe("combobox (M6)", () => {
  const options: ComboOption[] = [
    { value: "BD", label: "Bangladesh" },
    { value: "IN", label: "India" },
    { value: "IE", label: "Ireland" },
  ];
  function Harness() {
    const [value, setValue] = useState("");
    return <Combobox label="Country" options={options} value={value} onChange={setValue} />;
  }
  it("does not open on focus; opens on ArrowDown or typing and announces the matches", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "Country" });
    fireEvent.focus(input);
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("status").textContent).toBe("3 matches");
    fireEvent.change(input, { target: { value: "ind" } });
    expect(screen.getByRole("status").textContent).toBe("1 match");
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByRole("status").textContent).toBe("0 matches");
  });
  it("draws at most 50 options and says how many more there are (M13)", () => {
    const many: ComboOption[] = Array.from({ length: 120 }, (_, n) => ({
      value: `v${n}`,
      label: `Zone ${n}`,
    }));
    render(<Combobox label="Zone" options={many} value="" onChange={() => {}} />);
    const input = screen.getByRole("combobox", { name: "Zone" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")).toHaveLength(50);
    expect(screen.getByText("Keep typing to narrow the list (70 more).")).toBeTruthy();
    fireEvent.change(input, { target: { value: "Zone 11" } });
    expect(screen.queryByText(/Keep typing/)).toBeNull();
  });
});

describe("number fields (L4)", () => {
  function Amount({ max }: { max?: number }) {
    const [value, setValue] = useState("");
    return (
      <TextField
        label="Amount"
        type="number"
        min="0"
        max={max}
        step="0.01"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    );
  }
  it("is a text field with a decimal keyboard that refuses letters, e and a minus sign", () => {
    render(<Amount />);
    const input = screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.inputMode).toBe("decimal");
    fireEvent.change(input, { target: { value: "12.5" } });
    expect(input.value).toBe("12.5");
    fireEvent.change(input, { target: { value: "12.5e3" } });
    expect(input.value).toBe("12.5");
    fireEvent.change(input, { target: { value: "-3" } });
    expect(input.value).toBe("12.5");
    const prevented = !fireEvent.keyDown(input, { key: "e" });
    expect(prevented).toBe(true);
  });
  it("says what is wrong with a number out of range after the person leaves the field", () => {
    render(<Amount max={100} />);
    const input = screen.getByRole("textbox", { name: "Amount" });
    fireEvent.change(input, { target: { value: "250" } });
    expect(screen.queryByText("Enter a number from 0 to 100.")).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByText("Enter a number from 0 to 100.")).toBeTruthy();
  });
});
