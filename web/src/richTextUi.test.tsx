/** The formatting toolbar, the preview and the safe rendering of task text. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { RichText } from "./components/RichText";
import { RichTextEditor } from "./components/RichTextEditor";

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <RichTextEditor label="Description" value={value} onChange={setValue} />
      <output data-testid="raw">{value}</output>
    </>
  );
}
const area = () => screen.getByLabelText("Description") as HTMLTextAreaElement;
const raw = () => screen.getByTestId("raw").textContent;
const select = (start: number, end: number) => {
  area().focus();
  area().setSelectionRange(start, end);
};

describe("RichTextEditor", () => {
  it("wraps the selection in bold and italic", async () => {
    render(<Harness initial="make this loud" />);
    select(5, 9);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(raw()).toBe("make **this** loud");
    await waitFor(() => expect(area().selectionStart).toBe(7));
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    expect(raw()).toBe("make ***this*** loud");
  });

  it("answers Ctrl and Cmd + B and I", () => {
    render(<Harness initial="abc" />);
    select(0, 3);
    fireEvent.keyDown(area(), { key: "b", ctrlKey: true });
    expect(raw()).toBe("**abc**");
    select(2, 5);
    fireEvent.keyDown(area(), { key: "i", metaKey: true });
    expect(raw()).toBe("***abc***");
  });

  it("turns lines into a bulleted or numbered list and a heading", async () => {
    render(<Harness initial={"one\ntwo"} />);
    select(0, 7);
    fireEvent.click(screen.getByRole("button", { name: "Bulleted list" }));
    expect(raw()).toBe("- one\n- two");
    await waitFor(() => expect([area().selectionStart, area().selectionEnd]).toEqual([0, 11]));
    fireEvent.click(screen.getByRole("button", { name: "Numbered list" }));
    expect(raw()).toBe("1. one\n2. two");
    await waitFor(() => expect([area().selectionStart, area().selectionEnd]).toEqual([0, 13]));
    fireEvent.click(screen.getByRole("button", { name: "Heading" }));
    expect(raw()).toBe("## one\n## two");
  });

  it("adds a link only for an http, https or mailto address", async () => {
    render(<Harness initial="see docs" />);
    select(4, 8);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    const address = await screen.findByLabelText("Web address");
    fireEvent.change(address, { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    expect(await screen.findByText(/Enter an address that starts with/)).toBeTruthy();
    expect(raw()).toBe("see docs");
    fireEvent.change(address, { target: { value: "https://example.com/a" } });
    fireEvent.click(screen.getByRole("button", { name: "Add link" }));
    await waitFor(() => expect(raw()).toBe("see [docs](https://example.com/a)"));
  });

  it("previews the formatted result and says the toggle is pressed", () => {
    render(<Harness initial={"**Hi**\n\n- a\n- b"} />);
    const toggle = screen.getByRole("button", { name: "Preview" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const preview = screen.getByTestId("rich-preview");
    expect(preview.querySelector("strong")?.textContent).toBe("Hi");
    expect(preview.querySelectorAll("li")).toHaveLength(2);
    expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
  });

  it("shows read-only text formatted without a toolbar", () => {
    render(
      <RichTextEditor label="Description" value="**bold**" onChange={() => undefined} disabled />,
    );
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.getByTestId("rich-readonly").querySelector("strong")).toBeTruthy();
  });
});

describe("RichText", () => {
  it("shows HTML-looking text as text, never as elements", () => {
    const { container } = render(<RichText value={"<img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it("opens links safely and leaves bad schemes as text", () => {
    const { container } = render(
      <RichText value="[ok](https://example.com) [bad](javascript:alert(1)) [mail](mailto:a@b.example)" />,
    );
    const links = container.querySelectorAll("a");
    expect(links).toHaveLength(2);
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(container.textContent).toContain("[bad](javascript:alert(1))");
  });

  it("renders headings, ordered and bulleted lists", () => {
    const { container } = render(<RichText value={"## Title\n1. a\n2. b\n\n- c"} />);
    expect(container.querySelector("h4")?.textContent).toBe("Title");
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelectorAll("ul li")).toHaveLength(1);
  });
});
