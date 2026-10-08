/**
 * V8 CPU profile of the Latex MAIN process, covering the ENTIRE launch.
 *
 * Uses --inspect-brk so the process waits for us: profiling starts before any
 * application code runs, which is the only way to include module loading and
 * the synchronous electron-store parse in the measurement.
 *
 * Usage: node .freebuff/evidence/profile-main-cpu.mjs [seconds] [tag]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const seconds = Number(process.argv[2] ?? 20);
const tag = process.argv[3] ?? "main";
/** --dev profiles the unpackaged build against a COPY of the real config. */
const dev = process.argv.includes("--dev");
const exe = dev
  ? path.join(repo, "node_modules", "electron", "dist", "Electron.exe")
  : path.join(repo, "release", "win-unpacked", "Latex.exe");
const extraArgs = dev
  ? [path.join(repo), `--user-data-dir=${path.resolve(here, "..", "storetest")}`]
  : ["--no-splash"];
const PORT = 9231;
const OUT = path.join(here, `cpuprofile-${tag}.json`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      /* inspector not listening yet */
    }
    await sleep(250);
  }
  throw new Error(`inspector endpoint never answered: ${url}`);
}

const child = spawn(exe, [`--inspect-brk=${PORT}`, ...extraArgs], {
  cwd: repo,
  env: { ...process.env, LATEX_STARTUP_TRACE: path.join(here, `trace-cpuprof-${tag}.log`), LATEX_NO_SPLASH: "1" },
  detached: false,
  stdio: "ignore"
});
console.log(`[prof] launched pid ${child.pid}, waiting for inspector on ${PORT}`);

const list = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
const target = list.find((t) => t.webSocketDebuggerUrl);
if (!target) throw new Error("no inspector target");
const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
await new Promise((resolve, reject) => {
  ws.once("open", resolve);
  ws.once("error", reject);
});

let nextId = 1;
const pending = new Map();
const notifications = [];
ws.on("message", (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message} (${msg.method ?? "cdp"})`));
    else resolve(msg.result);
  } else if (msg.method) {
    notifications.push(msg.method);
  }
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout: ${method}`));
      }
    }, 60_000);
  });
}

// Profiling is armed BEFORE the app runs a single line of its own code.
await send("Profiler.enable");
await send("Profiler.setSamplingInterval", { interval: 200 });
await send("Profiler.start");
console.log("[prof] profiler started; releasing the app");
await send("Runtime.runIfWaitingForDebugger");

const t0 = Date.now();
await sleep(seconds * 1000);
const { profile } = await send("Profiler.stop");
console.log(`[prof] captured ${profile.nodes.length} nodes, ${profile.samples?.length ?? 0} samples`);

fs.writeFileSync(OUT, JSON.stringify(profile));
console.log(`[prof] raw profile -> ${OUT}`);

// ── attribution: self time per function ──────────────────────────────────────
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const self = new Map();
const dt = profile.timeDeltas ?? [];
const samples = profile.samples ?? [];
for (let i = 0; i < samples.length; i += 1) {
  const node = byId.get(samples[i]);
  if (!node) continue;
  const d = dt[i] ?? 0;
  const key = `${node.callFrame.functionName || "(anonymous)"} @ ${(node.callFrame.url || "").replace(/^file:\/\/\//, "").split(/[\\/]/).slice(-2).join("/")}:${node.callFrame.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + d);
}
const total = [...self.values()].reduce((a, b) => a + b, 0) / 1e6;
console.log(`\n[prof] total profiled CPU: ${total.toFixed(2)}s\n`);
console.log("[prof] top self-time functions (ms | %):");
for (const [key, us] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 35)) {
  console.log(`  ${(us / 1000).toFixed(1).padStart(8)} ms  ${((us / (total * 1e6)) * 100).toFixed(1).padStart(5)}%  ${key}`);
}

// ── attribution: self time by URL (which module is expensive) ────────────────
const byUrl = new Map();
for (const [key, us] of self.entries()) {
  const url = key.split(" @ ")[1]?.split(":").slice(0, -1).join(":") ?? "?";
  byUrl.set(url, (byUrl.get(url) ?? 0) + us);
}
console.log("\n[prof] top self-time by module:");
for (const [url, us] of [...byUrl.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
  console.log(`  ${(us / 1000).toFixed(1).padStart(8)} ms  ${((us / (total * 1e6)) * 100).toFixed(1).padStart(5)}%  ${url}`);
}

try { ws.close(); } catch { /* ignore */ }
try { child.kill(); } catch { /* ignore */ }
process.exit(0);
