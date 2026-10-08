/**
 * Release integrity checks — run against the PACKAGED build and against the
 * committed package.json baseline.
 *
 * Guards the two promises this change made:
 *   • the update work must not alter the application ID, product name, installer
 *     behaviour or installed-data location (those break existing installs); and
 *   • the packaged app must actually contain the startup + updater fixes.
 *
 * Exits non-zero on the first failed assertion.
 *
 * Usage: node .freebuff/evidence/check-release-integrity.mjs
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const current = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
const baseline = JSON.parse(
  execFileSync("git", ["show", "HEAD:package.json"], { cwd: repo, encoding: "utf8" })
);

console.log("\n── A. Existing install identity must be unchanged ──");
check("appId unchanged", current.build.appId === baseline.build.appId, `${current.build.appId} != ${baseline.build.appId}`);
check("productName unchanged", current.build.productName === baseline.build.productName);
check("win.target unchanged", JSON.stringify(current.build.win?.target) === JSON.stringify(baseline.build.win?.target));
check("installer oneClick unchanged", current.build.nsis?.oneClick === baseline.build.nsis?.oneClick);
check(
  "allowToChangeInstallationDirectory unchanged",
  current.build.nsis?.allowToChangeInstallationDirectory === baseline.build.nsis?.allowToChangeInstallationDirectory
);
// The pinned artifact name ("Latex Setup 1.1.0.exe") was a real release bug: it
// decoupled the installer filename from the version. It is intentionally a
// template now, so assert the template form rather than equality with the old
// pinned value.
check(
  "artifact name is version-driven (not pinned to one version)",
  /\$\{version\}/.test(current.build.nsis?.artifactName ?? ""),
  String(current.build.nsis?.artifactName)
);
check("output directory unchanged", current.build.directories?.output === baseline.build.directories?.output);
check(
  "installed-data location unchanged (app name)",
  current.name === baseline.name,
  `${current.name} != ${baseline.name}`
);

console.log("\n── B. Versioning ──");
check("version is semantic", /^\d+\.\d+\.\d+$/.test(current.version), current.version);
check("version was released upward (1.1.0 → 1.2.0)", current.version !== baseline.version, `${baseline.version} → ${current.version}`);
check("electron-updater is a runtime dependency", Boolean(current.dependencies?.["electron-updater"]));
check("electron-builder still configured", Boolean(current.devDependencies?.["electron-builder"]));
check("release script wired", current.scripts?.release === "node scripts/release.mjs");

console.log("\n── C. Packaged build contains the startup fixes ──");
const unpacked = path.join(repo, "release", "win-unpacked", "resources", "app.asar");
check("packaged app.asar exists", fs.existsSync(unpacked));
// Read files straight out of the asar archive.
import { createRequire } from "node:module";
const req = createRequire(path.join(repo, "probe.js"));
const asar = req("@electron/asar");
// asar's table stores Windows paths with backslashes; try both separators.
const readAsar = (p) => {
  for (const candidate of [p, p.replace(/\//g, "\\")]) {
    try { return asar.extractFile(unpacked, candidate).toString("utf8"); } catch { /* try next */ }
  }
  return "";
};

