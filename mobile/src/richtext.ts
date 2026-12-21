/**
 * Formatted text for task descriptions: a small Markdown subset kept as plain text.
 *
 * Supported: `**bold**`, `*italic*` / `_italic_`, `## ` and `### ` headings, `- ` bullets, `1. `
 * numbered lines, `[text](address)` links (http, https and mailto only) and blank lines between
 * paragraphs. Anything else is shown as typed. HTML is never produced: the parser returns a small
 * tree and each client builds its own elements from it.
 *
 * This file is kept byte-for-byte identical in web/src and mobile/src (the clients share no UI
 * package); web/src/richtext.test.ts fails when the two copies differ.
 */

export type Inline =
  | { type: "text"; text: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: 2 | 3; children: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] };

/** Longer text than any task description may hold is shown unformatted. */
export const MAX_FORMATTED_LENGTH = 20000;
const MAX_DEPTH = 4;

const SAFE_HREF = /^(?:https?:\/\/[^\s<>"'`\\]+|mailto:[^\s<>"'`\\]+)$/i;

/** True for an address that may become a link: http, https or mailto, nothing else. */
export function isSafeHref(value: string): boolean {
  return SAFE_HREF.test(value.trim());
}

const text = (value: string): Inline => ({ type: "text", text: value });

function push(out: Inline[], node: Inline): void {
  const last = out[out.length - 1];
  if (node.type === "text" && last && last.type === "text") last.text += node.text;
  else out.push(node);
}

const isWord = (ch: string): boolean => /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch: string): boolean => ch === "" || /\s/.test(ch);

export function parseInline(source: string, depth = 0, inLink = false): Inline[] {
  const out: Inline[] = [];
  if (depth > MAX_DEPTH) return source ? [text(source)] : [];
  let i = 0;
  while (i < source.length) {
    const ch = source.charAt(i);
    if (ch === "[" && !inLink) {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(source.slice(i, i + 2200));
      if (m) {
        const label = m[1] ?? "";
        const href = m[2] ?? "";
        if (isSafeHref(href)) {
          push(out, {
            type: "link",
            href,
            children: parseInline(label, depth + 1, true),
          });
        } else {
          push(out, text(m[0]));
        }
        i += m[0].length;
        continue;
      }
    }
    if (ch === "*" && source.charAt(i + 1) === "*") {
      const close = source.indexOf("**", i + 2);
      const inner = close > i + 2 ? source.slice(i + 2, close) : "";
      if (inner && !isSpace(inner.charAt(0)) && !isSpace(inner.charAt(inner.length - 1))) {
        push(out, { type: "bold", children: parseInline(inner, depth + 1, inLink) });
        i = close + 2;
        continue;
      }
    } else if (ch === "*" || (ch === "_" && !isWord(source.charAt(i - 1)))) {
      let close = source.indexOf(ch, i + 1);
      while (close > 0 && ch === "_" && isWord(source.charAt(close + 1))) {
        close = source.indexOf(ch, close + 1);
      }
      const inner = close > i + 1 ? source.slice(i + 1, close) : "";
      const doubled = ch === "*" && source.charAt(close + 1) === "*";
      if (
        inner &&
        !doubled &&
        !isSpace(inner.charAt(0)) &&
        !isSpace(inner.charAt(inner.length - 1))
      ) {
        push(out, { type: "italic", children: parseInline(inner, depth + 1, inLink) });
        i = close + 1;
        continue;
      }
    }
    push(out, text(ch));
    i += 1;
  }
  return out;
}

const HEADING = /^(#{2,3}) +(\S.*)$/;
const BULLET = /^- +(\S.*)$/;
const NUMBERED = /^\d{1,3}\. +(\S.*)$/;

/** Turns the stored text into blocks. Never throws; text it does not understand stays literal. */
export function parseRichText(source: string): Block[] {
  const input = source.replace(/\r\n?/g, "\n");
  if (input.length > MAX_FORMATTED_LENGTH) {
    return input.trim() ? [{ type: "paragraph", children: [text(input)] }] : [];
  }
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: Inline[][] } | null = null;
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ type: "list", ordered: list.ordered, items: list.items });
      list = null;
    }
  };
  for (const raw of input.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        type: "heading",
        level: (heading[1] ?? "").length === 2 ? 2 : 3,
        children: parseInline(heading[2] ?? ""),
      });
    } else if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(parseInline((bullet ?? numbered)?.[1] ?? ""));
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

// --- editing helpers (used by the toolbars) -------------------------------------------------------

export type Edit = { value: string; start: number; end: number };

/** Wraps the selection in a marker (`**`, `*`); a selection already wrapped is unwrapped. */
export function toggleWrap(value: string, start: number, end: number, marker: string): Edit {
  const n = marker.length;
  const selected = value.slice(start, end);
  const nested = marker === "*" && (value[start - 2] === "*" || value[end + 1] === "*");
  if (!nested && value.slice(start - n, start) === marker && value.slice(end, end + n) === marker) {
    return {
      value: value.slice(0, start - n) + selected + value.slice(end + n),
      start: start - n,
      end: end - n,
    };
  }
  if (selected.length >= 2 * n && selected.startsWith(marker) && selected.endsWith(marker)) {
    const inner = selected.slice(n, selected.length - n);
    return {
      value: value.slice(0, start) + inner + value.slice(end),
      start,
      end: start + inner.length,
    };
  }
  const body = selected || "";
  return {
    value: value.slice(0, start) + marker + body + marker + value.slice(end),
    start: start + n,
    end: start + n + body.length,
  };
}

export type LineKind = "h2" | "bullet" | "numbered";

const PREFIX_PATTERN: Record<LineKind, RegExp> = {
  h2: /^#{2,3} +/,
  bullet: /^- +/,
  numbered: /^\d{1,3}\. +/,
};

/** Adds (or, when every selected line has it, removes) a heading, bullet or number prefix. */
export function toggleLinePrefix(value: string, start: number, end: number, kind: LineKind): Edit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const nextBreak = value.indexOf("\n", end);
  const to = nextBreak === -1 ? value.length : nextBreak;
  const lines = value.slice(from, to).split("\n");
  const pattern = PREFIX_PATTERN[kind];
  const all = lines.every((line) => !line.trim() || pattern.test(line));
  let count = 0;
  const changed = lines.map((line) => {
    if (!line.trim()) return line;
    const bare = line
      .replace(PREFIX_PATTERN.h2, "")
      .replace(PREFIX_PATTERN.bullet, "")
      .replace(PREFIX_PATTERN.numbered, "");
    if (all) return bare;
    count += 1;
    return kind === "h2" ? `## ${bare}` : kind === "bullet" ? `- ${bare}` : `${count}. ${bare}`;
  });
  const block = changed.join("\n");
  return {
    value: value.slice(0, from) + block + value.slice(to),
    start: from,
    end: from + block.length,
  };
}

/** Inserts `[label](address)`; the selection becomes the label. Returns null for an unsafe address. */
export function insertLink(
  value: string,
  start: number,
  end: number,
  address: string,
): Edit | null {
  const href = address.trim();
  if (!isSafeHref(href)) return null;
  const label =
    value
      .slice(start, end)
      .replace(/[[\]\n]/g, " ")
      .trim() || href;
  const markup = `[${label}](${href})`;
  return {
    value: value.slice(0, start) + markup + value.slice(end),
    start,
    end: start + markup.length,
  };
}
