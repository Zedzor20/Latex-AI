/**
 * End-to-end test of Settings → Start OmniRoute against the REAL `omniroute`.
 *
 * Covers the requirements that cannot be unit-tested:
 *   Test 1  offline → real visible CMD window runs `omniroute` → server detected
 *   Test 2  already running externally → adopted, no second instance, never killed
 *   Test 3  repeated Start clicks → exactly one CMD window
 *   Test 4  authentication reported separately from "server is offline"
 *
 * A visible window is verified the way Windows reports it: a cmd.exe process
 * with a non-zero MainWindowHandle. Only this test's own windows are closed.
 */
import { _electron as electron } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Visible CMD windows, with the command line each one is really running. */
function visibleCmdWindows() {
  const script = [
    "$visible = @(Get-Process cmd -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id });",
    "if ($visible.Count -gt 0) { @(Get-CimInstance Win32_Process -Filter \"Name='cmd.exe'\" | Where-Object { $visible -contains $_.ProcessId } | Select-Object ProcessId,CommandLine) | ConvertTo-Json -Compress }"
  ].join(" ");
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", timeout: 20000 }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return (Array.isArray(parsed) ? parsed : [parsed]).map((e) => ({
      pid: Number(e.ProcessId),
      commandLine: String(e.CommandLine ?? "")
    }));
  } catch {
    return [];
  }
}

/** Start OmniRoute the way a user would: a real CMD window, outside Latex. */
function startExternalOmniRoute() {
  spawn("cmd.exe", ["/d", "/c", "start", "", "cmd.exe", "/d", "/k", "omniroute"], {
    windowsHide: false,
    detached: true,
    stdio: "ignore"
  });
}

function portListening() {
  try {
    return /:20128\b/.test(execFileSync("powershell", ["-NoProfile", "-Command", "(netstat -ano | Select-String ':20128') -join \"`n\""], { encoding: "utf8", timeout: 20000 }));
  } catch {
    return false;
  }
}

function killTree(pid) {
  try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", timeout: 20000 }); } catch { /* ignore */ }
}

const app = await electron.launch({
  executablePath: join("release", "win-unpacked", "Latex.exe"),
  args: [],
  timeout: 120_000
});

