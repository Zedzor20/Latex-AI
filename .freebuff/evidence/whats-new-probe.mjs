/**
 * Proves the What's New modal actually renders on the first launch of a new
 * version, by polling the DOM every 120 ms from BEFORE the app starts.
 *
 * A poll is necessary rather than a single check because the dialog is
 * dismissible by design (any click records the acknowledgement), so it may only
 * be on screen briefly. Recording the first and last moment it exists, plus its
 * text, distinguishes "it rendered" from "it never rendered".
 *
 * Usage: node .freebuff/evidence/whats-new-probe.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const exe = path.join(process.env.LOCALAPPDATA, "Programs", "Latex E2E", "Latex E2E.exe");
const userData = path.resolve(here, "..", "wn-test");
const PORT = 9225;

// Reset the acknowledgement so the dialog is due again, and strip checkpoints so
// nothing can auto-resume the user's work.
const cfgPath = path.join(userData, "config.json");
const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
cfg.accountScopes.guest.lastSeenWhatsNewVersion = "1.1.0";
for (const k of Object.keys(cfg.accountScopes)) cfg.accountScopes[k].tasks = [];
fs.writeFileSync(cfgPath, JSON.stringify(cfg));
console.log("[wn] reset lastSeen to 1.1.0");

const child = spawn(exe, [`--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`], {
  stdio: "ignore", detached: false
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page;
    } catch { /* not up yet */ }
    await sleep(120);
  }
  throw new Error("no CDP page target");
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
function evaluate(expression) {
  const myId = ++id;
  return new Promise((res, rej) => {
    waiters.set(myId, { res, rej });
    ws.send(JSON.stringify({ id: myId, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
await new Promise((res, rej) => { ws.send(JSON.stringify({ id: ++id, method: "Runtime.enable" })); setTimeout(res, 150); });

const probe = `(() => { const el = document.querySelector('.whatsNewModal'); const bd = document.querySelector('.modalBackdrop');
  return JSON.stringify({ modal: !!el, backdrop: !!bd, text: el ? el.innerText.replace(/\\s+/g,' ').slice(0, 160) : '' }); })()`;

let firstSeen = null;
let lastSeen = null;
let text = "";
for (let i = 0; i < 200; i += 1) {
  try {
    const r = await evaluate(probe);
    const v = JSON.parse(r.result.value);
    if (v.modal) {
      const at = Date.now();
      if (!firstSeen) firstSeen = at;
      lastSeen = at;
      if (v.text) text = v.text;
    }
  } catch { /* page may be navigating */ }
  await sleep(120);
}

console.log(`[wn] modal appeared: ${firstSeen ? new Date(firstSeen).toISOString() : "NEVER"}`);
console.log(`[wn] modal last seen: ${lastSeen ? new Date(lastSeen).toISOString() : "NEVER"}`);
console.log(`[wn] modal text: ${text || "(none)"}`);
const after = JSON.parse(fs.readFileSync(cfgPath, "utf8")).accountScopes.guest.lastSeenWhatsNewVersion;
console.log(`[wn] acknowledged version in store: ${JSON.stringify(after)}`);
console.log(`[wn] RESULT: ${firstSeen ? "PASS — modal rendered" : "FAIL — modal never rendered"}`);

try { ws.close(); } catch { /* ignore */ }
try { child.kill(); } catch { /* ignore */ }
process.exit(0);
