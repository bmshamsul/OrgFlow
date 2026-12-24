// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Tabs } from "./components/Tabs";

const css = (name: string) => readFileSync(`${__dirname}/styles/${name}`, "utf8");

describe("focus on tab panels", () => {
  it("the panel is focusable and carries the tabpanel class", () => {
    render(
      <Tabs
        label="Sections"
        active="a"
        onChange={() => {}}
        tabs={[{ key: "a", label: "One", panel: <p>Body</p> }]}
      />,
    );
    const panel = screen.getByRole("tabpanel");
    expect(panel.getAttribute("tabindex")).toBe("0");
    expect(panel.classList.contains("tabpanel")).toBe(true);
  });

  it("shows the focus ring token on :focus-visible and none on mouse focus", () => {
    const rules = css("extra.css");
    const visible = rules.match(/\.tabpanel:focus-visible\s*\{([^}]*)\}/);
    expect(visible?.[1]).toContain("var(--focus-ring)");
    expect(rules).toMatch(/\.tabpanel:focus:not\(:focus-visible\)\s*\{[^}]*outline:\s*none/);
    expect(rules).not.toMatch(/\.tabpanel:focus-visible\s*\{[^}]*box-shadow:\s*none/);
  });

  it("phone widths raise tabs, checkbox rows and chip-remove to 44px", () => {
    const rules = css("app.css");
    const phone = rules.slice(
      rules.indexOf("@media (max-width: 640px)", rules.indexOf("Phones: controls")),
    );
    expect(phone).toMatch(/\.tab,\s*\.checkbox\s*\{\s*min-height:\s*44px/);
    expect(phone).toMatch(/\.chip-remove::after/);
  });
});
