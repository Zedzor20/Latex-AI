/**
 * Attribute hot self-time back to the APPLICATION code that caused it.
 *
 * A flat self-time list says "readFileSync is hot" but not why. This walks up
 * the call tree from each expensive node and prints the nearest frames that
 * belong to Latex's own code (dist/main/*.js), which is what has to change.
 *
 * Usage: node .freebuff/evidence/analyze-profile.mjs <profile.json> [minMs]
 */
import fs from "node:fs";

const file = process.argv[2];
const minMs = Number(process.argv[3] ?? 15);
const profile = JSON.parse(fs.readFileSync(file, "utf8"));

const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parentOf = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parentOf.set(c, n.id);

const self = new Map();
const dt = profile.timeDeltas ?? [];
const samples = profile.samples ?? [];
for (let i = 0; i < samples.length; i += 1) {
  const id = samples[i];
  self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0));
}

const appFrame = (f) => /main[\\/](main|store|splash|updateService|agent|taskManager|startupTrace)\.js/.test(f.url || "");
const label = (f) => `${f.functionName || "(anon)"} @ ${(f.url || "").replace(/^file:\/\/\//, "")}:${f.lineNumber + 1}`;

/** Walk up until we find Latex's own code; return that chain. */
function appChain(id) {
  const chain = [];
  let cur = id;
  let guard = 0;
  while (cur !== undefined && guard++ < 200) {
    const n = byId.get(cur);
    if (!n) break;
    if (appFrame(n.callFrame)) chain.push(label(n.callFrame));
    cur = parentOf.get(cur);
  }
  return chain;
}

const rows = [...self.entries()]
  .map(([id, us]) => ({ id, us, node: byId.get(id) }))
  .filter((r) => r.node && r.us / 1000 >= minMs)
  .sort((a, b) => b.us - a.us);

const total = [...self.values()].reduce((a, b) => a + b, 0);
console.log(`total ${(total / 1e6).toFixed(2)}s — showing nodes >= ${minMs}ms self time\n`);

// Aggregate the nearest app frame per hot node, so repeats collapse.
const byApp = new Map();
for (const r of rows) {
  const chain = appChain(r.id);
  const key = chain[0] ?? "(no Latex frame — framework/node)";
  byApp.set(key, (byApp.get(key) ?? 0) + r.us);
}
console.log("── self time attributed to the nearest Latex frame ──");
for (const [key, us] of [...byApp.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${(us / 1000).toFixed(1).padStart(8)} ms  (${((us / total) * 100).toFixed(1)}%)  ${key}`);
}

console.log("\n── hot nodes with their Latex call path ──");
for (const r of rows.slice(0, 18)) {
  const chain = appChain(r.id);
  console.log(`\n  ${(r.us / 1000).toFixed(1)}ms  ${label(r.node.callFrame)}`);
  for (const step of chain.slice(0, 8)) console.log(`      ← ${step}`);
  if (!chain.length) console.log("      ← (no Latex frame in stack)");
}