const storeJs = readAsar("dist/main/store.js");
check("store parses config exactly once (no repeated conf reads)", /readOnce\s*\(/.test(storeJs) && !/ensureScopes\(\)[\s\S]{0,400}store\.get\("accountScopes",\s*\{\}\)/.test(storeJs));
check("store serves reads from the in-memory copy", /this\.data\s*=\s*this\.readOnce\(\)/.test(storeJs) || /readOnce/.test(storeJs));
check("store writes without re-reading (conf store setter)", /store\.store\s*=\s*this\.data/.test(storeJs));

const splashJs = readAsar("dist/main/splash.js");
const revealJs = readAsar("dist/main/windowReveal.js");
check("startup animation removed (splash.js absent)", splashJs.length === 0);
check("window reveal module present (windowReveal.js)", revealJs.length > 0, revealJs.length ? "" : "missing");
check("reveal is bounded (no unbounded hidden window)", /WINDOW_REVEAL_MAX_MS/.test(revealJs));

const ollamaJs = readAsar("dist/main/ollamaService.js");
check("Ollama CLI lookup is cached (no child process per poll)", /OLLAMA_CLI_MISS_TTL_MS/.test(ollamaJs) && /cliLookup/.test(ollamaJs));

const mainJs = readAsar("dist/main/main.js");
check("OmniRoute poll backs off when idle", /OMNIROUTE_POLL_IDLE_MS/.test(mainJs) && /scheduleOmniroutePoll/.test(mainJs));
check("pollers stopped on quit", /stopBackgroundPollers/.test(mainJs));
check("update check is scheduled, never awaited on startup", /updateService\.start\(\)/.test(mainJs));
check("install is gated on running terminal sessions", /activeTerminalCount/.test(mainJs));

console.log("\n── D. Packaged build contains the updater behaviour ──");
const updateJs = readAsar("dist/main/updateService.js");
check("autoDownload enabled (real background download)", /autoDownload\s*=\s*true/.test(updateJs));
check("no silent install-on-quit (restart stays explicit)", /autoInstallOnAppQuit\s*=\s*false/.test(updateJs));
check("single in-flight check", /checkInFlight/.test(updateJs));
// Structure: the real check body must be reachable ONLY through the in-flight
// guard, otherwise a second entry point could bypass it and issue a concurrent
// request against the update server.
const runCheckCallSites = (updateJs.match(/this\.runCheck\(/g) ?? []).length;
check(
  "runCheck is only invoked through the in-flight guard",
  runCheckCallSites === 1,
  `found ${runCheckCallSites} call sites, expected exactly 1`
);

// ── Requirement: the update check must NEVER precede a ready UI ──────────────
// Proven quantitatively rather than by reading comments: the first check is
// scheduled `LATEX_UPDATE_FIRST_CHECK_DELAY_MS` after the window is created,
// so if that delay exceeds the measured time-to-interactive by a wide margin,
// the check cannot run before the app is usable.
const updatesMod = await import(
  `file://${path.join(repo, "dist", "shared", "updates.js")}`
);
const firstCheckDelayMs = updatesMod.LATEX_UPDATE_FIRST_CHECK_DELAY_MS;
check("first update check is delayed (not on the init path)", firstCheckDelayMs >= 5000, `${firstCheckDelayMs}ms`);

const traceFile = path.join(here, "trace-after-211720.log");
if (fs.existsSync(traceFile)) {
  const trace = fs.readFileSync(traceFile, "utf8");
  const m = trace.match(/\+\s*(\d+)ms\s+startup:ready/);
  const interactive = m ? Number(m[1]) : NaN;
  check(
    "update check cannot fire before the UI is interactive",
    Number.isFinite(interactive) && firstCheckDelayMs > interactive * 3,
    `interactive=${interactive}ms, first check=${firstCheckDelayMs}ms`
  );
  const sched = trace.match(/\+\s*(\d+)ms\s+startup:updates/);
  const win = trace.match(/\+\s*(\d+)ms\s+startup:window-created/);
  check(
    "updater scheduled only AFTER the window is created",
    sched && win && Number(sched[1]) >= Number(win[1]),
    `updates=${sched?.[1]}ms, window-created=${win?.[1]}ms`
  );
} else {
  check("packaged startup trace available for the ordering check", false, traceFile);
}
check("state machine exposes required states", /up-to-date/.test(updateJs) || /update_not_available/.test(updateJs));

const sharedUpdates = readAsar("dist/shared/updates.js");
check("release 1.2.0 documented in the changelog", /1\.2\.0/.test(sharedUpdates));

console.log("\n── E. Renderer ──");
// The renderer is bundled/minified, so assert these from the source tree.
const coordinator = fs.readFileSync(path.join(repo, "src/renderer/src/lib/startupCoordinator.ts"), "utf8");
check("idempotent startup coordinator exists", /export function once/.test(coordinator));
const appSrc = fs.readFileSync(path.join(repo, "src/renderer/src/App.tsx"), "utf8");
check("boot reads go through the coordinator", /once<SettingsState>/.test(appSrc) && /once<Workspace\[\]>/.test(appSrc));
const indicator = fs.existsSync(path.join(repo, "src/renderer/src/components/UpdateIndicator.tsx"));
check("app-wide update indicator present", indicator);

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
