/**
 * Measures Latex's startup against a COPY of the real 6 MB config, in an
 * isolated user-data directory, so the result is real without touching the
 * user's own data.
 *
 * Usage: node .freebuff/evidence/measure-store.mjs [tag]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const tag = process.argv[2] ?? "after";
const userData = path.resolve(here, "..", "storetest");
const trace = path.join(here, `trace-store-${tag}.log`);

if (!fs.existsSync(path.join(userData, "config.json"))) {
  throw new Error(`no config copy at ${userData}/config.json`);
}
fs.rmSync(trace, { force: true });

const electron = path.join(repo, "node_modules", "electron", "dist", "Electron.exe");
const child = spawn(electron, [repo, `--user-data-dir=${userData}`], {
  cwd: repo,
  env: { ...process.env, LATEX_STARTUP_TRACE: trace, LATEX_NO_SPLASH: "1" },
  stdio: "ignore",
  detached: false
});
console.log(`[store] launched pid ${child.pid} with userData=${userData}`);

await new Promise((r) => setTimeout(r, 22_000));
try { child.kill(); } catch { /* ignore */ }
await new Promise((r) => setTimeout(r, 500));

if (!fs.existsSync(trace)) throw new Error("no trace written");
const lines = fs.readFileSync(trace, "utf8").split("\n");
console.log("\n=== startup timeline (copy of the real 6 MB config) ===");
for (const line of lines) {
  if (/timeline|renderer ready|readFileSync/.test(line)) continue;
  if (line.trim()) console.log(line);
}
const ready = lines.find((l) => l.includes("startup:ready"));
const store = lines.find((l) => l.includes("startup:store"));
console.log(`\n[store] ${store?.trim() ?? "no startup:store mark"}`);
console.log(`[store] ${ready?.trim() ?? "NO startup:ready — renderer never became interactive"}`);
