import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  insertLink,
  isSafeHref,
  parseInline,
  parseRichText,
  toggleLinePrefix,
  toggleWrap,
} from "./richtext";

const flat = (nodes: ReturnType<typeof parseInline>): string =>
  nodes
    .map((n) => (n.type === "text" ? n.text : `<${n.type}>${flat(n.children)}</${n.type}>`))
    .join("");

describe("parseRichText", () => {
  it("reads each construct", () => {
    expect(flat(parseInline("a **b** c *d* e _f_ g"))).toBe(
      "a <bold>b</bold> c <italic>d</italic> e <italic>f</italic> g",
    );
    expect(parseRichText("## Big\n### Small")).toEqual([
      { type: "heading", level: 2, children: [{ type: "text", text: "Big" }] },
      { type: "heading", level: 3, children: [{ type: "text", text: "Small" }] },
    ]);
    const lists = parseRichText("- a\n- b\n\n1. one\n2. two");
    expect(lists.map((b) => b.type === "list" && [b.ordered, b.items.length])).toEqual([
      [false, 2],
      [true, 2],
    ]);
    expect(parseRichText("one\n\ntwo")).toHaveLength(2);
  });

  it("nests bold inside list items and links", () => {
    const [list] = parseRichText("- **now** and [site](https://example.com/a)");
    expect(list?.type).toBe("list");
    if (list?.type !== "list") return;
    expect(flat(list.items[0] ?? [])).toBe("<bold>now</bold> and <link>site</link>");
  });

  it("only http, https and mailto become links", () => {
    expect(isSafeHref("https://a.example/x?y=1")).toBe(true);
    expect(isSafeHref("mailto:a@b.example")).toBe(true);
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,x",
      "/relative",
      "ftp://x",
      "//x.example",
    ]) {
      expect(isSafeHref(bad)).toBe(false);
      expect(flat(parseInline(`[x](${bad})`))).toBe(`[x](${bad})`);
    }
  });

  it("keeps HTML-looking text as literal text", () => {
    const [block] = parseRichText("<img src=x onerror=alert(1)> <b>hi</b>");
    expect(block).toEqual({
      type: "paragraph",
      children: [{ type: "text", text: "<img src=x onerror=alert(1)> <b>hi</b>" }],
    });
  });

  it("leaves unclosed or spaced markers literal", () => {
    expect(flat(parseInline("**open"))).toBe("**open");
    expect(flat(parseInline("2 * 3 * 4"))).toBe("2 * 3 * 4");
    expect(flat(parseInline("snake_case_name"))).toBe("snake_case_name");
    expect(parseRichText("#nospace")).toHaveLength(1);
  });

  it("keeps plain descriptions as they are", () => {
    const [block] = parseRichText("Call the vendor.\nThen send the file.");
    expect(flat(block?.type === "paragraph" ? block.children : [])).toBe(
      "Call the vendor.\nThen send the file.",
    );
  });

  it("copes with very long and deeply nested input", () => {
    const long = "word ".repeat(30000);
    expect(parseRichText(long)).toHaveLength(1);
    const started = Date.now();
    parseRichText("*".repeat(5000) + "a" + "_".repeat(5000));
    parseRichText("[".repeat(3000) + "](" + "x".repeat(3000));
    parseRichText("**a*".repeat(3000));
    expect(Date.now() - started).toBeLessThan(3000);
    expect(parseRichText("*_**_*".repeat(20) + "x").length).toBe(1);
  });
});

describe("editing helpers", () => {
  it("wraps and unwraps a selection", () => {
    const wrapped = toggleWrap("say hello now", 4, 9, "**");
    expect(wrapped.value).toBe("say **hello** now");
    expect(wrapped.value.slice(wrapped.start, wrapped.end)).toBe("hello");
    expect(toggleWrap(wrapped.value, wrapped.start, wrapped.end, "**").value).toBe("say hello now");
  });
  it("adds and removes line prefixes", () => {
    const text = "a\nb";
    const on = toggleLinePrefix(text, 0, 3, "numbered");
    expect(on.value).toBe("1. a\n2. b");
    expect(toggleLinePrefix(on.value, on.start, on.end, "numbered").value).toBe(text);
    expect(toggleLinePrefix("x", 0, 1, "bullet").value).toBe("- x");
    expect(toggleLinePrefix("- x", 0, 3, "h2").value).toBe("## x");
  });
  it("inserts only safe links", () => {
    expect(insertLink("see docs", 4, 8, "https://e.example")?.value).toBe(
      "see [docs](https://e.example)",
    );
    expect(insertLink("x", 0, 1, "javascript:alert(1)")).toBeNull();
  });
});

describe("the two copies", () => {
  it("web and mobile hold the same parser", () => {
    const web = readFileSync(resolve(process.cwd(), "src/richtext.ts"), "utf8");
    const mobile = readFileSync(resolve(process.cwd(), "../mobile/src/richtext.ts"), "utf8");
    expect(mobile).toBe(web);
  });
});
