/**
 * Follow-up probe: can we get a visible CMD window AND keep clean ownership of
 * the process we started (so Stop only ever kills what Latex launched)?
 *
 * E: spawn conhost.exe with a command line  → we hold a PID outright.
 * F: cmd /c start "" cmd /k omniroute        → visible (probe 1), PID discovered
 *                                              by matching the new console window.
 */
const { app } = require("electron");
const { spawn, execFileSync } = require("node:child_process");

function cmdProcesses() {
  const script = [
    "Get-CimInstance Win32_Process -Filter \"Name='cmd.exe' OR Name='conhost.exe\"",
    "| Select-Object ProcessId,ParentProcessId,Name,CreationDate,CommandLine,ExecutablePath",
    "| ConvertTo-Json -Compress"
  ].join(" ");
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (err) {
    return [{ error: String(err.message) }];
  }
}

function visibleWindows() {
  const script = [
    "Get-Process cmd -ErrorAction SilentlyContinue",
    "| Where-Object { $_.MainWindowHandle -ne 0 }",
    "| Select-Object Id,MainWindowTitle",
    "| ConvertTo-Json -Compress"
  ].join(" ");
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const windowsBefore = visibleWindows();
  console.log(`windows before: ${JSON.stringify(windowsBefore)}`);

  // E: conhost owns the console of the command it is given.
  let conhostChild = null;
  try {
    conhostChild = spawn("conhost.exe", ["cmd.exe", "/d", "/k", "title LATEXCONHOST & timeout /t 30 > nul"], {
      windowsHide: false,
      detached: true,
      stdio: "ignore"
    });
    console.log(`E conhost spawn → pid ${conhostChild.pid ?? "(none)"}`);
    conhostChild.on("error", (err) => console.log(`E conhost error: ${err.message}`));
  } catch (err) {
    console.log(`E conhost threw: ${err.message}`);
  }

  // F: cmd /c start "" cmd /k <command> — visible, pid discovered afterwards.
  const requestedAt = new Date();
  const started = spawn("cmd.exe", ["/d", "/c", "start", "\"\"", "cmd.exe", "/d", "/k", "title LATEXSTART & timeout /t 30 > nul"], {
    windowsHide: false,
    detached: true,
    stdio: "ignore"
  });
  console.log(`F start spawn → pid ${started.pid ?? "(none)"} (launcher exits immediately)`);

  await wait(4000);

  const windowsAfter = visibleWindows();
  console.log(`\nwindows after: ${JSON.stringify(windowsAfter, null, 2)}`);

  const discovered = windowsAfter.filter((w) => !windowsBefore.some((b) => b.Id === w.Id));
  console.log(`new visible cmd windows: ${JSON.stringify(discovered)}`);
  console.log(`  E produced a window: ${discovered.some((w) => /LATEXCONHOST/.test(String(w.MainWindowTitle)))}`);
  console.log(`  F produced a window: ${discovered.some((w) => /LATEXSTART/.test(String(w.MainWindowTitle)))}`);

  const processes = cmdProcesses();
  const conhostPid = conhostChild?.pid;
  const conhostEntry = processes.find((p) => p.ProcessId === conhostPid);
  console.log(`\nour conhost pid ${conhostPid}: ${conhostEntry ? `${conhostEntry.Name} parent=${conhostEntry.ParentProcessId}` : "not in the process list (already gone)"}`);
  console.log(`  its window is discoverable: ${discovered.some((w) => /LATEXCONHOST/.test(String(w.MainWindowTitle)))}`);

  // Clean up only this probe's windows.
  for (const entry of discovered) {
    try { execFileSync("taskkill", ["/PID", String(entry.Id), "/T", "/F"], { stdio: "ignore" }); } catch { /* ignore */ }
  }
  for (const child of [conhostChild, started]) {
    try { child?.kill(); } catch { /* ignore */ }
  }
  await wait(500);
  const leftover = visibleWindows().filter((w) => !windowsBefore.some((b) => b.Id === w.Id));
  console.log(`leftover probe windows after cleanup: ${JSON.stringify(leftover)}`);
  app.quit();
});
