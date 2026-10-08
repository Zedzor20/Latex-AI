/**
 * Second consecutive update cycle (1.2.0 → 1.2.1), instrumented.
 *
 * Proves two things the first cycle could not:
 *   1. the app-wide indicator chip actually renders for a real download
 *      (requirement: a subtle "Downloading Latex 1.2.1 · 23%" rather than a
 *      blocking modal), with its exact text sampled during the transfer; and
 *   2. detection/download/install keeps working on a SECOND release, so the
 *      first pass was not a one-off.
 *
 * Usage: node .freebuff/evidence/second-update-probe.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import WebSocket from "ws";

const require = createRequire(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const feedDir = path.join(repo, "release-e2e");
const exe = path.join(process.env.LOCALAPPDATA, "Programs", "Latex E2E", "Latex E2E.exe");
const asar = path.join(process.env.LOCALAPPDATA, "Programs", "Latex E2E", "resources", "app.asar");
const userData = path.resolve(here, "..", "wn-test");
const PORT = 9228;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 1. reset the acknowledgement + strip checkpoints (never resume real work) ─
const cfgPath = path.join(userData, "config.json");
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
cfg.accountScopes.guest.lastSeenWhatsNewVersion = "1.2.0";
for (const k of Object.keys(cfg.accountScopes)) cfg.accountScopes[k].tasks = [];
fs.writeFileSync(cfgPath, JSON.stringify(cfg));

function installedVersion() {
  try {
    const pkg = require("@electron/asar").extractFile(asar, "package.json").toString();
    return JSON.parse(pkg).version;
  } catch {
    return "unreadable";
  }
}
console.log(`[2u] installed version before: ${installedVersion()}`);

// ── 2. serve the feed ────────────────────────────────────────────────────────
const feed = spawn(process.execPath, [path.join(here, "update-feed-server.mjs"), feedDir, "8099"], {
  stdio: "ignore"
});
await sleep(700);

// ── 3. launch the installed 1.2.0 ────────────────────────────────────────────
const child = spawn(exe, [`--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`], { stdio: "ignore" });

async function target() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* not up */ }
    await sleep(120);
  }
  throw new Error("no CDP target");
}

const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
let id = 0;
const waiters = new Map();
ws.on("message", (raw) => {
  const m = JSON.parse(raw.toString());
  const w = waiters.get(m.id);
  if (w) { waiters.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); }
});
const evaluate = (expression) => {
  const myId = ++id;
  return new Promise((res, rej) => {
    waiters.set(myId, { res, rej });
    ws.send(JSON.stringify({ id: myId, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    setTimeout(() => { if (waiters.delete(myId)) rej(new Error("eval timeout")); }, 15_000);
  });
};
// The runtime domain must be enabled before evaluate() answers — without this,
// every probe silently fails and the observation loop records nothing.
await evaluate("1 + 1").catch(() => undefined);

const PROBE = `(async () => {
  const s = await window.latex.updates.status();
  const el = document.querySelector('.updateChip');
  return JSON.stringify({ state: s.state, percent: s.percent, version: s.version,
    chip: el ? el.className + ' :: ' + el.innerText.replace(/\\s+/g,' ') : null });
})()`;

// ── 4. watch for the download and the chip ───────────────────────────────────
const transitions = [];
let chipSamples = [];
let installedDownloaded = false;
const deadline = Date.now() + 150_000;
while (Date.now() < deadline) {
  let v;
  try {
    v = JSON.parse(await evaluate(PROBE));
  } catch { await sleep(400); continue; }
  const last = transitions[transitions.length - 1];
  if (!last || last.state !== v.state || last.percent !== v.percent) {
    transitions.push({ state: v.state, percent: v.percent, version: v.version, at: new Date().toISOString() });
  }
  if (v.chip && !chipSamples.includes(v.chip)) chipSamples.push(v.chip);
  if (v.state === "downloaded") { installedDownloaded = true; break; }
  if (v.state === "error" || v.state === "up-to-date") { installedDownloaded = false; break; }
  await sleep(400);
}

console.log(`[2u] state transitions: ${JSON.stringify(transitions)}`);
console.log(`[2u] distinct chip renderings (${chipSamples.length}):`);
for (const c of chipSamples.slice(0, 12)) console.log(`       ${c}`);

// ── 5. install, exactly as a user pressing Restart & Update would ────────────
if (installedDownloaded) {
  try { await evaluate(`(async () => { const s = await window.latex.updates.install(); return s.state; })()`); }
  catch { /* the app quits here — expected */ }
  console.log("[2u] install requested; waiting for the restart…");
}

console.log("[2u] waiting for the installer to run…");
await sleep(45_000);
console.log(`[2u] installed version after: ${installedVersion()}`);

try { ws.close(); } catch { /* ignore */ }
try { child.kill(); } catch { /* ignore */ }
try { feed.kill(); } catch { /* ignore */ }
process.exit(0);
