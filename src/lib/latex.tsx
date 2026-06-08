"use client";

import { useMemo } from "react";
import katex from "katex";

type Props = {
  text: string;
  className?: string;
};

function renderToString(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex, {
    displayMode,
    throwOnError: false,
    errorColor: "#f87171",
  });
}

type Part =
  | { type: "text"; content: string }
  | { type: "math"; latex: string; display: boolean };

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMarkdown(text: string): string {
  const lines = escapeHtml(text).split("\n");
  const processed: string[] = [];
  let inTable = false;
  let tableRows: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      if (!inTable) {
        inTable = true;
        tableRows = [];
      }
      tableRows.push(line);
    } else {
      if (inTable && tableRows.length > 0) {
        processed.push(renderTable(tableRows));
        tableRows = [];
      }
      inTable = false;
      processed.push(line);
    }
  }
  if (inTable && tableRows.length > 0) {
    processed.push(renderTable(tableRows));
  }

  return processed
    .join("\n")
    // Horizontal rule — must come before the \n → <br> pass
    .replace(/^---+$/gm, "<hr class=\"my-3 border-slate-700\">")
    .replace(/`([^`]+)`/g, "<code class=\"bg-slate-700 rounded px-1 py-0.5 text-xs font-mono\">$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>")
    .replace(/_([^_]+)_/g, "<em>$1</em>")
    .replace(/^### (.+)$/gm, "<h3 class=\"text-sm font-semibold mt-4 mb-1 text-slate-200\">$1</h3>")
    .replace(/^## (.+)$/gm, "<h2 class=\"text-base font-semibold mt-4 mb-1 text-slate-100\">$1</h2>")
    .replace(/^# (.+)$/gm, "<h1 class=\"text-lg font-bold mt-4 mb-2 text-slate-100\">$1</h1>")
    // Collapse 2+ consecutive newlines to a single paragraph break
    .replace(/\n{2,}/g, "<br>")
    .replace(/\n/g, "<br>");
}

function renderTable(rows: string[]): string {
  const headers = rows[0]
    ?.split("|")
    .filter((c) => c.trim())
    .map((c) => `<th class="border border-slate-600 px-3 py-1 text-left bg-slate-800">${c.trim()}</th>`)
    .join("");
  const bodyRows = rows
    .slice(2)
    .map((row) => {
      const cells = row
        .split("|")
        .filter((c) => c.trim())
        .map((c) => `<td class="border border-slate-600 px-3 py-1">${c.trim()}</td>`)
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");
  return `<table class="border-collapse my-3 text-sm w-full"><thead><tr>${headers}</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

function parseLatexParts(raw: string): Part[] {
  const parts: Part[] = [];
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    const before = raw.slice(lastIndex, match.index);
    if (before) parts.push({ type: "text", content: before });

    const isDisplay = !!match[1];
    const isBracket = !!match[4];
    const isParen = !!match[3];
    const latex = isDisplay ? match[1]! : isBracket ? match[4]! : isParen ? match[3]! : match[2]!;
    const display = isDisplay || isBracket;
    parts.push({ type: "math", latex, display });
    lastIndex = match.index + match[0].length;
  }

  const tail = raw.slice(lastIndex);
  if (tail) parts.push({ type: "text", content: tail });

  return parts;
}

export default function LatexText({ text, className }: Props) {
  const html = useMemo(() => {
    const parts = parseLatexParts(text);
    return parts
      .map((part, idx) => {
        if (part.type === "text") {
          // Trim newlines that border a display math block — they add redundant
          // vertical space since the block itself provides visual separation.
          let content = part.content;
          const prevIsMath = idx > 0 && parts[idx - 1]?.type === "math" && (parts[idx - 1] as { display?: boolean }).display;
          const nextIsMath = idx < parts.length - 1 && parts[idx + 1]?.type === "math" && (parts[idx + 1] as { display?: boolean }).display;
          if (prevIsMath) content = content.replace(/^\n+/, "");
          if (nextIsMath) content = content.replace(/\n+$/, "");
          return renderMarkdown(content);
        }
        const rendered = renderToString(part.latex, part.display);
        if (part.display) {
          return `<div class="katex-display-block my-2 overflow-x-auto overflow-y-hidden max-w-full text-center" style="scrollbar-width: thin;">${rendered}</div>`;
        }
        return `<span class="katex-inline" style="word-break: break-word;">${rendered}</span>`;
      })
      .join("");
  }, [text]);

  return (
    <span
      className={`${className ?? ""} block max-w-full`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
