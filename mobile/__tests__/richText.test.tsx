/** Formatted task text on the phone: the renderer and the editor toolbar. */
import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Linking } from "react-native";

import { RichText } from "../src/work/RichText";
import { RichTextEditor } from "../src/work/RichTextEditor";

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <RichTextEditor label="Description" value={value} onChange={setValue} testID="desc" />;
}
const input = () => screen.getByTestId("desc");
const select = async (start: number, end: number) =>
  await fireEvent(input(), "selectionChange", { nativeEvent: { selection: { start, end } } });

describe("RichText", () => {
  it("renders bold, italic, headings and lists", async () => {
    await render(
      <RichText value={"## Plan\n**now** and *later*\n\n- a\n- b\n\n1. x"} testID="r" />,
    );
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(screen.getByText("now")).toBeTruthy();
    expect(screen.getAllByText("•")).toHaveLength(2);
    expect(screen.getByText("1.")).toBeTruthy();
  });

  it("shows HTML-looking text as text", async () => {
    await render(<RichText value={"<img src=x onerror=alert(1)>"} />);
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  });

  it("opens only safe links", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined as never);
    await render(<RichText value="[ok](https://example.com) [bad](javascript:alert(1))" />);
    await fireEvent.press(screen.getByText("ok"));
    expect(open).toHaveBeenCalledWith("https://example.com");
    expect(screen.queryByText("bad")).toBeNull();
    expect(screen.getByText(/\[bad\]\(javascript:alert\(1\)\)/)).toBeTruthy();
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });
});

describe("RichTextEditor", () => {
  it("wraps the selection and turns lines into a list", async () => {
    await render(<Harness initial="make this loud" />);
    await select(5, 9);
    await fireEvent.press(screen.getByLabelText("Bold"));
    expect(input().props.value).toBe("make **this** loud");
    await fireEvent(input(), "changeText", "one\ntwo");
    await select(0, 7);
    await fireEvent.press(screen.getByLabelText("Numbered list"));
    expect(input().props.value).toBe("1. one\n2. two");
    await fireEvent.press(screen.getByLabelText("Bulleted list"));
    expect(input().props.value).toBe("- one\n- two");
  });

  it("previews the formatted text", async () => {
    await render(<Harness initial="**Hi** there" />);
    await fireEvent(screen.getByTestId("desc-toggle"), "valueChange", true);
    expect(screen.getByTestId("desc-preview")).toBeTruthy();
    expect(screen.getByText("Hi")).toBeTruthy();
  });

  it("adds a link only for a safe address", async () => {
    await render(<Harness initial="see docs" />);
    await select(4, 8);
    await fireEvent.press(screen.getByLabelText("Link"));
    await fireEvent.changeText(screen.getByTestId("rich-link-address"), "javascript:alert(1)");
    await fireEvent.press(screen.getByLabelText("Add link"));
    expect(screen.getByText(/Enter an address that starts with/)).toBeTruthy();
    expect(input().props.value).toBe("see docs");
    await fireEvent.changeText(screen.getByTestId("rich-link-address"), "https://example.com/a");
    await fireEvent.press(screen.getByLabelText("Add link"));
    expect(input().props.value).toBe("see [docs](https://example.com/a)");
  });

  it("shows read-only text formatted", async () => {
    await render(
      <RichTextEditor
        label="Description"
        value="**bold**"
        onChange={() => undefined}
        editable={false}
        testID="d"
      />,
    );
    expect(screen.getByTestId("d-view")).toBeTruthy();
    expect(screen.queryByLabelText("Bold")).toBeNull();
  });
});