const openedByTest = [];
try {
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(() => Boolean(window.latex?.omniroute?.start), null, { timeout: 60_000 });
  await page.waitForTimeout(2500);

  const before = visibleCmdWindows();
  console.log("\n── Baseline ──────────────────────────────────────────────");
  console.log(`  visible CMD windows before: ${JSON.stringify(before)}`);
  console.log(`  something already on :20128: ${portListening()}`);
  check("OmniRoute is not already running before the test", !portListening(), "port 20128 was busy");

  // Settings → AI, where the Start button lives.
  await page.click(".userPill");
  await page.waitForTimeout(600);
  const navigated = await page.evaluate(() => {
    const item = Array.from(document.querySelectorAll(".settingsNavItem")).find((n) => /^ai\b|^ai /i.test((n.innerText ?? "").trim()));
    if (!item) return false;
    item.click();
    return true;
  });
  if (!navigated) throw new Error("AI settings tab not found");
  await page.waitForTimeout(900);

  // ── Test 3: five fast Start clicks ──────────────────────────────────────
  console.log("\n── Test 3: repeated Start clicks ─────────────────────────");
  const clicked = await page.evaluate(() => {
    const card = Array.from(document.querySelectorAll(".providerCard")).find((c) => /OmniRoute/.test(c.innerText ?? ""));
    const button = card && Array.from(card.querySelectorAll("button")).find((b) => /start omniroute/i.test(b.innerText ?? ""));
    if (!button) return { error: "Start OmniRoute button not found" };
    for (let i = 0; i < 5; i += 1) button.click();
    return { label: button.innerText.trim(), disabledAfter: button.disabled };
  });
  check("the Start OmniRoute button exists in Settings", !clicked.error, clicked.error ?? "");
  console.log(`  button after 5 clicks: ${JSON.stringify(clicked)}`);
  // A second, harder race: five concurrent IPC starts.
  const concurrent = await page.evaluate(async () => {
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => window.latex.omniroute.start()));
    return results.map((r) => Boolean(r?.ok));
  });
  console.log(`  five concurrent omniroute.start() calls → ok flags: ${JSON.stringify(concurrent)}`);

  // ── Test 1: a real visible CMD window running omniroute ─────────────────
  console.log("\n── Test 1: real visible CMD window ───────────────────────");
  let ours = null;
  const windowDeadline = Date.now() + 20_000;
  while (Date.now() < windowDeadline && !ours) {
    await wait(700);
    const fresh = visibleCmdWindows().filter((w) => !before.some((b) => b.pid === w.pid));
    if (fresh.length > 0) ours = fresh;
  }
  console.log(`  new visible CMD windows: ${JSON.stringify(ours)}`);
  check("a real, visible Windows CMD window opened", Array.isArray(ours) && ours.length >= 1, JSON.stringify(ours));
  check("exactly one CMD window was opened despite 10 start requests", Array.isArray(ours) && ours.length === 1, JSON.stringify(ours));
  check("that window is really running omniroute", /omniroute/i.test(ours?.[0]?.commandLine ?? ""), ours?.[0]?.commandLine ?? "");
  if (ours) openedByTest.push(...ours.map((w) => w.pid));

  let status = await page.evaluate(() => window.latex.omniroute.refresh());
  const readyDeadline = Date.now() + 90_000;
  while (Date.now() < readyDeadline && !status?.running) {
    await wait(2500);
    status = await page.evaluate(() => window.latex.omniroute.refresh());
  }
  console.log(`  status after start: ${JSON.stringify(status)}`);
  check("Latex detects the gateway the CMD started", status?.running === true, JSON.stringify(status));
  check("the gateway is actually listening on 20128", portListening());

  // ── Test 4: authentication is a separate verdict from liveness ──────────
  console.log("\n── Test 4: server state vs authentication state ──────────");
  const authState = String(status?.state ?? "");
  const authSeparate = ["online_authenticated", "online_no_auth_required", "online_api_key_required", "auth_failed"].includes(authState);
  check("the reported state separates running from authentication", authSeparate, authState);
  check(
    "a key problem is never reported as offline",
    !(authState === "online_api_key_required" || authState === "auth_failed") || status?.running === true,
    `${authState} running=${status?.running}`
  );
  check("no key with a keyless gateway still counts as usable", authState !== "online_api_key_required" || status?.hasKey === false, `hasKey=${status?.hasKey}`);

  const cardText = await page.evaluate(() => {
    const card = Array.from(document.querySelectorAll(".providerCard")).find((c) => /OmniRoute/.test(c.innerText ?? ""));
    return card ? card.innerText.replace(/\s+/g, " ") : "";
  });
  console.log(`  settings card now: ${cardText.slice(0, 200)}`);
  check("the settings card reports Running, not Not running", /Running/.test(cardText) && !/○ Not running/.test(cardText), cardText.slice(0, 120));

  // ── Test 2: an already-running gateway is adopted, never duplicated ────
  console.log("\n── Test 2: Start while already running ───────────────────");
  const windowsBeforeSecondStart = visibleCmdWindows().length;
  await page.evaluate(() => window.latex.omniroute.start());
  await wait(4000);
  const windowsAfterSecondStart = visibleCmdWindows();
  check(
    "starting again while running opens no new CMD window",
    windowsAfterSecondStart.length === windowsBeforeSecondStart,
    `${windowsBeforeSecondStart} → ${windowsAfterSecondStart.length}`
  );
  check(
    "exactly one OmniRoute CMD window exists",
    windowsAfterSecondStart.filter((w) => /omniroute/i.test(w.commandLine)).length === 1,
    JSON.stringify(windowsAfterSecondStart)
  );

  // ── Stop only what Latex owns ───────────────────────────────────────────
  console.log("\n── Stop ownership ────────────────────────────────────────");
  const stopResult = await page.evaluate(() => window.latex.omniroute.stop());
  console.log(`  stop result: ${JSON.stringify(stopResult)}`);
  check("Latex stops the instance it started", stopResult?.ok === true, JSON.stringify(stopResult));
  await wait(3000);
  const afterStop = visibleCmdWindows();
  check("the CMD window it owned is gone", !afterStop.some((w) => (ours ?? []).some((o) => o.pid === w.pid)), JSON.stringify(afterStop));
  openedByTest.length = 0;

  // ── Externally started instance must survive ────────────────────────────
  console.log("\n── Externally started instance is never touched ──────────");
  const externalBefore = visibleCmdWindows();
  startExternalOmniRoute();
  let externalPid = null;
  const externalDeadline = Date.now() + 20_000;
  while (Date.now() < externalDeadline && externalPid === null) {
    await wait(700);
    const fresh = visibleCmdWindows().filter(
      (w) => !externalBefore.some((b) => b.pid === w.pid) && /omniroute/i.test(w.commandLine)
    );
    if (fresh.length > 0) externalPid = fresh[0].pid;
  }
  console.log(`  external CMD started by the test, PID ${externalPid}`);
  let externalStatus = await page.evaluate(() => window.latex.omniroute.refresh());
  const externalReadyDeadline = Date.now() + 60_000;
  while (Date.now() < externalReadyDeadline && externalStatus?.running !== true) {
    await wait(2500);
    externalStatus = await page.evaluate(() => window.latex.omniroute.refresh());
  }
  check("Latex detects the externally started gateway", externalStatus?.running === true, JSON.stringify(externalStatus));
  const startAgain = await page.evaluate(() => window.latex.omniroute.start());
  console.log(`  start on an adopted instance: ${JSON.stringify(startAgain)}`);
  await wait(4000);
  const externalWindows = visibleCmdWindows();
  check(
    "Latex does not open a second instance for an external gateway",
    externalWindows.filter((w) => /omniroute/i.test(w.commandLine)).length === 1,
    JSON.stringify(externalWindows)
  );
  const externalStop = await page.evaluate(() => window.latex.omniroute.stop());
  console.log(`  stop on an external instance: ${JSON.stringify(externalStop)}`);
  check("Latex refuses to stop an instance it did not start", externalStop?.ok === false, JSON.stringify(externalStop));
  const stillThere = visibleCmdWindows().some((w) => w.pid === externalPid);
  check("the external OmniRoute window is still running", stillThere, JSON.stringify(visibleCmdWindows()));
  if (externalPid !== null) killTree(externalPid);
  await wait(2000);
  check("the test cleaned up its external instance", !visibleCmdWindows().some((w) => /omniroute/i.test(w.commandLine)), JSON.stringify(visibleCmdWindows()));
} catch (err) {
  failures.push(`run completed — ${err?.message ?? err}`);
  console.log(`  FAIL run completed — ${err?.message ?? err}`);
} finally {
  for (const pid of openedByTest) killTree(pid);
  await app.close().catch(() => undefined);
}

console.log("────────────────────────────────────────────────────────────");
if (failures.length === 0) {
  console.log(`${passed}/${passed} OmniRoute start checks passed`);
  process.exit(0);
}
console.log(`${passed} passed, ${failures.length} FAILED:`);
for (const failure of failures) console.log(`  - ${failure}`);
process.exit(1);
