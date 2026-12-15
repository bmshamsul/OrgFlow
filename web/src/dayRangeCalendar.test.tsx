/** The one calendar of the leave request: single day, ranges in both directions, drag, a third
 * click starting over, keyboard, and marks for days off, holidays and leave already booked. */
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { DayRangeCalendar, describeSelection, type BookedDay } from "./components/DayRangeCalendar";

function Harness({
  initial = ["", ""],
  weeklyOff = ["friday", "saturday"],
  holidays = [] as [string, string][],
  booked = [] as [string, BookedDay][],
}) {
  const [range, setRange] = useState<[string, string]>(initial as [string, string]);
  return (
    <>
      <DayRangeCalendar
        start={range[0]}
        end={range[1]}
        label="Days"
        onChange={(a, b) => setRange([a, b])}
        weeklyOff={new Set(weeklyOff)}
        holidays={new Map(holidays)}
        booked={new Map(booked)}
      />
      <output data-testid="range">{range.join("|")}</output>
    </>
  );
}

const day = (iso: string) => screen.getByTestId(`leave-day-${iso}`);
const range = () => screen.getByTestId("range").textContent;
const START: [string, string] = ["2027-03-03", "2027-03-03"];

describe("DayRangeCalendar", () => {
  it("one tap is a one-day selection", () => {
    render(<Harness initial={["2027-03-01", "2027-03-01"]} />);
    fireEvent.click(day("2027-03-10"));
    expect(range()).toBe("2027-03-10|2027-03-10");
    expect(day("2027-03-10").getAttribute("aria-selected")).toBe("true");
    expect(day("2027-03-11").getAttribute("aria-selected")).toBe("false");
  });

  it("a second tap selects the range, in either order, and a third starts again", () => {
    render(<Harness initial={["2027-03-01", "2027-03-01"]} />);
    fireEvent.click(day("2027-03-10"));
    fireEvent.click(day("2027-03-12"));
    expect(range()).toBe("2027-03-10|2027-03-12");
    expect(day("2027-03-11").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(day("2027-03-20"));
    expect(range()).toBe("2027-03-20|2027-03-20");
    fireEvent.click(day("2027-03-15"));
    expect(range()).toBe("2027-03-15|2027-03-20");
    fireEvent.click(day("2027-03-25"));
    expect(range()).toBe("2027-03-25|2027-03-25");
  });

  it("tapping the same day twice keeps the single day", () => {
    render(<Harness initial={START} />);
    fireEvent.click(day("2027-03-03"));
    expect(range()).toBe("2027-03-03|2027-03-03");
  });

  it("dragging across days selects the range, either direction, and the click after is ignored", () => {
    render(<Harness initial={["2027-03-01", "2027-03-01"]} />);
    fireEvent.pointerDown(day("2027-03-10"), { button: 0, pointerType: "mouse" });
    fireEvent.pointerEnter(day("2027-03-11"), { pointerType: "mouse" });
    fireEvent.pointerEnter(day("2027-03-12"), { pointerType: "mouse" });
    fireEvent.pointerUp(window);
    fireEvent.click(day("2027-03-12"));
    expect(range()).toBe("2027-03-10|2027-03-12");
    fireEvent.pointerDown(day("2027-03-18"), { button: 0, pointerType: "mouse" });
    fireEvent.pointerEnter(day("2027-03-16"), { pointerType: "mouse" });
    fireEvent.pointerUp(window);
    expect(range()).toBe("2027-03-16|2027-03-18");
    // Moving over days without the button down selects nothing.
    fireEvent.pointerEnter(day("2027-03-22"), { pointerType: "mouse" });
    expect(range()).toBe("2027-03-16|2027-03-18");
  });

  it("a finger does not drag (it taps twice)", () => {
    render(<Harness initial={["2027-03-01", "2027-03-01"]} />);
    fireEvent.pointerDown(day("2027-03-10"), { button: 0, pointerType: "touch" });
    fireEvent.pointerEnter(day("2027-03-12"), { pointerType: "touch" });
    expect(range()).toBe("2027-03-01|2027-03-01");
  });

  it("moves with the arrow keys, selects with Enter and Space, extends with Shift", () => {
    render(<Harness initial={START} />);
    const grid = screen.getByRole("grid");
    expect(grid.getAttribute("aria-label")).toBe("Days, March 2027");
    // Only one cell is in the tab order.
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    fireEvent.keyDown(day("2027-03-03"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(day("2027-03-04"));
    fireEvent.keyDown(day("2027-03-04"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(day("2027-03-11"));
    fireEvent.keyDown(day("2027-03-11"), { key: "Enter" });
    expect(range()).toBe("2027-03-11|2027-03-11");
    fireEvent.keyDown(day("2027-03-11"), { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(day("2027-03-12"), { key: "ArrowRight", shiftKey: true });
    expect(range()).toBe("2027-03-11|2027-03-13");
    fireEvent.keyDown(day("2027-03-13"), { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(day("2027-03-12"), { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(day("2027-03-11"), { key: "ArrowLeft", shiftKey: true });
    expect(range()).toBe("2027-03-10|2027-03-11");
    fireEvent.keyDown(day("2027-03-10"), { key: " " });
    expect(range()).toBe("2027-03-10|2027-03-10");
  });

  it("changes the month with the buttons and when the arrows run off the edge", () => {
    render(<Harness initial={START} />);
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Days, April 2027");
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    fireEvent.click(day("2027-03-31"));
    fireEvent.keyDown(day("2027-03-31"), { key: "ArrowRight" });
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Days, April 2027");
    expect(document.activeElement).toBe(day("2027-04-01"));
    fireEvent.keyDown(day("2027-04-01"), { key: "PageUp" });
    expect(screen.getByRole("grid").getAttribute("aria-label")).toBe("Days, March 2027");
  });

  it("names every day in full with its status, and marks days off, holidays and booked leave", () => {
    render(
      <Harness
        initial={START}
        holidays={[["2027-03-17", "Independence Day"]]}
        booked={[
          ["2027-03-22", "approved"],
          ["2027-03-23", "pending"],
        ]}
      />,
    );
    // 2027-03-05 is a Friday.
    expect(day("2027-03-05").getAttribute("aria-label")).toBe(
      "Friday, 5 March 2027, Weekly day off",
    );
    expect(day("2027-03-05").className).toContain("day-off");
    expect(day("2027-03-17").getAttribute("aria-label")).toBe(
      "Wednesday, 17 March 2027, holiday, Independence Day",
    );
    expect(day("2027-03-17").className).toContain("day-holiday");
    expect(day("2027-03-17").getAttribute("title")).toBe("Independence Day");
    expect(day("2027-03-22").getAttribute("aria-label")).toContain("leave already approved");
    expect(day("2027-03-23").getAttribute("aria-label")).toContain(
      "leave already waiting for approval",
    );
    expect(day("2027-03-23").className).toContain("day-booked-pending");
    // They can still be chosen: the server decides what counts.
    fireEvent.click(day("2027-03-05"));
    expect(range()).toBe("2027-03-05|2027-03-05");
  });

  it("describes a selection", () => {
    expect(describeSelection("2027-03-03", "2027-03-03")).toBe("Wed 3 Mar");
    expect(describeSelection("2027-03-03", "2027-03-05")).toBe("3 to 5 Mar");
    expect(describeSelection("2027-02-27", "2027-03-02")).toBe("27 Feb to 2 Mar");
  });
});
