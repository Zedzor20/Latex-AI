/**
 * Exercises the REAL shipped helpers (extracted from ChatView.tsx) against the
 * real react-markdown pipeline, plus the reasoning-capability pattern from the
 * built shared module.
 *
 * Run: node .freebuff/chat-fixes-check.mjs   (after: npx tsc -p tsconfig.main.json)
 */
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { thinkingCapability, resolveThinkingEnabled } from "../dist/shared/modelCapabilities.js";

const src = fs.readFileSync("src/renderer/src/components/ChatView.tsx", "utf8");

/** Pull one real function out of the source and compile it with its types dropped. */
function shipped(name) {
  const fnStart = src.indexOf(`function ${name}(`);
  if (fnStart < 0) throw new Error(`could not find ${name} in ChatView.tsx`);
  const open = src.indexOf("{", fnStart);
  const close = src.indexOf("\n}", open);
  const parenOpen = src.indexOf("(", fnStart);
  const header = src.slice(fnStart, src.indexOf(")", parenOpen) + 1);
  const params = header.slice(parenOpen - fnStart + 1, header.length - 1).replace(/:\s*[^,)]+/g, "");
  const body = src
    .slice(open, close + 2)
    .replace(/(const|let)\s+([A-Za-z_$][\w$]*)\s*:\s*[^=]+=/g, "$1 $2 =");
  return new Function("defaultUrlTransform", `function ${name}(${params}) ${body}\n return ${name};`)(
    defaultUrlTransform
  );
}

const joinSplitImageDestinations = shipped("joinSplitImageDestinations");
const safeUrlTransform = shipped("safeUrlTransform");

const B64 = "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI1MDAiIGhlaWdodD0iNTAwIj48L3N2Zz4=";
const render = (markdown) =>
  renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      { remarkPlugins: [remarkGfm], urlTransform: safeUrlTransform },
      joinSplitImageDestinations(markdown)
    )
  );

const cases = [
  ["newline before dest", `Done.\n\n![Anime boy]\n(data:image/svg+xml;base64,${B64})\n`],
  ["same line", `Done.\n\n![Anime boy](data:image/svg+xml;base64,${B64})\n`],
  ["safety: data link", `[click](data:text/html,<b>x</b>)\n`],
  ["safety: js link", `[x](javascript:alert(1))\n`],
  ["plain prose", `Line one stays whole.\n\nAnd a second paragraph.\n`]
];

let failures = 0;
for (const [label, markdown] of cases) {
  const html = render(markdown);
  const imgs = (html.match(/<img[^>]*>/g) ?? []).map((t) => t.slice(0, 70));
  const hrefs = (html.match(/href="[^"]*"/g) ?? []).map((t) => t.slice(0, 40));
  const leaked = html.includes("![");
  console.log(`${label}: img=${imgs.length} ${imgs[0] ?? ""}`);
  console.log(`   hrefs=${JSON.stringify(hrefs)} rawMarkdownLeaked=${leaked}`);
  if (label.includes("newline") || label.includes("same line")) {
    if (imgs.length !== 1 || !imgs[0].includes("data:image/svg+xml")) failures++;
  }
  if (label.startsWith("safety") && hrefs.some((h) => h.includes("data:") || h.includes("javascript:"))) {
    console.log("   FAIL: unsafe href survived");
    failures++;
  }
  if (label === "plain prose" && html.includes("img")) failures++;
}
console.log(`markdown failures: ${failures}`);

const id = "ollama/nemotron-3-super-cloud";
console.log("--- reasoning capability ---");
console.log("nemotron-3-super-cloud      ", thinkingCapability("ollama", id));
console.log("with model-list hints       ", thinkingCapability("ollama", id, { capabilities: ["ollama", "cloud", "reasoning"] }));
console.log("resolve (no hints, main)    ", resolveThinkingEnabled(undefined, "ollama", id));
console.log("still excludes non-thinkers ", thinkingCapability("ollama", "ollama/llama3.2:3b").supportsThinking);
console.log(failures === 0 ? "ALL CHECKS PASSED" : "CHECKS FAILED");
process.exit(failures === 0 ? 0 : 1);
