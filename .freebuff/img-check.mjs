import { fromMarkdown } from "mdast-util-from-markdown";
import { defaultUrlTransform } from "react-markdown";

const B64 =
  "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI1MDAiIGhlaWdodD0iNTAwIj48L3N2Zz4=";
const one = `Done.\n\n![Anime boy](data:image/svg+xml;base64,${B64})\n`;
const two = `Done.\n\n![Anime boy]\n(data:image/svg+xml;base64,${B64})\n`;
const three = `![Anime boy](data:image/svg+xml;base64,${B64})`;

const show = (label, md) => {
  const tree = fromMarkdown(md);
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.type === "image") return n;
      const found = walk(n.children ?? []);
      if (found) return found;
    }
    return null;
  };
  const img = walk(tree.children);
  console.log(`${label} top-level=${JSON.stringify(tree.children.map((n) => n.type))}`);
  console.log(`   image node: ${img ? img.url.slice(0, 44) + "…" : "NONE"}`);
};

show("single-line:", one);
show("newline    :", two);
show("bare       :", three);
console.log(
  "urlTransform data uri ->",
  defaultUrlTransform(`data:image/svg+xml;base64,${B64}`).slice(0, 30) || "(EMPTY)"
);
