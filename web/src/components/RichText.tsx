/** Shows formatted task text. Builds React elements from the parsed tree; user text is never
 * inserted as HTML, and only http, https and mailto addresses become links. */
import type { ReactNode } from "react";

import { isSafeHref, parseRichText, type Inline } from "../richtext";

function inline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "bold":
        return <strong key={index}>{inline(node.children)}</strong>;
      case "italic":
        return <em key={index}>{inline(node.children)}</em>;
      case "link":
        return isSafeHref(node.href) ? (
          <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">
            {inline(node.children)}
          </a>
        ) : (
          <span key={index}>{inline(node.children)}</span>
        );
      default:
        return node.text;
    }
  });
}

export function RichText({ value, testId }: { value: string; testId?: string }) {
  const blocks = parseRichText(value);
  if (!blocks.length) return null;
  return (
    <div className="rich-text" data-testid={testId}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return block.level === 2 ? (
            <h4 key={index}>{inline(block.children)}</h4>
          ) : (
            <h5 key={index}>{inline(block.children)}</h5>
          );
        }
        if (block.type === "list") {
          const items = block.items.map((item, i) => <li key={i}>{inline(item)}</li>);
          return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
        }
        return <p key={index}>{inline(block.children)}</p>;
      })}
    </div>
  );
}
