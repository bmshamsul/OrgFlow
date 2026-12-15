/** The day calendar of the leave request on the phone: taps, labels, months. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Text } from "react-native";

import { DayCalendar, describeSelection, type BookedDay } from "../src/leave/DayCalendar";

function Harness({
  initial = ["", ""] as [string, string],
  weeklyOff = ["friday", "saturday"],
  holidays = [] as [string, string][],
  booked = [] as [string, BookedDay][],
  onYear,
}: {
  initial?: [string, string];
  weeklyOff?: string[];
  holidays?: [string, string][];
  booked?: [string, BookedDay][];
  onYear?: (year: number) => void;
}) {
  const [range, setRange] = useState<[string, string]>(initial);
  return (
    <>
      <DayCalendar
        start={range[0]}
        end={range[1]}
        onChange={(a, b) => setRange([a, b])}
        weeklyOff={new Set(weeklyOff)}
        holidays={new Map(holidays)}
        booked={new Map(booked)}
        onYear={onYear}
      />
      <Out value={range.join("|")} />
    </>
  );
}
// A plain element that exposes the selection to the test.
const Out = ({ value }: { value: string }) => <Text testID="range">{value}</Text>;

const day = (iso: string) => screen.getByTestId(`leave-day-${iso}`);
const range = () => screen.getByTestId("range").props.children as string;

describe("DayCalendar", () => {
  it("one tap is one day, a second tap a range in either order, a third starts again", async () => {
    await render(<Harness initial={["2027-03-01", "2027-03-01"]} />);
    await fireEvent.press(day("2027-03-10"));
    expect(range()).toBe("2027-03-10|2027-03-10");
    await fireEvent.press(day("2027-03-12"));
    expect(range()).toBe("2027-03-10|2027-03-12");
    expect(day("2027-03-11").props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(day("2027-03-20"));
    expect(range()).toBe("2027-03-20|2027-03-20");
    await fireEvent.press(day("2027-03-15"));
    expect(range()).toBe("2027-03-15|2027-03-20");
    await fireEvent.press(day("2027-03-25"));
    expect(range()).toBe("2027-03-25|2027-03-25");
  });

  it("does not wait for a second day when the selection came from outside", async () => {
    await render(<Harness initial={["2027-03-03", "2027-03-05"]} />);
    await fireEvent.press(day("2027-03-10"));
    expect(range()).toBe("2027-03-10|2027-03-10");
  });

  it("names every day in full with its status", async () => {
    await render(
      <Harness
        holidays={[["2027-03-17", "Founders Day"]]}
        booked={[
          ["2027-03-22", "approved"],
          ["2027-03-23", "pending"],
        ]}
        initial={["2027-03-03", "2027-03-03"]}
      />,
    );
    // 2027-03-05 is a Friday.
    expect(day("2027-03-05").props.accessibilityLabel).toBe("Friday, 5 March 2027, weekly day off");
    expect(day("2027-03-17").props.accessibilityLabel).toContain("holiday, Founders Day");
    expect(day("2027-03-22").props.accessibilityLabel).toContain("leave already approved");
    expect(day("2027-03-23").props.accessibilityLabel).toContain("waiting for approval");
    expect(day("2027-03-03").props.accessibilityState).toMatchObject({ selected: true });
    // Marked days can still be chosen: the server decides what counts.
    await fireEvent.press(day("2027-03-05"));
    expect(range()).toBe("2027-03-05|2027-03-05");
  });

  it("changes the month and tells the screen the year", async () => {
    const onYear = jest.fn();
    await render(<Harness initial={["2026-12-10", "2026-12-10"]} onYear={onYear} />);
    expect(screen.getByTestId("leave-calendar-month")).toHaveTextContent("December 2026");
    await fireEvent.press(screen.getByTestId("leave-calendar-next"));
    expect(screen.getByTestId("leave-calendar-month")).toHaveTextContent("January 2027");
    expect(onYear).toHaveBeenLastCalledWith(2027);
    await fireEvent.press(screen.getByTestId("leave-calendar-prev"));
    expect(screen.getByTestId("leave-calendar-month")).toHaveTextContent("December 2026");
    expect(onYear).toHaveBeenLastCalledWith(2026);
  });

  it("describes a selection", () => {
    expect(describeSelection("2027-03-03", "2027-03-03")).toBe("Wed 3 Mar");
    expect(describeSelection("2027-03-03", "2027-03-05")).toBe("3 to 5 Mar");
    expect(describeSelection("2027-02-27", "2027-03-02")).toBe("27 Feb to 2 Mar");
  });
});
